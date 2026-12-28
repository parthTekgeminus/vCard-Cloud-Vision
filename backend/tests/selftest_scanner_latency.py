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
    from app import inngest_functions
    from app.core.config import settings
    from app.schemas.contact import Organization, Person
    from app.services import extraction, logo_extractor, storage_service, validation, vision_ocr
    from app.services.gemini_extractor import CardExtraction


SOURCE = {
    "front_image_url": "https://example.invalid/cards/job/front.jpg",
    "front_image_storage_key": "cards/job/front.jpg",
    "back_image_url": "https://example.invalid/cards/job/back.jpg",
    "back_image_storage_key": "cards/job/back.jpg",
}
VALID = {"valid": True}
FIELDS = {"person": Person(display_name="Sample Owner"),
          "organization": Organization(name="Sample Company"),
          "addresses": [], "phones": [], "websites": [], "emails": [], "extra_fields": {}, "warnings": []}
VERDICT = {"valid": True, "validation_status": "valid_single_card", "error_code": None,
           "message": "Valid", "reason": None, "logo_bbox": None}


def _extraction(verdict=None):
    """What extract_with_fallback returns: fields + card-check verdict + provider."""
    return CardExtraction(FIELDS, verdict or VERDICT, "gemini")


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
        self.assertIs(tasks.tasks[0].func, jobs._run_scan_background)
        self.assertEqual(tasks.tasks[0].args, ("user", job))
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

    async def test_single_call_pipeline_persists_ocr_before_llm(self):
        job = {"job_id": "job", "status": "quality_check",
               "draft_contact": {"source": SOURCE}}
        with patch.object(inngest_functions, "get_card_image_bytes", AsyncMock(side_effect=[b"front", b"back"])), \
                patch.object(inngest_functions, "check_images_locally", Mock(return_value=([], None))), \
                patch.object(inngest_functions, "extract_ocr_with_languages", Mock(return_value=("Sample Company", [], ["en"]))) as ocr, \
                patch.object(inngest_functions, "build_card_layout_text", return_value=""), \
                patch.object(inngest_functions, "extract_with_fallback", AsyncMock(return_value=_extraction())) as extract, \
                patch.object(inngest_functions.job_repo, "update_job_status", AsyncMock()) as update:
            res = await inngest_functions.run_card_pipeline("user", job)
        self.assertEqual(res["status"], "review_required")
        self.assertEqual(ocr.call_count, 2)
        self.assertEqual(extract.await_count, 1)
        # One call receives the (upright) images, the layout and the combined OCR text.
        self.assertEqual(extract.await_args.args, (
            [b"front", b"back"], "",
            "[FRONT SIDE]\nSample Company\n\n[BACK SIDE]\nSample Company"))

        statuses = [c.args[2] for c in update.await_args_list]
        self.assertEqual(statuses[-2:], ["extracting", "review_required"])
        cached = update.await_args_list[-2].args[3]["intermediate_data"]
        self.assertEqual(cached["detected_languages"], ["en"])
        self.assertEqual(
            cached["ocr_source_refs"],
            [SOURCE["front_image_storage_key"], SOURCE["back_image_storage_key"]],
        )

    async def test_logo_is_cropped_from_the_extraction_box_on_the_front_image(self):
        job = {"job_id": "job", "status": "quality_check",
               "draft_contact": {"source": SOURCE}}
        box = {"ymin": 10, "xmin": 20, "ymax": 100, "xmax": 200}
        logo = {"logo": {"logo_url": "https://cdn.invalid/logo.png", "storage_uri": "logos/job.png"}}
        with patch.object(inngest_functions, "get_card_image_bytes", AsyncMock(side_effect=[b"front", b"back"])), \
                patch.object(inngest_functions, "check_images_locally", Mock(return_value=([], None))), \
                patch.object(inngest_functions, "extract_ocr_with_languages", Mock(return_value=("Sample Company", [], ["en"]))), \
                patch.object(inngest_functions, "build_card_layout_text", return_value=""), \
                patch.object(inngest_functions, "extract_with_fallback", AsyncMock(return_value=_extraction({**VERDICT, "logo_bbox": box}))), \
                patch.object(inngest_functions, "store_logo_from_bbox", AsyncMock(return_value=logo)) as store, \
                patch.object(inngest_functions.job_repo, "update_job_status", AsyncMock()) as update:
            res = await inngest_functions.run_card_pipeline("user", job)
        self.assertEqual(res["status"], "review_required")
        self.assertEqual(store.await_args.args, (b"front", box))
        final = update.await_args_list[-1].args[3]
        self.assertEqual(final["draft_contact"]["logo_url"], "https://cdn.invalid/logo.png")
        self.assertEqual(final["intermediate_data"]["logo_bbox"], box)

    async def test_retry_reuses_cached_ocr_without_calling_vision(self):
        job = {
            "job_id": "job",
            "status": "extracting",
            "draft_contact": {"source": SOURCE},
            "intermediate_data": {
                "ocr_texts": ["Front", "Back"],
                "front_fields_bboxes": [],
                "back_fields_bboxes": [],
                "front_image_url": SOURCE["front_image_url"],
                "front_image_storage_key": SOURCE["front_image_storage_key"],
                "back_image_url": SOURCE["back_image_url"],
                "back_image_storage_key": SOURCE["back_image_storage_key"],
                "ocr_source_refs": [SOURCE["front_image_storage_key"], SOURCE["back_image_storage_key"]],
            },
        }
        with patch.object(inngest_functions, "get_card_image_bytes", AsyncMock(side_effect=[b"front", b"back"])), \
                patch.object(inngest_functions, "check_images_locally", Mock(return_value=([], None))) as local, \
                patch.object(inngest_functions, "extract_ocr_with_languages", Mock()) as ocr, \
                patch.object(inngest_functions, "build_card_layout_text", return_value=""), \
                patch.object(inngest_functions, "extract_with_fallback", AsyncMock(return_value=_extraction())) as extract, \
                patch.object(inngest_functions.job_repo, "update_job_status", AsyncMock()) as update:
            res = await inngest_functions.run_card_pipeline("user", job)
        self.assertEqual(res["status"], "review_required")
        self.assertEqual(ocr.call_count, 0)
        self.assertEqual(local.call_count, 0)
        self.assertEqual(extract.await_count, 1)
        self.assertEqual(update.await_args_list[-1].args[2], "review_required")

    async def test_local_unreadable_image_stops_before_ocr_or_llm(self):
        early_err = {"valid": False, "validation_status": "not_a_card",
                     "error_code": "UNREADABLE_IMAGE", "message": "Unreadable"}
        job = {"job_id": "job", "status": "quality_check",
               "draft_contact": {"source": SOURCE}}
        with patch.object(inngest_functions, "get_card_image_bytes", AsyncMock(side_effect=[b"bad", b"back"])), \
                patch.object(inngest_functions, "extract_ocr_with_languages", Mock()) as ocr, \
                patch.object(inngest_functions, "extract_with_fallback", AsyncMock()) as extract, \
                patch.object(inngest_functions.job_repo, "update_job_status", AsyncMock()) as update:
            res = await inngest_functions.run_card_pipeline("user", job)
        # b"bad" is not an image: the real local check rejects it with no API call.
        self.assertEqual(res["status"], "failed")
        self.assertEqual(res["error_code"], early_err["error_code"])
        self.assertEqual(ocr.call_count, 0)
        self.assertEqual(extract.await_count, 0)
        self.assertEqual(update.await_args_list[-1].args[2], "failed")

    async def test_card_check_rejection_in_extraction_marks_job_failed(self):
        rejected = {"valid": False, "validation_status": "multiple_cards",
                    "error_code": "MULTIPLE_CARDS_DETECTED",
                    "message": "One card per image", "reason": "Two cards in front photo"}
        job = {"job_id": "job", "status": "quality_check",
               "draft_contact": {"source": {"front_image_storage_key": SOURCE["front_image_storage_key"]}}}
        with patch.object(inngest_functions, "get_card_image_bytes", AsyncMock(return_value=b"front")), \
                patch.object(inngest_functions, "check_images_locally", Mock(return_value=([], None))), \
                patch.object(inngest_functions, "extract_ocr_with_languages", Mock(return_value=("Two cards", [], ["en"]))) as ocr, \
                patch.object(inngest_functions, "build_card_layout_text", return_value=""), \
                patch.object(inngest_functions, "extract_with_fallback", AsyncMock(return_value=_extraction(rejected))), \
                patch.object(inngest_functions, "store_logo_from_bbox", AsyncMock()) as store, \
                patch.object(inngest_functions.job_repo, "update_job_status", AsyncMock()) as update:
            res = await inngest_functions.run_card_pipeline("user", job)
        self.assertEqual(res["status"], "failed")
        self.assertEqual(res["error_code"], "MULTIPLE_CARDS_DETECTED")
        self.assertEqual(ocr.call_count, 1)
        self.assertEqual(store.await_count, 0)
        self.assertEqual(update.await_args_list[-1].args[2], "failed")
        self.assertEqual(
            update.await_args_list[-1].args[3]["warnings"][0]["code"],
            "MULTIPLE_CARDS_DETECTED",
        )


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
        self.assertEqual([box["type"] for box in boxes], ["text"])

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
