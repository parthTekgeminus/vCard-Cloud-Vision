"""
Image quality gate.
Evaluates sharpness, lighting, dimensions, and readability before heavy OCR processing.
"""

import logging
from io import BytesIO
from typing import Optional
import PIL.Image

logger = logging.getLogger(__name__)


def _decode_image(image_bytes: bytes) -> Optional[PIL.Image.Image]:
    if not image_bytes:
        return None
    try:
        return PIL.Image.open(BytesIO(image_bytes))
    except Exception as e:
        logger.error(f"Error decoding image for quality check: {e}")
        return None


def assess_image_quality(image_bytes: bytes) -> dict:
    """
    Lightweight sanity check on image data.
    Deep visual validation (multi-card, non-card, and clarity) is performed by validate_card_image.
    """
    img = _decode_image(image_bytes)
    if img is None:
        return {"ok": False, "issues": ["unreadable_image"]}

    width, height = img.size
    if width < 120 or height < 120:
        return {"ok": False, "issues": ["resolution_too_low"]}

    return {"ok": True, "issues": []}