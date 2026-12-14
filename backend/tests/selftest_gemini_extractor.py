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
        fields, _ = out
        self.assertEqual(fields["organization"].name, "Zenith Tools")
        self.assertEqual(fields["organization"].level, "low")
        self.assertEqual(fields["emails"], [])                 # strict grounding still drops it
        self.assertTrue(any(w["code"] == "READ_FROM_IMAGE" for w in fields["warnings"]))

    async def test_bad_json_returns_none_so_caller_falls_back(self):
        with patch.object(ge, "get_genai_client", return_value=_client("not json")):
            out = await ge.extract_with_gemini([_png()], "", "x", {}, job_id="j", store_logo=False)
        self.assertIsNone(out)

if __name__ == "__main__":
    unittest.main(verbosity=2)