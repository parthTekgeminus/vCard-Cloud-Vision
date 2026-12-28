"""OCR re-read of misread digit runs must fix real misreads and never harm good text.

Run: python tests/selftest_ocr_reread.py
No network, database, or external API calls are used: the Vision crop call is faked.
"""
import io
import logging
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("GEMINI_API_KEY", "mock-gemini-key")
os.environ.setdefault("GROQ_API_KEY", "mock-groq-key")
os.environ.setdefault("AI_USAGE_LOGGING_ENABLED", "false")
os.environ.setdefault("ENVIRONMENT", "development")
logging.disable(logging.CRITICAL)

from PIL import Image

with patch("dotenv.load_dotenv", return_value=False):
    from app.services import vision_ocr


def _word(text, x, y, conf, width=None):
    width = width or max(8, 9 * len(text))
    return {
        "vertices": [(x, y), (x + width, y), (x + width, y + 15), (x, y + 15)],
        "confidence": conf,
        "type": "text",
        "text": text,
    }


# Word boxes from a real card: an Arabic-Indic phone on the same line as an English
# email, which Vision read as Latin letters ("+91r va avr v-er") at low confidence.
ARABIC_TITLE = _word("محللة", 788, 273, 0.98, 40)
EMAIL = _word("ghada.a@rasmal-thahabi.example", 378, 297, 0.99, 300)
MISREAD_LINE = [
    _word("+", 686, 299, 0.78, 8),
    _word("91r", 696, 299, 0.45, 30),
    _word("va", 731, 300, 0.51, 22),
    _word("avr", 757, 300, 0.58, 30),
    _word("v", 792, 300, 0.77, 10),
    _word("-", 806, 300, 0.47, 6),
    _word("er", 813, 300, 0.58, 18),
]
WORDS = [ARABIC_TITLE, EMAIL, *MISREAD_LINE]
TEXT = "محللة\nghada.a@rasmal-thahabi.example +91r va avr v-er"
CORRECT_PHONE = "+٩٦۲۷۹۹۷۲۷۰٤٣"   # +962 799 727 043 (Jordan), mixed Arabic-Indic/Persian digits


def _blank_jpeg(width=1041, height=595) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (width, height), "white").save(buf, "JPEG")
    return buf.getvalue()


class OcrReread(unittest.TestCase):
    def setUp(self):
        self.image = _blank_jpeg()
        self.calls = 0

    def _run(self, words, result):
        """Run the re-read with _ocr_crop faked to return (or raise) `result`."""
        def fake_crop(client, png_bytes):
            self.calls += 1
            self.assertTrue(png_bytes.startswith(b"\x89PNG"), "crop must be sent as PNG")
            if isinstance(result, Exception):
                raise result
            return result

        with patch.object(vision_ocr, "_ocr_crop", side_effect=fake_crop):
            return vision_ocr._reread_suspect_lines(None, self.image, TEXT, list(words))

    def test_valid_phone_reread_replaces_misread_line(self):
        text, words = self._run(WORDS, (CORRECT_PHONE, 0.52))
        self.assertEqual(self.calls, 1)
        self.assertEqual(text.splitlines()[1], f"ghada.a@rasmal-thahabi.example {CORRECT_PHONE}")
        texts = [w["text"] for w in words]
        self.assertIn(CORRECT_PHONE, texts)
        self.assertIn(EMAIL["text"], texts, "the email on the same line must be untouched")
        self.assertNotIn("91r", texts, "misread words must be replaced by one merged word")
        self.assertEqual(len(words), 3)

    def test_reread_that_is_not_a_phone_changes_nothing(self):
        text, words = self._run(WORDS, ("hello", 0.9))
        self.assertEqual(self.calls, 1)
        self.assertEqual(text, TEXT)
        self.assertEqual(len(words), len(WORDS))

    def test_reread_error_changes_nothing(self):
        text, words = self._run(WORDS, RuntimeError("Vision unavailable"))
        self.assertEqual(self.calls, 1)
        self.assertEqual(text, TEXT)
        self.assertEqual(len(words), len(WORDS))

    def test_confident_words_make_no_call(self):
        confident = [dict(w, confidence=0.99) for w in WORDS]
        text, _ = self._run(confident, (CORRECT_PHONE, 0.52))
        self.assertEqual(self.calls, 0)
        self.assertEqual(text, TEXT)

    def test_latin_only_card_makes_no_call(self):
        text, _ = self._run([EMAIL, *MISREAD_LINE], (CORRECT_PHONE, 0.52))
        self.assertEqual(self.calls, 0)
        self.assertEqual(text, TEXT)

    def test_fewer_than_three_unsure_words_makes_no_call(self):
        two_unsure = [w for w in WORDS if w["text"] not in ("avr", "er")]
        text, _ = self._run(two_unsure, (CORRECT_PHONE, 0.52))
        self.assertEqual(self.calls, 0)
        self.assertEqual(text, TEXT)

    def test_unreadable_image_raises_so_caller_must_catch(self):
        """Documents why extract_ocr_with_languages wraps the re-read in try/except."""
        with self.assertRaises(Exception):
            vision_ocr._reread_suspect_lines(None, b"not an image", TEXT, list(WORDS))


if __name__ == "__main__":
    unittest.main()
