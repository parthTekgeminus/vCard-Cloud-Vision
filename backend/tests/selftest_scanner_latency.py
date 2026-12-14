"""Offline regressions for scanner storage reuse, concurrency and provider budgets.

Run: python tests/selftest_scanner_latency.py
No network, database, credential files, or image uploads are used.
"""
import asyncio
import concurrent.futures
import logging
import io
import os
from pathlib import Path
import sys
import threading
from types import SimpleNamespace
import unittest
from PIL import Image
from unittest.mock import AsyncMock, Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ["GEMINI_API_KEY"] = "mock-gemini-key"
os.environ["GROQ_API_KEY"] = "mock-groq-key"
os.environ["AI_USAGE_LOGGING_ENABLED"] = "false"
os.environ["LOGO_BUCKET_NAME"] = ""
os.environ["ENVIRONMENT"] = "development"
logging.disable(logging.CRITICAL)

# Config must not load deployment credentials when these offline checks run.
with patch("dotenv.load_dotenv", return_value=False):
    from fastapi import BackgroundTasks, HTTPException
    from app.api.routes import jobs
    from app.core.config import settings
    from app.schemas.contact import Organization, Person
    from app.services import extraction, logo_extractor, storage_service, validation, vision_ocr


SOURCE = {
    "front_image_url": "https://example.invalid/cards/job/front.jpg",
    "front_image_storage_key": "cards/job/front.jpg",
    "back_image_url": "https://example.invalid/cards/job/back.jpg",
    "back_image_storage_key": "cards/job/back.jpg",
}
VALID = {"valid": True}
FIELDS = {"person": Person(display_name="Sample Owner"),
          "organization": Organization(name="Sample Company"),
          "addresses": [], "websites": [], "emails": [], "extra_fields": {}}


