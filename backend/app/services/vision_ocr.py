import io
import logging
import re
import threading
import unicodedata

import phonenumbers
from google.cloud import vision
from PIL import Image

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
        page_langs = getattr(getattr(page, "property", None),
                             "detected_languages", None) or []
        block_langs = [
            lang
            for block in getattr(page, "blocks", None) or []
            for lang in (getattr(getattr(block, "property", None), "detected_languages", None) or [])
        ]
        sources = list(page_langs) + block_langs   # page = main language; blocks catch English lines        
        for lang in sources:
            code = getattr(lang, "language_code", None)
            if not code:
                continue
            conf = float(getattr(lang, "confidence", 0.0) or 0.0)
            if conf >= scores.get(code, -1.0):
                scores[code] = conf
    return sorted(scores, key=scores.get, reverse=True)


# Vision scores real words ~0.95+. A Latin-looking word below this score is a likely
# script misread, e.g. Arabic-Indic digits read as "91r va avr" next to an English email.
SUSPECT_WORD_CONFIDENCE = 0.65
# \d is Unicode-aware in Python
_PHONE_TEXT_RE = re.compile(r"^\+?[\d\s\-\(\)\.]+$")


def _is_suspect(word: dict) -> bool:
    text = word.get("text") or ""
    return word.get("confidence", 1.0) < SUSPECT_WORD_CONFIDENCE and any(
        ch.isascii() and ch.isalnum() for ch in text
    )


def _box(word: dict) -> tuple[int, int, int, int]:
    xs = [x for x, _ in word["vertices"]]
    ys = [y for _, y in word["vertices"]]
    return min(xs), min(ys), max(xs), max(ys)


def _same_line(a: dict, b: dict) -> bool:
    _, ay0, _, ay1 = _box(a)
    _, by0, _, by1 = _box(b)
    height = max(ay1 - ay0, 1)
    return abs((ay0 + ay1) / 2 - (by0 + by1) / 2) < height * 0.6


def _looks_like_valid_phone(text: str) -> bool:
    if not _PHONE_TEXT_RE.match(text):
        return False
    digits = re.sub(r"\D", "", text)
    if not 7 <= len(digits) <= 15:
        return False
    if text.startswith("+"):
        try:
            return phonenumbers.is_valid_number(phonenumbers.parse(text, None))
        except phonenumbers.NumberParseException:
            return False
    return True


def _ocr_crop(client, png_bytes: bytes) -> tuple[str, float]:
    """One Vision call on a small crop. Kept separate so tests can fake it."""
    with track_ai_call(PROVIDER_VISION, "ocr_reread", model="annotate_image", units=1):
        resp = client.document_text_detection(
            image=vision.Image(content=png_bytes),
            timeout=settings.VISION_TIMEOUT_SECONDS,
            retry=None,
        )
    annotation = resp.full_text_annotation
    words = [
        w for p in annotation.pages for b in p.blocks for pa in b.paragraphs for w in pa.words]
    conf = min((w.confidence for w in words), default=0.0)
    return (annotation.text or "").strip(), conf


def _has_non_latin_letters(words: list[dict]) -> bool:
    """Script misreads only happen on cards that mix Latin with another script."""
    return any(
        ch.isalpha() and not ch.isascii() and "LATIN" not in unicodedata.name(ch, "")
        for w in words for ch in (w.get("text") or "")
    )


