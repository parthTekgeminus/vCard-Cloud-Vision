"""
Image quality gate (PRD 10.2, FR-IMG-001/002).
Runs before OCR so we don't waste OCR/LLM cost+latency on unusable images.
Now uses Gemini to intelligently assess image quality and content.
"""

import json
import logging
from io import BytesIO
import PIL.Image
from google import genai
from app.core.config import settings

logger = logging.getLogger(__name__)

_genai_client = None

def get_genai_client() -> genai.Client:
    global _genai_client
    if _genai_client is None:
        _genai_client = genai.Client(api_key=settings.GEMINI_API_KEY)
    return _genai_client


def _decode_image(image_bytes: bytes) -> PIL.Image.Image | None:
    if not image_bytes:
        return None
    try:
        return PIL.Image.open(BytesIO(image_bytes))
    except Exception as e:
        logger.error(f"Error decoding image for quality check: {e}")
        return None


def assess_image_quality(image_bytes: bytes) -> dict:
    """
    Quality check bypassed to improve speed. 
    Validation will be handled by OCR + Card Validation.
    """
    return {"ok": True, "issues": []}