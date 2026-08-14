"""
Image quality gate (PRD 10.2, FR-IMG-001/002).
Runs before OCR so we don't waste OCR/LLM cost+latency on unusable images.
"""
import cv2
import numpy as np


BLUR_THRESHOLD = 25.0       # variance of Laplacian; below this = too blurry
MIN_WIDTH, MIN_HEIGHT = 400, 250
BRIGHTNESS_LOW, BRIGHTNESS_HIGH = 40, 235  # mean pixel value bounds


def _blur_score(gray: np.ndarray) -> float:
    return cv2.Laplacian(gray, cv2.CV_64F).var()


def assess_image_quality(image_bytes: bytes) -> dict:
    """
    Returns {"ok": bool, "issues": [str, ...]} with plain-language issues
    so the client can show a specific recapture instruction (FR-IMG-002).
    """
    arr = np.frombuffer(image_bytes, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        return {"ok": False, "issues": ["unreadable_image"]}

    h, w = img.shape[:2]
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    issues = []

    if w < MIN_WIDTH or h < MIN_HEIGHT:
        issues.append("resolution_too_low")

    blur = _blur_score(gray)
    if blur < BLUR_THRESHOLD:
        issues.append("image_too_blurry")

    brightness = float(np.mean(gray))
    if brightness < BRIGHTNESS_LOW:
        issues.append("image_too_dark")
    elif brightness > BRIGHTNESS_HIGH:
        issues.append("image_too_bright_or_glare")

    return {"ok": len(issues) == 0, "issues": issues, "blur_score": blur, "brightness": brightness}


def preprocess_for_rapidocr(image: "bytes | np.ndarray"):
    """Accepts either raw image bytes (a full photo) or an already-decoded
    BGR ndarray (e.g. a field crop coming out of detection.py) so the same
    preprocessing runs whether we're OCRing a whole card or one field box.
    """
    if isinstance(image, (bytes, bytearray)):
        img = cv2.imdecode(np.frombuffer(image, np.uint8), cv2.IMREAD_COLOR)
    else:
        img = image.copy()

    if img is None:
        raise ValueError("Failed to decode image for OCR.")

    # Scale up small field crops to give the OCR CNN enough resolution
    # RapidOCR struggles if text height drops below ~16-32 pixels.
    h, w = img.shape[:2]
    if h < 32 or w < 32:
        scale = max(32.0 / max(1, h), 32.0 / max(1, w))
        scale = min(scale, 4.0)  # cap scaling to prevent huge blowups
        if scale > 1.0:
            img = cv2.resize(img, None, fx=scale, fy=scale,
                             interpolation=cv2.INTER_CUBIC)

    # Modern OCR models (DBNet) are trained on natural color images.
    # Grayscale conversion and contrast enhancement (CLAHE) often destroy
    # subtle color gradients and amplify background noise (like textures).
    # We leave the image in BGR format and just add the padding.

    # Add a generous border so RapidOCR's text detector (DBNet) has enough
    # breathing room to detect boundary characters (like '#' or the first/last letters).
    # We use a white constant border (255,255,255) or REPLICATE. Replicate is safer.
    img = cv2.copyMakeBorder(img, 25, 25, 25, 25, cv2.BORDER_REPLICATE)

    return img
