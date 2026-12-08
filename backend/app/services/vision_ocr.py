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


def extract_text_from_image(image_bytes: bytes) -> tuple[str, list[dict]]:
    """
    Uses Google Cloud Vision API (DOCUMENT_TEXT_DETECTION and LOGO_DETECTION)
    with multi-language hints to extract text in any script (Latin, Devanagari,
    Arabic/Urdu, CJK, etc.) and logos with bounding boxes.
    Returns a tuple of (full_text, fields_bboxes).
    """
    try:
        client = _get_vision_client()
        image = vision.Image(content=image_bytes)

        # Supply language hints so Cloud Vision activates multilingual OCR models
        image_context = vision.ImageContext(language_hints=GLOBAL_LANGUAGE_HINTS)

        request = vision.AnnotateImageRequest(
            image=image,
            features=[
                vision.Feature(type_=vision.Feature.Type.DOCUMENT_TEXT_DETECTION),
                vision.Feature(type_=vision.Feature.Type.LOGO_DETECTION),
            ],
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

        # 1. Primary Text Extraction: Full Document Annotation
        if response.full_text_annotation and response.full_text_annotation.text:
            text = response.full_text_annotation.text
            for page in response.full_text_annotation.pages:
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
            # Fallback to standard text annotations if full_text_annotation is empty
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

        # Normalize unicode text to NFC (canonical composition) to preserve combined glyphs
        if text:
            text = unicodedata.normalize("NFC", text)

        # 2. Logo Detection
        for logo in response.logo_annotations:
            box = [(vertex.x, vertex.y) for vertex in logo.bounding_poly.vertices]
            if len(box) >= 3:
                fields_bboxes.append({
                    "vertices": box,
                    "confidence": logo.score,
                    "type": "logo",
                    "description": logo.description
                })

        return text, fields_bboxes
    except Exception as e:
        logger.error("Error during Cloud Vision OCR: %s", e)
        raise