def _reread_suspect_lines(client, image_bytes: bytes, text: str, words: list[dict]):
    """Re-OCR low-confidence Latin-looking runs; replace them only if the re-read is a valid phone."""
    if not _has_non_latin_letters(words) or not any(_is_suspect(w) for w in words):
        return text, words
    img = Image.open(io.BytesIO(image_bytes)).convert("RGB")
    handled: set[int] = set()
    for seed in words:
        if id(seed) in handled or not _is_suspect(seed):
            continue
        line = [w for w in words if _same_line(seed, w)]
        suspects = [w for w in line if _is_suspect(w)]
        handled.update(id(w) for w in suspects)
        # A misread digit run gives several unsure words on one line, at least one with a digit.
        if len(suspects) < 3 or not any(ch.isdigit() for w in suspects for ch in w["text"]):
            continue

        x0 = min(_box(w)[0] for w in suspects)
        x1 = max(_box(w)[2] for w in suspects)
        height = max(_box(seed)[3] - _box(seed)[1], 1)
        # Words inside the suspect span, plus "+", "-" or "(" right next to it.
        group = [
            w for w in line
            if (_box(w)[0] >= x0 and _box(w)[2] <= x1)
            or (set(w["text"]) <= set("+-().") and x0 - 2 * height <= _box(w)[0] <= x1 + 2 * height)
        ]
        bx0 = min(_box(w)[0] for w in group)
        by0 = min(_box(w)[1] for w in group)
        bx1 = max(_box(w)[2] for w in group)
        by1 = max(_box(w)[3] for w in group)
        pad = height // 2
        crop = img.crop((max(0, bx0 - pad), max(0, by0 - pad),
                         min(img.width, bx1 + pad), min(img.height, by1 + pad)))
        crop = crop.resize((crop.width * 3, crop.height * 3), Image.LANCZOS)
        buf = io.BytesIO()
        crop.save(buf, "PNG")
        try:
            reread, conf = _ocr_crop(client, buf.getvalue())
        except Exception as exc:          # never fail the scan because of the re-read
            logger.warning("OCR re-read failed: %s", exc)
            continue
        if not _looks_like_valid_phone(reread):
            continue
        pattern = r"\s*".join(re.escape(w["text"]) for w in group)
        text, n = re.subn(pattern, reread, text, count=1)
        if n:
            words = [w for w in words if w not in group]
            words.append({"vertices": [(bx0, by0), (bx1, by0), (bx1, by1), (bx0, by1)],
                          "confidence": conf, "type": "text", "text": reread})
            logger.info("OCR re-read replaced %r with %r",
                        " ".join(w["text"] for w in group), reread)
    return text, words


def extract_ocr_with_languages(image_bytes: bytes) -> tuple[str, list[dict], list[str]]:
    """
    Uses Google Cloud Vision API (DOCUMENT_TEXT_DETECTION) with multi-language hints.
    Returns (full_text, fields_bboxes, detected_languages).
    """
    try:
        client = _get_vision_client()
        image = vision.Image(content=image_bytes)
        image_context = vision.ImageContext(
            language_hints=GLOBAL_LANGUAGE_HINTS)

        request = vision.AnnotateImageRequest(
            image=image,
            features=[vision.Feature(
                type_=vision.Feature.Type.DOCUMENT_TEXT_DETECTION)],
            image_context=image_context,
        )
        with track_ai_call(
            PROVIDER_VISION,
            "ocr",
            model="annotate_image",
            units=len(request.features),
        ):
            response = client.annotate_image(
                request,
                timeout=settings.VISION_TIMEOUT_SECONDS,
                retry=None
            )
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
                            box = [(vertex.x, vertex.y)
                                   for vertex in word.bounding_box.vertices]
                            if len(box) >= 3:
                                word_text = "".join(
                                    [symbol.text for symbol in getattr(
                                        word, "symbols", [])]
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
                box = [(vertex.x, vertex.y)
                       for vertex in ann.bounding_poly.vertices]
                if len(box) >= 3:
                    fields_bboxes.append({
                        "vertices": box,
                        "confidence": 0.95,
                        "type": "text",
                        "text": ann.description
                    })

        if text:
            text = unicodedata.normalize("NFC", text)

        if text and fields_bboxes:
            try:
                text, fields_bboxes = _reread_suspect_lines(client, image_bytes, text, fields_bboxes)
            except Exception as exc:  # the re-read is optional, so keep the first OCR result
                logger.warning("OCR re-read skipped: %s", exc)

        return text, fields_bboxes, detected_languages
    except Exception as e:
        logger.error("Error during Cloud Vision OCR: %s", e)
        raise


def extract_text_from_image(image_bytes: bytes) -> tuple[str, list[dict]]:
    """Backwards-compatible wrapper returning (full_text, fields_bboxes)."""
    text, fields_bboxes, _ = extract_ocr_with_languages(image_bytes)
    return text, fields_bboxes
