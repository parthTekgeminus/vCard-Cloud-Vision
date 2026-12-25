import asyncio, json, logging, os, sys, unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("GEMINI_API_KEY", "mock"); os.environ.setdefault("GROQ_API_KEY", "mock")
os.environ.setdefault("AI_USAGE_LOGGING_ENABLED", "false"); os.environ.setdefault("LOGO_BUCKET_NAME", "")
logging.disable(logging.CRITICAL)

with patch("dotenv.load_dotenv", return_value=False):
    from PIL import Image
    import io
    from app.services import gemini_extractor as ge

def _png():
    b = io.BytesIO(); Image.new("RGB", (200, 120), "white").save(b, "PNG"); return b.getvalue()

def _client(text):
    gen = AsyncMock(return_value=SimpleNamespace(text=text, usage_metadata=None))
    return SimpleNamespace(aio=SimpleNamespace(models=SimpleNamespace(generate_content=gen)))

class GeminiExtractorTests(unittest.IsolatedAsyncioTestCase):
    async def test_image_only_company_is_kept_with_low_confidence_and_digits_stay_grounded(self):
        payload = {
            "person": {"display_name": "Rajesh Sharma", "confidence": 0.95},
            "organization": {"name": "Zenith Tools", "confidence": 0.95},   # NOT in OCR
            "emails": ["fake@nowhere.com"],                                  # NOT in OCR
            "logo_bbox": None,
        }
        with patch.object(ge, "get_genai_client", return_value=_client(json.dumps(payload))):
            out = await ge.extract_with_gemini(
                [_png()], "", "Rajesh Sharma\nDirector", {}, job_id="j", store_logo=False)
        fields, _, verdict = out
        self.assertTrue(verdict["valid"])
        self.assertEqual(fields["organization"].name, "Zenith Tools")
        self.assertEqual(fields["organization"].level, "low")
        self.assertEqual(fields["emails"], [])                 # strict grounding still drops it
        self.assertTrue(any(w["code"] == "READ_FROM_IMAGE" for w in fields["warnings"]))

    async def test_bad_json_returns_none_so_caller_falls_back(self):
        with patch.object(ge, "get_genai_client", return_value=_client("not json")):
            out = await ge.extract_with_gemini([_png()], "", "x", {}, job_id="j", store_logo=False)
        self.assertIsNone(out)

    async def test_rejected_card_returns_verdict_and_skips_logo_storage(self):
        payload = {
            "is_card": False,
            "card_count": 0,
            "quality_ok": False,
            "rejection_reason": "Receipt, not a business card",
            "logo_bbox": {"ymin": 0, "xmin": 0, "ymax": 100, "xmax": 100},
        }
        with patch.object(ge, "get_genai_client", return_value=_client(json.dumps(payload))), \
                patch.object(ge, "store_logo_from_bbox", AsyncMock()) as store_logo:
            out = await ge.extract_with_gemini([_png()], "", "TOTAL 500", {}, job_id="j")
        fields, _, verdict = out
        self.assertFalse(verdict["valid"])
        self.assertEqual(verdict["error_code"], "NOT_A_CARD")
        self.assertEqual(verdict["reason"], "Receipt, not a business card")
        self.assertIsNone(fields["organization"].name)
        self.assertEqual(store_logo.await_count, 0)

    async def test_groq_fallback_skips_second_gemini_logo_call(self):
        from app.core.config import settings
        from app.services import validation

        with patch.object(settings, "EXTRACTOR_MODE", "gemini"), \
                patch.object(ge, "extract_with_gemini", AsyncMock(return_value=None)), \
                patch.object(ge.logo_extractor, "extract_logo_from_image_async", AsyncMock()) as logo, \
                patch.object(validation, "validate_card_text_with_groq", return_value={"is_card": True, "reason": ""}):
            _, _, provider, verdict = await ge.extract_with_fallback(
                [_png()], "", "Sample Card\n+919820012345", {}, job_id="j",
                groq_extract=lambda _t, _k: ge.parse_extraction_json(None),
            )
        self.assertEqual(provider, "groq")
        self.assertTrue(verdict["valid"])
        self.assertTrue(verdict["degraded"])
        self.assertEqual(logo.await_count, 0)

if __name__ == "__main__":
    unittest.main(verbosity=2)