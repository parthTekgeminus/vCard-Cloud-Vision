"""Hybrid business-card logo extraction.

Detection order:
1. Google Cloud Vision logo detection for recognized brands.
2. OpenCV contour fallback for unknown logos and arbitrary geometric shapes.

The fallback does not blindly select the largest contour because that is often
an outer card border, a photo, or a large text block. Candidates are filtered
and scored using size, border contact, compactness, solidity, edge density,
color variation, and placement.
"""

from __future__ import annotations

import base64
import logging
from dataclasses import dataclass
from typing import Any, Optional

import cv2
import numpy as np
from google.cloud import vision

logger = logging.getLogger(__name__)

# Candidate limits relative to the full card image.
MIN_AREA_RATIO = 0.002
MAX_AREA_RATIO = 0.42
MAX_BORDER_AREA_RATIO = 0.18
MIN_SIDE_PX = 18
DEFAULT_PADDING_RATIO = 0.08


@dataclass(frozen=True)
class LogoCandidate:
    x: int
    y: int
    width: int
    height: int
    confidence: float
    provider: str
    shape: str = "unknown"

    @property
    def area(self) -> int:
        return self.width * self.height


def _empty_result() -> dict[str, Any]:
    return {
        "logo": {
            "storage_uri": None,
            "bounding_box": None,
            "confidence": 0.0,
            "user_approved": False,
        },
        "logo_base64": None,
    }


def _decode_image(image_bytes: bytes) -> Optional[np.ndarray]:
    if not image_bytes:
        return None
    return cv2.imdecode(np.frombuffer(image_bytes, np.uint8), cv2.IMREAD_COLOR)


def _clamp_box(
    x: int,
    y: int,
    width: int,
    height: int,
    image_width: int,
    image_height: int,
    padding_ratio: float = DEFAULT_PADDING_RATIO,
) -> tuple[int, int, int, int]:
    padding = int(round(max(width, height) * max(0.0, padding_ratio)))
    x1 = max(0, x - padding)
    y1 = max(0, y - padding)
    x2 = min(image_width, x + width + padding)
    y2 = min(image_height, y + height + padding)
    return x1, y1, x2, y2


def _shape_name(contour: np.ndarray) -> str:
    perimeter = cv2.arcLength(contour, True)
    if perimeter <= 0:
        return "unknown"

    approximation = cv2.approxPolyDP(contour, 0.035 * perimeter, True)
    vertices = len(approximation)
    x, y, width, height = cv2.boundingRect(contour)
    aspect_ratio = width / max(1.0, float(height))
    area = cv2.contourArea(contour)
    circularity = 4.0 * np.pi * area / max(perimeter * perimeter, 1.0)

    if circularity >= 0.72:
        return "circular"
    if vertices == 4:
        return "square" if 0.85 <= aspect_ratio <= 1.15 else "rectangle"
    if vertices == 6:
        return "hexagonal"
    if 3 <= vertices <= 10:
        return "polygonal"
    return "irregular"


def _cloud_vision_candidate(image_bytes: bytes, image_shape: tuple[int, ...]) -> Optional[LogoCandidate]:
    """Return the strongest valid Google Cloud Vision logo annotation."""
    try:
        client = vision.ImageAnnotatorClient()
        response = client.logo_detection(
            image=vision.Image(content=image_bytes))
        if response.error.message:
            logger.warning(
                "Cloud Vision logo detection failed: %s", response.error.message)
            return None

        image_height, image_width = image_shape[:2]
        candidates: list[LogoCandidate] = []
        for annotation in response.logo_annotations:
            vertices = annotation.bounding_poly.vertices
            xs = [int(vertex.x or 0) for vertex in vertices]
            ys = [int(vertex.y or 0) for vertex in vertices]
            if not xs or not ys:
                continue

            x1, x2 = max(0, min(xs)), min(image_width, max(xs))
            y1, y2 = max(0, min(ys)), min(image_height, max(ys))
            width, height = x2 - x1, y2 - y1
            if width < MIN_SIDE_PX or height < MIN_SIDE_PX:
                continue

            score = float(getattr(annotation, "score", 0.0) or 0.0)
            candidates.append(
                LogoCandidate(
                    x=x1,
                    y=y1,
                    width=width,
                    height=height,
                    confidence=max(0.0, min(1.0, score)),
                    provider="cloud_vision",
                    shape="recognized_logo",
                )
            )

        return max(candidates, key=lambda item: item.confidence, default=None)
    except Exception as exc:
        # A credential/network failure should not prevent local contour fallback.
        logger.warning("Cloud Vision logo detection unavailable: %s", exc)
        return None