class PipelineTests(unittest.IsolatedAsyncioTestCase):
    async def test_scan_uses_keys_and_loads_both_sides_concurrently(self):
        started = []
        both_started = asyncio.Event()

        async def load(ref):
            started.append(ref)
            if len(started) == 2:
                both_started.set()
            await asyncio.wait_for(both_started.wait(), 1)
            return b"front" if ref == SOURCE["front_image_storage_key"] else b"back"

        job = {"job_id": "job", "status": "draft",
               "draft_contact": {"source": SOURCE}}
        tasks = BackgroundTasks()
        with patch.object(jobs.job_repo, "get_job", AsyncMock(return_value=job)), \
                patch.object(jobs.job_repo, "update_job_status", AsyncMock()) as update, \
                patch.object(jobs, "get_card_image_bytes", load):
            result = await jobs.start_job_scan("job", tasks, {"id": "user"})
        self.assertEqual(
            started, [SOURCE["front_image_storage_key"], SOURCE["back_image_storage_key"]])
        self.assertEqual(result["status"], "quality_check")
        self.assertEqual(tasks.tasks[0].args[2], [b"front", b"back"])
        self.assertEqual(update.await_count, 1)

    async def test_missing_front_or_unreadable_back_never_shifts_side_identity(self):
        for source in [{"back_image_url": SOURCE["back_image_url"]}, SOURCE]:
            job = {"job_id": "job", "status": "draft",
                   "draft_contact": {"source": source}}
            tasks = BackgroundTasks()
            with patch.object(jobs.job_repo, "get_job", AsyncMock(return_value=job)), \
                    patch.object(jobs.job_repo, "update_job_status", AsyncMock()) as update, \
                    patch.object(jobs, "get_card_image_bytes", AsyncMock(side_effect=OSError("unavailable"))):
                with self.assertRaises(HTTPException):
                    await jobs.start_job_scan("job", tasks, {"id": "user"})
            self.assertEqual(tasks.tasks, [])
            self.assertEqual(update.await_count, 0)

    async def test_scan_with_null_draft_or_source_returns_missing_photo_error(self):
        for draft in [None, {"source": None}]:
            with self.subTest(draft=draft):
                job = {"job_id": "job", "status": "draft",
                       "draft_contact": draft}
                tasks = BackgroundTasks()
                with patch.object(jobs.job_repo, "get_job", AsyncMock(return_value=job)), \
                        patch.object(jobs.job_repo, "update_job_status", AsyncMock()) as update, \
                        patch.object(jobs, "get_card_image_bytes", AsyncMock()) as load:
                    with self.assertRaises(HTTPException) as error:
                        await jobs.start_job_scan("job", tasks, {"id": "user"})
                self.assertEqual(error.exception.status_code, 400)
                self.assertEqual(tasks.tasks, [])
                self.assertEqual(load.await_count, 0)
                self.assertEqual(update.await_count, 0)

    async def _run_pipeline(self, source, **job_overrides):
        job = {"job_id": "job", "status": "quality_check",
               "draft_contact": {"source": source}}
        job.update(job_overrides)
        parser = Mock(return_value={"emails": [],
                      "phones": [], "websites": []})
        uploads = []

        def upload(image, job_id, side):
            uploads.append((side, threading.current_thread().name))
            return {side + "_image_url": "https://example.invalid/" + side,
                    side + "_image_storage_key": "legacy/" + side}

        with patch.object(jobs, "PipelineTimer", Mock()), \
                patch.object(jobs, "validate_card_image_async", AsyncMock(return_value=VALID)), \
                patch.object(jobs, "extract_text_from_image", Mock(return_value=("Sample Company", []))), \
                patch.object(jobs.job_repo, "save_job", AsyncMock()), \
                patch.object(jobs.job_repo, "update_job_status", AsyncMock()) as update, \
                patch.object(jobs, "upload_card_image", upload), \
                patch.object(logo_extractor, "extract_logo_from_image_async", AsyncMock(return_value={"logo": {}})) as logo:
            await jobs.process_job("user", job, [b"front", b"back"], parser,
                                   Mock(return_value=FIELDS), Mock(return_value={"is_card": True}))
        terminal = update.await_args_list[-1]
        self.assertEqual(terminal.args[2], "review_required")
        self.assertEqual(logo.await_count, 1)
        self.assertEqual(logo.await_args.args[0], b"front")
        return uploads, terminal.args[3]["draft_contact"]["source"]

    async def test_unchanged_draft_images_are_not_uploaded_a_second_time(self):
        uploads, source = await self._run_pipeline(SOURCE)
        self.assertEqual(uploads, [])
        for key, value in SOURCE.items():
            self.assertEqual(source[key], value)

    async def test_legacy_images_are_persisted_off_the_event_loop(self):
        uploads, source = await self._run_pipeline({})
        self.assertEqual({side for side, _ in uploads}, {"front", "back"})
        self.assertTrue(
            all(thread != threading.current_thread().name for _, thread in uploads))
        self.assertEqual(source["front_image_storage_key"], "legacy/front")
        self.assertEqual(source["back_image_storage_key"], "legacy/back")

    async def test_null_legacy_draft_or_source_still_persists_images_for_review(self):
        for draft in [None, {"source": None}]:
            with self.subTest(draft=draft):
                uploads, source = await self._run_pipeline(None, draft_contact=draft)
                self.assertEqual({side for side, _ in uploads}, {
                                 "front", "back"})
                self.assertEqual(
                    source["front_image_storage_key"], "legacy/front")
                self.assertEqual(
                    source["back_image_storage_key"], "legacy/back")

    async def test_rejected_images_still_stop_before_ocr_or_extraction(self):
        rejected = {"valid": False, "validation_status": "multiple_cards",
                    "error_code": "MULTIPLE_CARDS_DETECTED", "message": "One card per image"}
        with patch.object(jobs, "PipelineTimer", Mock()), \
                patch.object(jobs, "validate_card_image_async", AsyncMock(return_value=rejected)), \
                patch.object(jobs, "extract_text_from_image", Mock()) as ocr, \
                patch.object(jobs.job_repo, "update_job_status", AsyncMock()) as update:
            await jobs.process_job("user", {"job_id": "job"}, [b"invalid"], Mock(), Mock(), Mock())
        self.assertEqual(ocr.call_count, 0)
        self.assertEqual(update.await_args.args[2], "failed")
        self.assertEqual(
            update.await_args.args[3]["warnings"][0]["code"], "MULTIPLE_CARDS_DETECTED")


