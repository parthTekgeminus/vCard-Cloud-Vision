"""Gemini image + OCR text extraction: one call returns the card check, fields and logo box.

Run: python tests/selftest_gemini_extractor.py
No network calls: the Gemini client, Groq extraction and Groq vision check are faked.
"""
import io, json, logging, os, sys, unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("GEMINI_API_KEY", "mock")
os.environ.setdefault("GROQ_API_KEY", "mock")
os.environ.setdefault("AI_USAGE_LOGGING_ENABLED", "false")
os.environ.setdefault("LOGO_BUCKET_NAME", "")
logging.disable(logging.CRITICAL)

with patch("dotenv.load_dotenv", return_value=False):
    from app.core.config import settings
    from app.services import gemini_extractor as ge
    from app.services import validation


def _jpeg(width=2000, height=1143) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (width, height), "white").save(buf, "JPEG")
    return buf.getvalue()


def _client(text):
    gen = AsyncMock(return_value=SimpleNamespace(text=text, usage_metadata=None))
    return SimpleNamespace(aio=SimpleNamespace(models=SimpleNamespace(generate_content=gen))), gen


VALID_CHECK = {"is_card": True, "card_count": 1, "quality_ok": True, "reason": None,
               "logo_bbox": {"ymin": 10, "xmin": 20, "ymax": 100, "xmax": 200}}
OCR = "RAHUL SHARMA\n+91 98765 43210\nrahul@techsolutions.com"
PAYLOAD = {
    **VALID_CHECK,
    "person": {"display_name": "Rahul Sharma", "confidence": 0.95},
    "organization": {"name": None, "confidence": 0.0},
    "phones": [{"raw": "+91 98765 43211", "label": "mobile", "confidence": 0.95}],
    "emails": [{"value": "rahul@techsolutions.com", "confidence": 0.95}],
    "websites": [], "addresses": [], "extra_fields": [], "warnings": [],
}


