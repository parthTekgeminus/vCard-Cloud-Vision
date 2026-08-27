"""
Non-card image detection (post-OCR heuristic + optional YOLO gate).

After OCR and deterministic parsing, we check whether the uploaded image
actually looks like a business card.  Two signals are combined:

1. **YOLO CardDetector** — if configured and it found no card above its
   confidence threshold, that's a strong negative signal.
2. **Content heuristic** — business cards almost always contain at least
   one phone number, email, or a reasonable amount of structured text.
   If the OCR text is very short *and* the deterministic parsers found
   nothing, the image is probably not a card.

The function returns a result dict so the caller can set the right job
status and warning message.
"""
import logging

logger = logging.getLogger(__name__)

# Minimum OCR text length (characters) to consider as potential card content
# when no deterministic fields (email/phone/website) are found.
MIN_OCR_TEXT_LENGTH = 15


def validate_is_card(
    ocr_text: str,
    deterministic_results: dict,
    card_detected: bool,
    card_detector_active: bool,
) -> dict:
    """Returns {"is_card": bool, "reason": str}.

    Parameters
    ----------
    ocr_text : str
        The full OCR text extracted from all card sides.
    deterministic_results : dict
        Output of ``run_deterministic_parsers`` — has keys
        ``emails``, ``phones``, ``websites``.
    card_detected : bool
        Whether the YOLO CardDetector found a card in the image.
    card_detector_active : bool
        Whether the YOLO CardDetector model is loaded (vs. no-op).
    """
    # Signal 1: YOLO says "no card here"
    if card_detector_active and not card_detected:
        logger.info(
            "Card detector active but found no card — flagging as not_a_card")
        return {
            "is_card": False,
            "reason": "The image uploaded does not seem like a business card. "
                      "Please upload a clear photo of a business/visiting card.",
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
            "reason": "The image uploaded does not seem like a business card. "
                      "We couldn't find any contact information. "
                      "Please upload a clear photo of a business/visiting card.",
        }

    return {"is_card": True, "reason": ""}
