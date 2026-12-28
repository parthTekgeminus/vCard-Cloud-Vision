"""Grounding must be fast and must not accept values that are not on the card.

Run: python tests/selftest_grounding_speed.py
No network, database, or external API calls are used.
"""
import logging
import os
import random
import string
import sys
import time
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("GEMINI_API_KEY", "mock-gemini-key")
os.environ.setdefault("GROQ_API_KEY", "mock-groq-key")
os.environ.setdefault("AI_USAGE_LOGGING_ENABLED", "false")
os.environ.setdefault("ENVIRONMENT", "development")
logging.disable(logging.CRITICAL)

with patch("dotenv.load_dotenv", return_value=False):
    from app.services.extraction import _fuzzy_match_score, _ground_scalar


class GroundingSpeedAndStrictness(unittest.TestCase):
    def setUp(self):
        rng = random.Random(1)
        self.noise_ocr = "\n".join(
            " ".join("".join(rng.choices(string.ascii_lowercase, k=rng.randint(3, 9)))
                     for _ in range(6))
            for _ in range(25)
        )

    def test_non_matching_field_is_fast(self):
        start = time.perf_counter()
        _fuzzy_match_score("Senior Vice President Global Sales", self.noise_ocr)
        ms = (time.perf_counter() - start) * 1000
        self.assertLess(ms, 50, f"grounding one field took {ms:.0f} ms")

    def test_value_not_on_card_is_rejected(self):
        ocr = "Sunshine Hospitality Private Limited\nHotels and Hospitality"
        self.assertIsNone(_ground_scalar("Global Logistics Solutions", ocr))

    def test_ocr_misspelling_still_grounds(self):
        ocr = "Flat 23, Kesarl Markct, Old Highvay\nChennai 600069"
        self.assertEqual(_ground_scalar("Kesari Market Old Highway", ocr),
                         "Kesari Market Old Highway")

    def test_devanagari_exact_match(self):
        ocr = "अविनाश चव्हाण\nस्नेहबंध फाउंडेशन\n+91 70710 13627"
        self.assertEqual(_fuzzy_match_score("स्नेहबंध फाउंडेशन", ocr), 1.0)


if __name__ == "__main__":
    unittest.main()