class StorageTests(unittest.IsolatedAsyncioTestCase):
    async def test_local_reads_run_off_the_event_loop(self):
        threads = []

        def read(key):
            threads.append(threading.current_thread().name)
            return key.encode()

        with patch.object(storage_service, "_read_local", read), \
                patch.object(storage_service, "_get_client", Mock()) as s3:
            results = await asyncio.gather(storage_service.get_card_image_bytes("front"),
                                           storage_service.get_card_image_bytes("back"))
        self.assertEqual(results, [b"front", b"back"])
        self.assertTrue(
            all(thread != threading.current_thread().name for thread in threads))
        self.assertEqual(s3.call_count, 0)

    async def test_s3_reads_run_off_the_event_loop_and_preserve_bytes(self):
        threads = []

        def read():
            threads.append(threading.current_thread().name)
            return b"image"

        client = Mock()
        client.get_object.return_value = {"Body": SimpleNamespace(read=read)}
        with patch.object(storage_service, "_read_local", return_value=None), \
                patch.object(storage_service, "_get_client", return_value=client), \
                patch.object(storage_service, "_save_local", Mock()) as save, \
                patch.object(settings, "LOGO_BUCKET_NAME", "mock-bucket"):
            data = await storage_service.get_card_image_bytes("cards/job/front.jpg")
        self.assertEqual(data, b"image")
        self.assertNotEqual(threads[0], threading.current_thread().name)
        save.assert_called_once_with("cards/job/front.jpg", b"image")


class ProviderTests(unittest.TestCase):
    def test_images_without_exif_keep_the_exact_uploaded_bytes(self):
        for image_format in ["JPEG", "PNG", "WEBP"]:
            output = io.BytesIO()
            Image.new("RGB", (80, 40), (120, 40, 180)).save(
                output, format=image_format)
            original = output.getvalue()
            self.assertEqual(jobs._normalize_exif_sync(original), original)

    def test_genuine_exif_rotation_still_normalizes_card_orientation(self):
        image = Image.new("RGB", (80, 40), "red")
        image.paste("blue", (40, 0, 80, 40))
        exif = image.getexif()
        exif[274] = 6
        output = io.BytesIO()
        image.save(output, format="JPEG", quality=95, exif=exif.tobytes())
        normalized = jobs._normalize_exif_sync(output.getvalue())
        with Image.open(io.BytesIO(normalized)) as upright:
            self.assertEqual(upright.size, (40, 80))
            self.assertNotIn(274, upright.getexif())
            red, blue = upright.getpixel((20, 20)), upright.getpixel((20, 60))
            self.assertGreater(red[0], red[2])
            self.assertGreater(blue[2], blue[0])

    def test_vision_clients_are_shared_and_text_logo_features_preserved(self):
        response = SimpleNamespace(
            error=SimpleNamespace(message=""),
            full_text_annotation=SimpleNamespace(
                text="Sample नाम e\u0301", pages=[]),
            text_annotations=[], logo_annotations=[])
        client = Mock()
        client.annotate_image.return_value = response
        with patch.object(vision_ocr, "_vision_client", None), \
                patch.object(vision_ocr.vision, "ImageAnnotatorClient", return_value=client) as factory:
            with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
                results = list(executor.map(
                    vision_ocr.extract_text_from_image, [b"front", b"back"]))
        self.assertEqual(factory.call_count, 1)
        self.assertEqual(results, [("Sample नाम é", []), ("Sample नाम é", [])])
        request = client.annotate_image.call_args.args[0]
        self.assertEqual([feature.type_ for feature in request.features], [
            vision_ocr.vision.Feature.Type.DOCUMENT_TEXT_DETECTION])
        self.assertEqual(client.annotate_image.call_args.kwargs,
                         {"timeout": settings.VISION_TIMEOUT_SECONDS, "retry": None})

    def test_vision_legacy_text_annotations_remain_usable(self):
        def vertex(x, y): return SimpleNamespace(x=x, y=y)
        box = SimpleNamespace(vertices=[vertex(0, 0), vertex(
            50, 0), vertex(50, 10), vertex(0, 10)])
        response = SimpleNamespace(error=SimpleNamespace(message=""), full_text_annotation=None,
                                   text_annotations=[SimpleNamespace(description="owner@example.invalid"),
                                                     SimpleNamespace(description="owner@example.invalid", bounding_poly=box)],
                                   logo_annotations=[SimpleNamespace(description="Logo", score=0.9, bounding_poly=box)])
        client = Mock(annotate_image=Mock(return_value=response))
        with patch.object(vision_ocr, "_get_vision_client", return_value=client):
            text, boxes = vision_ocr.extract_text_from_image(b"image")
        self.assertEqual(text, "owner@example.invalid")
        self.assertEqual([box["type"] for box in boxes], ["text", "logo"])

    def test_openai_client_reuses_connections_without_changing_model_retry_contract(self):
        client = Mock()
        with patch.object(extraction, "_openai_client", None), \
                patch.object(extraction, "OpenAI", return_value=client) as factory:
            self.assertIs(extraction._client(), client)
            self.assertIs(extraction._client(), client)
        self.assertEqual(factory.call_count, 1)
        self.assertEqual(
            factory.call_args.kwargs["timeout"], settings.GROQ_TIMEOUT_SECONDS)
        self.assertEqual(factory.call_args.kwargs["max_retries"], 1)

    def test_gemini_clients_use_millisecond_timeouts_without_hidden_long_retries(self):
        for service in [validation, logo_extractor]:
            with patch.object(service, "_genai_client", None), \
                    patch.object(service.genai, "Client", return_value=Mock()) as factory:
                service.get_genai_client()
                service.get_genai_client()
            self.assertEqual(factory.call_count, 1)
            options = factory.call_args.kwargs["http_options"]
            self.assertEqual(options.timeout, int(
                settings.GEMINI_TIMEOUT_SECONDS * 1000))
            self.assertEqual(options.retry_options.attempts, 1)


