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
    Returns {"ok": bool, "issues": [str, ...]} with plain-language issues
    so the client can show a specific recapture instruction (FR-IMG-002).
    """
    img = _decode_image(image_bytes)
    if img is None:
        return {"ok": False, "issues": ["unreadable_image"]}

    try:
        client = get_genai_client()
    except Exception as e:
        logger.error(f"Failed to initialize Gemini client: {e}")
        # Fallback to true if we can't check
        return {"ok": True, "issues": []}

    prompt = """
    Analyze this image. First, determine if it contains a business card (or visiting card).
    Then, evaluate its image quality.
    
    Respond with a JSON object containing the following boolean keys:
    - "is_business_card": true if the image contains a business card, false otherwise.
    - "is_blurry": true if the text on the card is too blurry to be readable.
    - "is_too_dark": true if the image is too dark to read.
    - "is_too_bright": true if the image has too much glare or is too bright.

    Return ONLY the JSON object, without markdown formatting.
    """

    try:
        response = client.models.generate_content(
            model=settings.GEMINI_LOGO_MODEL,
            contents=[img, prompt]
        )
        response_text = response.text.strip()

        # Clean markdown formatting if present
        if response_text.startswith("```json"):
            response_text = response_text[7:]
        elif response_text.startswith("```"):
            response_text = response_text[3:]
        if response_text.endswith("```"):
            response_text = response_text[:-3]

        data = json.loads(response_text.strip())
        logger.info(f"Gemini Quality Check Result: {data}")

        issues = []
        if not data.get("is_business_card", True):
            issues.append("please upload a valid image containing visiting/business card")
        
        if data.get("is_blurry", False):
            issues.append("image_too_blurry")
            
        if data.get("is_too_dark", False):
            issues.append("image_too_dark")
            
        if data.get("is_too_bright", False):
            issues.append("image_too_bright_or_glare")

        return {"ok": len(issues) == 0, "issues": issues}

    except json.JSONDecodeError:
        logger.error(f"Failed to parse JSON response from Gemini for quality check: {response_text}")
        return {"ok": True, "issues": []}
    except Exception as e:
        logger.error(f"Error during Gemini quality check: {e}")
        return {"ok": True, "issues": []}