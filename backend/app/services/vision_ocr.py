import logging
import unicodedata
import threading
from google.cloud import vision

from app.core.config import settings
from app.services.ai_usage import PROVIDER_VISION, track_ai_call
from app.services.cloud_clock import ensure_cloud_clock_synced, get_clock_epoch

logger = logging.getLogger(__name__)
_vision_client = None
_vision_client_epoch = -1
_vision_client_lock = threading.Lock()


def _get_vision_client():
    """Share the thread-safe gRPC channel across front/back and later scans."""
    global _vision_client, _vision_client_epoch
    ensure_cloud_clock_synced()
    epoch = get_clock_epoch()
    if _vision_client is None or _vision_client_epoch != epoch:
        with _vision_client_lock:
            epoch = get_clock_epoch()
            if _vision_client is None or _vision_client_epoch != epoch:
                _vision_client = vision.ImageAnnotatorClient()
                _vision_client_epoch = epoch
    return _vision_client

# Comprehensive language hints covering English, South Asian, Middle Eastern,
# East Asian, European, and Cyrillic scripts.
GLOBAL_LANGUAGE_HINTS = [
    "en",  # English
    "hi",  # Hindi / Devanagari
    "ar",  # Arabic
    "ur",  # Urdu
    "zh",  # Chinese (Simplified & Traditional)
    "ja",  # Japanese
    "ko",  # Korean
    "es",  # Spanish
    "fr",  # French
    "de",  # German
    "ru",  # Russian / Cyrillic
    "sa",  # Sanskrit
    "bn",  # Bengali
    "ta",  # Tamil
    "te",  # Telugu
    "mr",  # Marathi
    "gu",  # Gujarati
    "pa",  # Punjabi / Gurmukhi
    "kn",  # Kannada
    "ml",  # Malayalam
]

def _collect_detected_languages(pages) -> list[str]:
    """Read Vision's free detected_languages list sorted by highest confidence."""
    scores: dict[str, float] = {}
    for page in pages:
        page_langs = getattr(getattr(page, "property", None), "detected_languages", None) or []
        sources = page_langs
        if not sources:
            sources = [
                lang
                for block in getattr(page, "blocks", None) or []
                for lang in (getattr(getattr(block, "property", None), "detected_languages", None) or [])
            ]
        for lang in sources:
            code = getattr(lang, "language_code", None)
            if not code:
                continue
            conf = float(getattr(lang, "confidence", 0.0) or 0.0)
            if conf >= scores.get(code, -1.0):
                scores[code] = conf
    return sorted(scores, key=scores.get, reverse=True)

def extract_ocr_with_languages(image_bytes: bytes) -> tuple[str, list[dict], list[str]]:
    """
    Uses Google Cloud Vision API (DOCUMENT_TEXT_DETECTION) with multi-language hints.
    Returns (full_text, fields_bboxes, detected_languages).
    """
    try:
        client = _get_vision_client()
        image = vision.Image(content=image_bytes)
        image_context = vision.ImageContext(language_hints=GLOBAL_LANGUAGE_HINTS)

        request = vision.AnnotateImageRequest(
            image=image,
            features=[vision.Feature(type_=vision.Feature.Type.DOCUMENT_TEXT_DETECTION)],
            image_context=image_context,
        )
        with track_ai_call(
            PROVIDER_VISION,
            "ocr",
            model="annotate_image",
            units=len(request.features),
        ):
            response = client.annotate_image(
                request, timeout=settings.VISION_TIMEOUT_SECONDS, retry=None)
            if response.error.message:
                raise Exception(f"Vision API error: {response.error.message}")

        text = ""
        fields_bboxes = []
        detected_languages: list[str] = []

        if response.full_text_annotation and response.full_text_annotation.text:
            text = response.full_text_annotation.text
            pages = response.full_text_annotation.pages
            detected_languages = _collect_detected_languages(pages)
            for page in pages:
                for block in page.blocks:
                    for paragraph in block.paragraphs:
                        for word in paragraph.words:
                            box = [(vertex.x, vertex.y) for vertex in word.bounding_box.vertices]
                            if len(box) >= 3:
                                word_text = "".join(
                                    [symbol.text for symbol in getattr(word, "symbols", [])]
                                )
                                fields_bboxes.append({
                                    "vertices": box,
                                    "confidence": getattr(word, "confidence", 1.0),
                                    "type": "text",
                                    "text": word_text
                                })
        elif response.text_annotations:
            text = response.text_annotations[0].description
            for ann in response.text_annotations[1:]:
                box = [(vertex.x, vertex.y) for vertex in ann.bounding_poly.vertices]
                if len(box) >= 3:
                    fields_bboxes.append({
                        "vertices": box,
                        "confidence": 0.95,
                        "type": "text",
                        "text": ann.description
                    })

        if text:
            text = unicodedata.normalize("NFC", text)

        return text, fields_bboxes, detected_languages
    except Exception as e:
        logger.error("Error during Cloud Vision OCR: %s", e)
        raise

def extract_text_from_image(image_bytes: bytes) -> tuple[str, list[dict]]:
    """Backwards-compatible wrapper returning (full_text, fields_bboxes)."""
    text, fields_bboxes, _ = extract_ocr_with_languages(image_bytes)
    return text, fields_bboxes