class DeadlineTests(unittest.IsolatedAsyncioTestCase):
    async def test_validation_deadline_uses_existing_degraded_fallback(self):
        cancelled = []

        async def wait_for_provider(**kwargs):
            try:
                await asyncio.sleep(10)
            finally:
                cancelled.append(True)

        generate = AsyncMock(side_effect=wait_for_provider)
        client = SimpleNamespace(aio=SimpleNamespace(
            models=SimpleNamespace(generate_content=generate)))
        with patch.object(validation, "_prepare_validation_image", return_value=(object(), None)), \
                patch.object(validation, "get_genai_client", return_value=client), \
                patch.object(settings, "GEMINI_TIMEOUT_SECONDS", 0.01):
            result = await validation.validate_card_image_async(b"image")
        self.assertTrue(result["valid"])
        self.assertTrue(result["degraded"])
        self.assertEqual(cancelled, [True])

    async def test_logo_deadline_does_not_block_contact_fields_or_upload_missing_logo(self):
        cancelled = []

        async def generate(**kwargs):
            try:
                await asyncio.sleep(10)
            finally:
                cancelled.append(True)

        client = SimpleNamespace(aio=SimpleNamespace(
            models=SimpleNamespace(generate_content=generate)))
        with patch.object(logo_extractor, "_decode_image", return_value=object()), \
                patch.object(logo_extractor, "_prepare_discovery_image", side_effect=lambda image: image), \
                patch.object(logo_extractor, "get_genai_client", return_value=client), \
                patch.object(logo_extractor, "upload_logo", Mock()) as upload, \
                patch.object(settings, "GEMINI_TIMEOUT_SECONDS", 0.01):
            result = await logo_extractor.extract_logo_from_image_async(b"image", storage_uri="job")
        self.assertTrue(result["logo_extraction_error"])
        self.assertIsNone(result["logo"]["storage_uri"])
        self.assertEqual(upload.call_count, 0)
        self.assertEqual(cancelled, [True])


if __name__ == "__main__":
    # A forgotten mock should fail, not silently call a live provider/database.
    with patch("httpx.Client.request", side_effect=AssertionError("Live HTTP disabled")), \
            patch("httpx.AsyncClient.request", side_effect=AssertionError("Live HTTP disabled")):
        unittest.main(verbosity=2)