class GeminiExtractorTests(unittest.IsolatedAsyncioTestCase):
    async def test_sends_both_images_then_prompt_and_returns_fields_check_and_logo(self):
        client, gen = _client(json.dumps(PAYLOAD))
        with patch.object(ge, "get_genai_client", return_value=client):
            res = await ge.extract_with_gemini(
                [_jpeg(), _jpeg()], "[HEADER y=0.10]\nRAHUL SHARMA", OCR,
                detected_languages=["en"], job_id="j",
            )
        contents = gen.await_args.kwargs["contents"]
        self.assertEqual(len(contents), 3, "front image, back image, then the text prompt")
        self.assertTrue(all(getattr(p, "inline_data", None) for p in contents[:2]))
        self.assertIn("OCR_TEXT", contents[2])
        self.assertIn("LAYOUT_HINTS", contents[2])
        self.assertIn("DETECTED_LANGUAGES: en", contents[2])
        self.assertIn("card image(s) are attached",
                      gen.await_args.kwargs["config"].system_instruction)

        self.assertEqual(res.provider, "gemini")
        self.assertTrue(res.verdict["valid"])
        self.assertEqual(res.verdict["logo_bbox"], VALID_CHECK["logo_bbox"])
        self.assertEqual(res.fields["person"].display_name, "Rahul Sharma")
        self.assertEqual([e.value for e in res.fields["emails"]], ["rahul@techsolutions.com"])
        # Value read from the image that differs from OCR is kept, but flagged for review.
        self.assertEqual(res.fields["phones"][0].raw, "+91 98765 43211")
        self.assertEqual(res.fields["phones"][0].level, "low")
        self.assertTrue(any(w["code"] == "PHONE_OCR_MISMATCH" for w in res.fields["warnings"]))

    async def test_images_are_downscaled_before_sending(self):
        client, gen = _client(json.dumps(PAYLOAD))
        with patch.object(ge, "get_genai_client", return_value=client), \
                patch.object(settings, "GEMINI_EXTRACT_IMAGE_MAX_SIDE", 800):
            await ge.extract_with_gemini([_jpeg(4000, 2286)], "", OCR, job_id="j")
        sent = gen.await_args.kwargs["contents"][0].inline_data.data
        with Image.open(io.BytesIO(sent)) as im:
            self.assertEqual(max(im.size), 800)

    async def test_rejected_card_returns_verdict_and_no_fields(self):
        rejected = {**PAYLOAD, "is_card": True, "card_count": 2, "reason": "Two cards in one photo"}
        client, _ = _client(json.dumps(rejected))
        with patch.object(ge, "get_genai_client", return_value=client):
            res = await ge.extract_with_gemini([_jpeg()], "", OCR, job_id="j")
        self.assertFalse(res.verdict["valid"])
        self.assertEqual(res.verdict["error_code"], "MULTIPLE_CARDS_DETECTED")
        self.assertIsNone(res.fields["person"].display_name)
        self.assertEqual(res.fields["phones"], [])

    async def test_not_a_card_is_rejected(self):
        client, _ = _client(json.dumps({**PAYLOAD, "is_card": False, "card_count": 0}))
        with patch.object(ge, "get_genai_client", return_value=client):
            res = await ge.extract_with_gemini([_jpeg()], "", OCR, job_id="j")
        self.assertEqual(res.verdict["error_code"], "NOT_A_CARD")

    async def test_bad_json_returns_none_so_caller_falls_back(self):
        client, _ = _client("not json")
        with patch.object(ge, "get_genai_client", return_value=client):
            out = await ge.extract_with_gemini([_jpeg()], "", "Sample text", job_id="j")
        self.assertIsNone(out)

    async def test_groq_fallback_runs_text_extraction_and_vision_check(self):
        captured = {}

        def fake_groq(text, ctx):
            captured["text"], captured["ctx"] = text, ctx
            return ge.parse_extraction_json(None)

        def fake_vision(prepared):
            captured["images"] = len(prepared)
            return validation.parse_card_check(VALID_CHECK)

        with patch.object(settings, "EXTRACTOR_MODE", "gemini"), \
                patch.object(ge, "extract_with_gemini", AsyncMock(return_value=None)):
            res = await ge.extract_with_fallback(
                [_jpeg(), _jpeg()], "LAYOUT", "Sample Card\n+919820012345",
                detected_languages=["en", "hi"], job_id="j",
                groq_extract=fake_groq, groq_validate=fake_vision,
            )
        self.assertEqual(res.provider, "groq")
        self.assertTrue(res.verdict["valid"])
        self.assertEqual(captured["images"], 2)
        self.assertEqual(captured["ctx"]["layout_region_text"], "LAYOUT")
        self.assertEqual(captured["ctx"]["detected_languages"], ["en", "hi"])

    async def test_groq_vision_failure_falls_back_to_lenient_pass(self):
        def broken_vision(prepared):
            raise RuntimeError("groq down")

        with patch.object(settings, "EXTRACTOR_MODE", "groq"):
            res = await ge.extract_with_fallback(
                [_jpeg()], "", "Sample Card",
                groq_extract=lambda t, c: ge.parse_extraction_json(None),
                groq_validate=broken_vision,
            )
        self.assertTrue(res.verdict["valid"])
        self.assertTrue(res.verdict["degraded"])
        self.assertEqual(res.verdict["validation_status"], "lenient_fallback")

    async def test_validation_extracts_valid_logo_bbox_and_rejects_bad_coords(self):
        good = validation._parse_validation_response(json.dumps({
            "is_card": True, "card_count": 1, "quality_ok": True,
            "logo_bbox": {"ymin": 10, "xmin": 20, "ymax": 100, "xmax": 200},
        }))
        self.assertEqual(good["logo_bbox"], {"ymin": 10, "xmin": 20, "ymax": 100, "xmax": 200})

        bad = validation._parse_validation_response(json.dumps({
            "is_card": True, "card_count": 1, "quality_ok": True,
            "logo_bbox": {"ymin": 200, "xmin": 20, "ymax": 100, "xmax": 200},
        }))
        self.assertIsNone(bad["logo_bbox"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
