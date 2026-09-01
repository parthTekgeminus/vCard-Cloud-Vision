"""
Card image validation service.
Combines Gemini multimodal visual inspection (detecting multi-card frames, non-card objects, and quality issues)
with post-OCR content heuristics.
"""

import json
import logging
import re
from io import BytesIO
from typing import Any, Optional

import PIL.Image
from google import genai
from app.core.config import settings

logger = logging.getLogger(__name__)

# Minimum OCR text length (characters) to consider as potential card content
# when no deterministic fields (email/phone/website) are found.
MIN_OCR_TEXT_LENGTH = 15

_genai_client = None


def get_genai_client() -> genai.Client:
    global _genai_client
    if _genai_client is None:
        _genai_client = genai.Client(api_key=settings.GEMINI_API_KEY)
    return _genai_client


def _decode_image(image_bytes: bytes) -> Optional[PIL.Image.Image]:
    if not image_bytes:
        return None
    try:
        return PIL.Image.open(BytesIO(image_bytes))
    except Exception as e:
        logger.error("Failed to decode image for validation: %s", e)
        return None


def validate_card_image(image_bytes: bytes) -> dict[str, Any]:
    """
    Validates a captured card image using Gemini visual intelligence.
    
    Checks:
      1. Multi-card detection: If 2 or more cards appear in a single frame.
      2. Valid business card detection: Distinguishes business/visiting cards from
         random objects, people, food, receipts, invoices, blank surfaces, etc.
      3. Quality check: Verifies focus, blurriness, and lighting.

    Returns:
      {
        "valid": bool,
        "is_card": bool,
        "card_count": int,
        "quality_ok": bool,
        "validation_status": "valid_single_card" | "multiple_cards" | "not_a_card" | "poor_quality",
        "error_code": "MULTIPLE_CARDS_DETECTED" | "NOT_A_CARD" | "POOR_QUALITY" | None,
        "message": str
      }
    """
    img = _decode_image(image_bytes)
    if img is None:
        return {
            "valid": False,
            "is_card": False,
            "card_count": 0,
            "quality_ok": False,
            "validation_status": "not_a_card",
            "error_code": "UNREADABLE_IMAGE",
            "message": "We couldn't read that image. Please select a valid photo.",
        }

    # Minimum dimension check
    width, height = img.size
    if width < 150 or height < 150:
        return {
            "valid": False,
            "is_card": False,
            "card_count": 0,
            "quality_ok": False,
            "validation_status": "poor_quality",
            "error_code": "POOR_QUALITY",
            "message": "Image resolution is too low. Move closer or use a higher-resolution photo.",
        }

    prompt = """You are a strict, real-time image validation engine for a Business/Visiting Card Scanner app.
Analyze the provided image frame and determine:
1. is_card: boolean (true ONLY if the primary subject in the photo is a legitimate physical or digital business card, visiting card, or corporate contact card. Return false if it is a random object, scenery, person, selfie, animal, food, vehicle, screenshot of non-card app, certificate, receipt, bill, invoice, blank table/desk, wall, credit card, id card/passport, book page, or general document).
2. card_count: integer (how many distinct business/visiting cards are visible in this single image frame? Count carefully: 0 if no cards, 1 if one card, 2 or more if multiple cards are placed together).
3. quality_ok: boolean (true if the text and details on the card are sharp, well-lit, and legible; false if extremely blurry, pitch dark, extreme glare, or washed out).
4. validation_status: string ('valid_single_card' | 'multiple_cards' | 'not_a_card' | 'poor_quality')
   - 'multiple_cards': if card_count >= 2
   - 'not_a_card': if is_card is false or card_count == 0
   - 'poor_quality': if is_card is true and card_count == 1 but quality_ok is false
   - 'valid_single_card': if is_card is true, card_count == 1, and quality_ok is true
5. error_code: string or null
   - 'MULTIPLE_CARDS_DETECTED' for multiple_cards
   - 'NOT_A_CARD' for not_a_card
   - 'POOR_QUALITY' for poor_quality
   - null for valid_single_card
6. message: string
   - For multiple_cards: "You cannot upload two cards in one image, please click image of one card at a time."
   - For not_a_card: "Please upload a valid card image."
   - For poor_quality: "The image is too blurry or poorly lit. Please hold steady and retake in good lighting."
   - For valid_single_card: "Valid card detected."

Return ONLY valid JSON matching this exact schema:
{
  "is_card": bool,
  "card_count": int,
  "quality_ok": bool,
  "validation_status": "valid_single_card" | "multiple_cards" | "not_a_card" | "poor_quality",
  "error_code": "MULTIPLE_CARDS_DETECTED" | "NOT_A_CARD" | "POOR_QUALITY" | null,
  "message": str
}
"""

    try:
        client = get_genai_client()
        model_name = settings.GEMINI_LOGO_MODEL if "flash" in settings.GEMINI_LOGO_MODEL else "gemini-2.5-flash"
        response = client.models.generate_content(
            model=model_name,
            contents=[img, prompt]
        )
        response_text = response.text.strip()

        # Clean JSON block if wrapped in markdown
        json_match = re.search(r'\{.*\}', response_text, re.DOTALL)
        if json_match:
            response_text = json_match.group(0)

        data = json.loads(response_text)

        is_card = bool(data.get("is_card", False))
        card_count = int(data.get("card_count", 0))
        quality_ok = bool(data.get("quality_ok", True))
        status = data.get("validation_status", "valid_single_card")

        # Normalize and enforce business rules
        if card_count >= 2 or status == "multiple_cards":
            return {
                "valid": False,
                "is_card": True,
                "card_count": max(2, card_count),
                "quality_ok": quality_ok,
                "validation_status": "multiple_cards",
                "error_code": "MULTIPLE_CARDS_DETECTED",
                "message": "You cannot upload two cards in one image, please click image of one card at a time.",
            }

        if not is_card or card_count == 0 or status == "not_a_card":
            return {
                "valid": False,
                "is_card": False,
                "card_count": 0,
                "quality_ok": False,
                "validation_status": "not_a_card",
                "error_code": "NOT_A_CARD",
                "message": "Please upload a valid card image.",
            }

        if not quality_ok or status == "poor_quality":
            return {
                "valid": False,
                "is_card": True,
                "card_count": 1,
                "quality_ok": False,
                "validation_status": "poor_quality",
                "error_code": "POOR_QUALITY",
                "message": data.get("message") or "The image is too blurry or poorly lit. Please hold steady and retake in good lighting.",
            }

        return {
            "valid": True,
            "is_card": True,
            "card_count": 1,
            "quality_ok": True,
            "validation_status": "valid_single_card",
            "error_code": None,
            "message": "Valid card detected.",
        }

    except Exception as exc:
        logger.warning("Gemini visual validation error (falling back to lenient pass): %s", exc)
        # Fallback if Gemini request fails: allow image to proceed to OCR phase
        return {
            "valid": True,
            "is_card": True,
            "card_count": 1,
            "quality_ok": True,
            "validation_status": "valid_single_card",
            "error_code": None,
            "message": "Valid card detected.",
        }


def validate_is_card(
    ocr_text: str,
    deterministic_results: dict,
    card_detected: bool,
    card_detector_active: bool,
) -> dict:
    """
    Post-OCR heuristic validation fallback.
    Returns {"is_card": bool, "reason": str}.
    """
    # Signal 1: YOLO says "no card here"
    if card_detector_active and not card_detected:
        logger.info("Card detector active but found no card — flagging as not_a_card")
        return {
            "is_card": False,
            "reason": "Please upload a valid card image.",
        }

    # Signal 2: content heuristic — no structured fields AND very little text
    has_emails = len(deterministic_results.get("emails", [])) > 0
    has_phones = len(deterministic_results.get("phones", [])) > 0
    has_websites = len(deterministic_results.get("websites", [])) > 0
    text_length = len((ocr_text or "").strip())

    has_any_field = has_emails or has_phones or has_websites

    if not has_any_field and text_length < MIN_OCR_TEXT_LENGTH:
        logger.info(
            "No deterministic fields found and OCR text length=%d < %d — flagging as not_a_card",
            text_length, MIN_OCR_TEXT_LENGTH,
        )
        return {
            "is_card": False,
            "reason": "Please upload a valid card image.",
        }

    return {"is_card": True, "reason": ""}