def _contour_score(
    contour: np.ndarray,
    image: np.ndarray,
    edges: np.ndarray,
) -> Optional[LogoCandidate]:
    image_height, image_width = image.shape[:2]
    image_area = float(image_width * image_height)
    contour_area = float(cv2.contourArea(contour))
    if contour_area <= 0:
        return None

    x, y, width, height = cv2.boundingRect(contour)
    box_area = float(width * height)
    area_ratio = box_area / image_area
    if width < MIN_SIDE_PX or height < MIN_SIDE_PX:
        return None
    if area_ratio < MIN_AREA_RATIO or area_ratio > MAX_AREA_RATIO:
        return None

    # Reject text blocks or long borders which usually have extreme aspect ratios
    aspect_ratio = width / max(1.0, float(height))
    if aspect_ratio < 0.25 or aspect_ratio > 4.0:
        return None

    touches_border = x <= 2 or y <= 2 or x + \
        width >= image_width - 2 or y + height >= image_height - 2
    if touches_border and area_ratio > MAX_BORDER_AREA_RATIO:
        return None

    hull = cv2.convexHull(contour)
    hull_area = float(cv2.contourArea(hull))
    solidity = contour_area / max(hull_area, 1.0)
    extent = contour_area / max(box_area, 1.0)

    perimeter = cv2.arcLength(contour, True)
    circularity = 4.0 * np.pi * contour_area / max(perimeter * perimeter, 1.0)
    compactness = max(0.0, min(1.0, max(solidity, circularity)))

    roi_edges = edges[y: y + height, x: x + width]
    edge_density = float(np.count_nonzero(roi_edges)) / max(box_area, 1.0)
    # Text-only boxes tend to have very high edge density. Completely flat
    # regions tend to have almost none. Logos commonly sit between them.
    edge_score = 1.0 - min(1.0, abs(edge_density - 0.16) / 0.16)

    roi = image[y: y + height, x: x + width]
    hsv = cv2.cvtColor(roi, cv2.COLOR_BGR2HSV)
    saturation = float(np.mean(hsv[:, :, 1])) / 255.0
    color_score = min(1.0, saturation * 2.2)

    # Business-card logos are often near a corner or one side. This is a weak
    # prior, not a requirement, so centered logos can still win.
    center_x = (x + width / 2.0) / image_width
    center_y = (y + height / 2.0) / image_height
    nearest_edge = min(center_x, 1.0 - center_x, center_y, 1.0 - center_y)
    placement_score = max(0.0, 1.0 - nearest_edge / 0.5)

    # Favor visible but not card-sized regions.
    size_score = min(1.0, area_ratio / 0.08)
    if area_ratio > 0.25:
        size_score *= 0.65

    score = (
        0.25 * compactness
        + 0.20 * max(0.0, min(1.0, extent))
        + 0.20 * edge_score
        + 0.15 * color_score
        + 0.10 * placement_score
        + 0.10 * size_score
    )
    if touches_border:
        score *= 0.82

    # Local contour detection is heuristic, so cap confidence below a strong
    # semantic Cloud Vision recognition score.
    confidence = max(0.0, min(0.88, 0.35 + 0.60 * score))
    return LogoCandidate(x, y, width, height, confidence, "opencv_contour", _shape_name(contour))


