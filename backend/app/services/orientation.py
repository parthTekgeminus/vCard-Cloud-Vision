"""
Automated Image Orientation Detection and Upright Normalization.
Detects reading orientation (0°, 90°, 180°, 270°) from text bounding boxes or Vision annotations,
and rotates card images and logos so they are always 0° upright.
"""

import io
import math
import logging
from collections import Counter
from typing import Optional, List, Tuple
import PIL.Image

logger = logging.getLogger(__name__)


def detect_text_orientation_from_vertices(fields_bboxes: List[dict]) -> int:
    """
    Computes the dominant orientation angle of text boxes from Cloud Vision annotations.
    Returns:
      0   -> Upright (horizontal left-to-right)
      90  -> Text is rotated 90° clockwise (running top-to-bottom)
      180 -> Text is upside down (running right-to-left)
      270 -> Text is rotated 270° clockwise (running bottom-to-top)
    """
    if not fields_bboxes:
        return 0

    angles = []
    for item in fields_bboxes:
        if item.get("type") != "text":
            continue
        vertices = item.get("vertices", [])
        if len(vertices) >= 2:
            v0, v1 = vertices[0], vertices[1]
            # Handle both tuple/list (x, y) and dict {"x": ..., "y": ...}
            x0 = v0[0] if isinstance(v0, (list, tuple)) else getattr(
                v0, "x", v0.get("x", 0))
            y0 = v0[1] if isinstance(v0, (list, tuple)) else getattr(
                v0, "y", v0.get("y", 0))
            x1 = v1[0] if isinstance(v1, (list, tuple)) else getattr(
                v1, "x", v1.get("x", 0))
            y1 = v1[1] if isinstance(v1, (list, tuple)) else getattr(
                v1, "y", v1.get("y", 0))

            dx = x1 - x0
            dy = y1 - y0
            if dx == 0 and dy == 0:
                continue

            deg = math.degrees(math.atan2(dy, dx)) % 360
            if 45 <= deg < 135:
                angles.append(90)
            elif 135 <= deg < 225:
                angles.append(180)
            elif 225 <= deg < 315:
                angles.append(270)
            else:
                angles.append(0)

    if not angles:
        return 0

    # Pick the dominant orientation
    counter = Counter(angles)
    dominant_angle, _ = counter.most_common(1)[0]
    return dominant_angle


def rotate_image_to_upright(image_bytes: bytes, orientation_angle: int) -> Tuple[bytes, bool]:
    """
    Rotates the image bytes to make it 0° upright based on detected text reading orientation.
    Returns (upright_image_bytes, was_rotated).
    """
    if orientation_angle == 0 or not image_bytes:
        return image_bytes, False

    try:
        with PIL.Image.open(io.BytesIO(image_bytes)) as img:
            # Map text angle to PIL rotation needed
            if orientation_angle == 90:
                # Text running top-to-bottom -> rotate 90° counter-clockwise (ROTATE_90)
                rotated = img.transpose(PIL.Image.Transpose.ROTATE_90)
            elif orientation_angle == 180:
                # Upside down -> rotate 180° (ROTATE_180)
                rotated = img.transpose(PIL.Image.Transpose.ROTATE_180)
            elif orientation_angle == 270:
                # Text running bottom-to-top -> rotate 270° counter-clockwise / 90° clockwise (ROTATE_270)
                rotated = img.transpose(PIL.Image.Transpose.ROTATE_270)
            else:
                return image_bytes, False

            out = io.BytesIO()
            format_to_use = "PNG" if img.format == "PNG" else "JPEG"
            if format_to_use == "JPEG":
                rotated.convert("RGB").save(out, format="JPEG", quality=95)
            else:
                rotated.save(out, format=format_to_use)

            logger.info(
                "🔄 Auto-rotated image by orientation %d° to make it 0° upright", orientation_angle)
            return out.getvalue(), True
    except Exception as exc:
        logger.warning("Failed to auto-rotate image to upright: %s", exc)
        return image_bytes, False


def rotate_image_degrees_clockwise(image_bytes: bytes, degrees: int) -> bytes:
    """
    Rotates an image clockwise by 90, 180, or 270 degrees.
    """
    norm_deg = degrees % 360
    if norm_deg == 0 or not image_bytes:
        return image_bytes

    try:
        with PIL.Image.open(io.BytesIO(image_bytes)) as img:
            if norm_deg == 90:
                rotated = img.transpose(PIL.Image.Transpose.ROTATE_270)
            elif norm_deg == 180:
                rotated = img.transpose(PIL.Image.Transpose.ROTATE_180)
            elif norm_deg == 270:
                rotated = img.transpose(PIL.Image.Transpose.ROTATE_90)
            else:
                rotated = img.rotate(-norm_deg, expand=True)

            out = io.BytesIO()
            format_to_use = "PNG" if img.format == "PNG" else "JPEG"
            if format_to_use == "JPEG":
                rotated.convert("RGB").save(out, format="JPEG", quality=95)
            else:
                rotated.save(out, format=format_to_use)
            return out.getvalue()
    except Exception as exc:
        logger.error("Failed to rotate image clockwise: %s", exc)
        return image_bytes


def rotate_bboxes_to_upright(fields_bboxes: List[dict], angle: int, width: int, height: int) -> List[dict]:
    """Map vertices from the original image into the upright image.
    Mirrors rotate_image_to_upright: 90 -> ROTATE_90 (CCW), 270 -> ROTATE_270 (CW).
    width/height are the ORIGINAL image dimensions."""
    def tx(x, y):
        if angle == 90:
            return (y, width - x)
        if angle == 180:
            return (width - x, height - y)
        if angle == 270:
            return (height - y, x)
        return (x, y)

    out = []
    for item in fields_bboxes:
        item = dict(item)
        item["vertices"] = [tx(x, y) for x, y in item.get("vertices", [])]
        out.append(item)
    return out