def _contour_candidate(image: np.ndarray, text_boxes: Optional[list[list[tuple[int, int]]]] = None) -> Optional[LogoCandidate]:
    """Find an unknown logo using multi-scale contour grouping and scoring."""
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    gray = cv2.GaussianBlur(gray, (5, 5), 0)

    # Automatic thresholds adapt better to dark, light, and colored cards.
    median = float(np.median(gray))
    lower = int(max(0, 0.66 * median))
    upper = int(min(255, max(lower + 1, 1.33 * median)))
    edges = cv2.Canny(gray, lower, upper)

    # ── TEXT MASKING ──
    # Erase any edges that fall inside text polygons to prevent text blocks
    # from being recognized as a graphical logo.
    if text_boxes:
        for box in text_boxes:
            pts = np.array(box, np.int32)
            pts = pts.reshape((-1, 1, 2))
            cv2.fillPoly(edges, [pts], 0)

    # Close nearby strokes so text-like fragments inside a graphic mark can be
    # considered together, while preserving circular and polygonal outlines.
    image_height, image_width = image.shape[:2]
    kernel_size = max(3, int(round(min(image_width, image_height) * 0.012)))
    if kernel_size % 2 == 0:
        kernel_size += 1
    kernel = cv2.getStructuringElement(
        cv2.MORPH_ELLIPSE, (kernel_size, kernel_size))
    grouped = cv2.morphologyEx(edges, cv2.MORPH_CLOSE, kernel, iterations=2)
    grouped = cv2.dilate(grouped, kernel, iterations=1)

    contours, _ = cv2.findContours(
        grouped, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    candidates = [candidate for contour in contours if (
        candidate := _contour_score(contour, image, edges))]
    return max(candidates, key=lambda item: item.confidence, default=None)


def _encode_crop(image: np.ndarray, candidate: LogoCandidate) -> Optional[str]:
    image_height, image_width = image.shape[:2]
    x1, y1, x2, y2 = _clamp_box(
        candidate.x,
        candidate.y,
        candidate.width,
        candidate.height,
        image_width,
        image_height,
    )
    crop = image[y1:y2, x1:x2]
    if crop.size == 0:
        return None

    # PNG preserves sharp logo edges and avoids JPEG artifacts.
    success, encoded = cv2.imencode(
        ".png", crop, [cv2.IMWRITE_PNG_COMPRESSION, 6])
    if not success:
        return None
    return base64.b64encode(encoded).decode("ascii")


def _candidate_box(candidate: LogoCandidate, image: np.ndarray) -> dict[str, Any]:
    image_height, image_width = image.shape[:2]
    x1, y1, x2, y2 = _clamp_box(
        candidate.x,
        candidate.y,
        candidate.width,
        candidate.height,
        image_width,
        image_height,
    )
    return {
        "x": x1,
        "y": y1,
        "width": x2 - x1,
        "height": y2 - y1,
        "image_width": image_width,
        "image_height": image_height,
        "normalized": {
            "x": round(x1 / image_width, 6),
            "y": round(y1 / image_height, 6),
            "width": round((x2 - x1) / image_width, 6),
            "height": round((y2 - y1) / image_height, 6),
        },
        "shape": candidate.shape,
        "detector": candidate.provider,
    }


def _text_logo_candidate(
    text_boxes: list[dict],
    company_name: Optional[str],
) -> Optional[LogoCandidate]:
    if not text_boxes or not company_name:
        return None

    company_words = [w.strip().lower() for w in company_name.split() if w.strip()]
    if not company_words:
        return None

    matching_boxes = []
    for box in text_boxes:
        text = box.get("text", "").strip().lower()
        if not text:
            continue
        # If the extracted text word is part of the company name, or vice versa
        if any(cw in text for cw in company_words) or any(text in cw for cw in company_words):
            matching_boxes.append(box)

    if not matching_boxes:
        return None

    all_xs = []
    all_ys = []
    for box in matching_boxes:
        for v in box.get("vertices", []):
            all_xs.append(v[0])
            all_ys.append(v[1])

    if not all_xs or not all_ys:
        return None

    x = min(all_xs)
    y = min(all_ys)
    width = max(all_xs) - x
    height = max(all_ys) - y
    
    if width <= 0 or height <= 0:
        return None

    # Text logos should have a high confidence if they matched the company name directly
    return LogoCandidate(
        x=x,
        y=y,
        width=width,
        height=height,
        confidence=0.85,
        provider="text_match",
        shape="text_logo",
    )


def extract_logo_from_image(
    image_bytes: bytes,
    *,
    storage_uri: Optional[str] = None,
    use_cloud_vision: bool = True,
    minimum_confidence: float = 0.48,
    text_boxes: Optional[list[dict]] = None,
    company_name: Optional[str] = None,
) -> dict[str, Any]:
    """Extract the best logo candidate and return API-ready structured data.

    The returned object directly matches the requested `logo` and
    `logo_base64` fields. `storage_uri` remains null unless the caller has
    already uploaded the crop and supplies its URI.
    """
    result = _empty_result()
    image = _decode_image(image_bytes)
    if image is None:
        logger.warning("Logo extraction received an unreadable image")
        return result

    cloud_candidate = _cloud_vision_candidate(
        image_bytes, image.shape) if use_cloud_vision else None

    # For contour_candidate, we just need the vertices
    vertices_only = [box["vertices"] for box in text_boxes] if text_boxes else None
    contour_candidate = _contour_candidate(image, text_boxes=vertices_only)
    text_candidate = _text_logo_candidate(text_boxes or [], company_name)

    candidates = [candidate for candidate in (
        cloud_candidate, contour_candidate, text_candidate) if candidate]
    if not candidates:
        return result

    # Prefer a confidently recognized Cloud Vision logo. Otherwise use the
    # strongest candidate across both detectors.
    if cloud_candidate and cloud_candidate.confidence >= 0.60:
        selected = cloud_candidate
    else:
        selected = max(candidates, key=lambda item: item.confidence)

    if selected.confidence < minimum_confidence:
        logger.info("Best logo candidate was below threshold: %.3f",
                    selected.confidence)
        return result

    logo_base64 = _encode_crop(image, selected)
    if not logo_base64:
        return result

    result["logo"] = {
        "storage_uri": storage_uri,
        "bounding_box": _candidate_box(selected, image),
        "confidence": round(selected.confidence, 4),
        "user_approved": False,
    }
    result["logo_base64"] = logo_base64
    logger.info(
        "Logo extracted using %s with confidence %.3f and shape %s",
        selected.provider,
        selected.confidence,
        selected.shape,
    )
    return result


def extract_logo_base64(
    image_bytes: bytes, 
    text_boxes: Optional[list[dict]] = None, 
    company_name: Optional[str] = None
) -> Optional[str]:
    """Compatibility helper for callers that only need the Base64 crop."""
    return extract_logo_from_image(
        image_bytes, 
        text_boxes=text_boxes, 
        company_name=company_name
    ).get("logo_base64")
