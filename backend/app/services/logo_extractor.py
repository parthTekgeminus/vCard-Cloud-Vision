import asyncio
import base64
import json
import logging
import os
import re
from typing import Any, Optional
from io import BytesIO

import PIL.Image
from google import genai
from google.genai import types
from pydantic import BaseModel, Field
from app.core.config import settings
from app.services.ai_usage import PROVIDER_GEMINI, read_token_usage, track_ai_call
from app.services.storage_service import upload_logo
from app.services.gemini_status import (
    record_gemini_success,
    record_gemini_failure,
    set_gemini_startup_status,
    get_gemini_health_details,
)

logger = logging.getLogger(__name__)

# Fallback or initialization of Gemini Client
_genai_client = None


def get_genai_client() -> genai.Client:
    global _genai_client
    if _genai_client is None:
        _genai_client = genai.Client(
            api_key=settings.GEMINI_API_KEY,
            http_options=types.HttpOptions(
                timeout=int(settings.GEMINI_TIMEOUT_SECONDS * 1000),
                retry_options=types.HttpRetryOptions(attempts=1),
            ),
        )
    return _genai_client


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


def _decode_image(image_bytes: bytes) -> Optional[PIL.Image.Image]:
    if not image_bytes:
        return None
    try:
        return PIL.Image.open(BytesIO(image_bytes))
    except Exception:
        return None


def _prepare_discovery_image(img: PIL.Image.Image) -> PIL.Image.Image:
    """Downscales image copy to max 1024px for fast API transmission and low latency."""
    width, height = img.size
    if max(width, height) > 1024:
        img_copy = img.copy()
        img_copy.thumbnail((1024, 1024), PIL.Image.Resampling.LANCZOS)
        return img_copy
    return img


class _LogoBox(BaseModel):
    ymin: int
    xmin: int
    ymax: int
    xmax: int


class _LogoDetection(BaseModel):
    logo_bbox: Optional[_LogoBox] = Field(
        default=None,
        description="0-1000 normalized bounding box (ymin, xmin, ymax, xmax) around the graphic logo mark, or null if plain typography only.",
    )


_LOGO_PROMPT = (
    "Locate the company's graphic logo mark or emblem on this business card in 0-1000 normalized coordinates. "
    "Set logo_bbox to null if the business name is plain typography without a distinct logo mark."
)


def _get_logo_config() -> types.GenerateContentConfig:
    """Disables AFC and enforces a typed bounding-box schema."""
    return types.GenerateContentConfig(
        temperature=0,
        system_instruction=_LOGO_PROMPT,
        response_mime_type="application/json",
        response_schema=_LogoDetection,
        automatic_function_calling=types.AutomaticFunctionCallingConfig(
            disable=True),
    )


def _crop_logo_from_coords(
    response_text: str,
    original_img: PIL.Image.Image,
) -> tuple[dict[str, Any], Optional[bytes], Optional[dict[str, float]]]:
    """Parses coordinates and crops high-res logo from the original image."""
    result = _empty_result()
    json_match = re.search(r'\{[^{}]*ymin[^{}]*\}', response_text)
    if json_match:
        response_text = json_match.group(0)

    try:
        coords = json.loads(response_text.strip())
    except Exception as e:
        logger.warning(
            "Failed to parse logo coordinates JSON: %s (raw text: %s)", e, response_text[:100])
        return result, None, None

    if not coords or "ymin" not in coords:
        return result, None, None

    # Parse normalized coordinates (0-1000)
    ymin = coords.get("ymin", 0) / 1000.0
    xmin = coords.get("xmin", 0) / 1000.0
    ymax = coords.get("ymax", 0) / 1000.0
    xmax = coords.get("xmax", 0) / 1000.0

    # Convert to absolute pixels against original high-resolution image
    width, height = original_img.size
    abs_ymin = int(ymin * height)
    abs_xmin = int(xmin * width)
    abs_ymax = int(ymax * height)
    abs_xmax = int(xmax * width)

    # Add a small padding
    padding = max(5, int(min(width, height) * 0.01))
    abs_xmin = max(0, abs_xmin - padding)
    abs_ymin = max(0, abs_ymin - padding)
    abs_xmax = min(width, abs_xmax + padding)
    abs_ymax = min(height, abs_ymax + padding)

    # Ensure valid crop area
    if abs_xmax <= abs_xmin or abs_ymax <= abs_ymin:
        return result, None, None

    # Crop the original full-res image
    crop = original_img.crop((abs_xmin, abs_ymin, abs_xmax, abs_ymax))
    buffered = BytesIO()
    crop.save(buffered, format="PNG", optimize=True)
    crop_bytes = buffered.getvalue()

    bbox = {
        "ymin": ymin,
        "xmin": xmin,
        "ymax": ymax,
        "xmax": xmax,
    }
    return result, crop_bytes, bbox


async def store_logo_from_bbox(image_bytes: bytes, bbox: dict, *, storage_uri: str) -> dict[str, Any]:
    """Crop + store a logo from a ready-made 0-1000 bbox (no Gemini call)."""
    result = _empty_result()
    img = _decode_image(image_bytes)
    if img is None or not bbox:
        return result
    result, crop_bytes, box = _crop_logo_from_coords(json.dumps(bbox), img)
    if not crop_bytes or not box:
        return result

    upload = None
    try:
        upload = await asyncio.to_thread(upload_logo, crop_bytes, contact_id=storage_uri)
    except RuntimeError as e:
        logger.error("Logo upload failed: %s", e)

    result["logo"] = {
        "storage_uri": upload["logo_storage_key"] if upload else None,
        "logo_url": upload["logo_url"] if upload else None,
        "bounding_box": box,
        "confidence": 0.95,
        "user_approved": False,
    }
    result["logo_base64"] = None if upload else base64.b64encode(
        crop_bytes).decode("ascii")
    return result


async def extract_logo_from_image_async(
    image_bytes: bytes,
    *,
    storage_uri: Optional[str] = None,
    use_cloud_vision: bool = True,
    minimum_confidence: float = 0.48,
    text_boxes: Optional[list[dict]] = None,
    company_name: Optional[str] = None,
) -> dict[str, Any]:
    """Non-blocking async logo candidate extraction using Gemini client.aio without event loop freezing."""
    result = _empty_result()
    img = _decode_image(image_bytes)
    if img is None:
        return result

    try:
        client = get_genai_client()
    except Exception as e:
        logger.error(f"Failed to initialize Gemini client: {e}")
        record_gemini_failure(f"Failed to initialize Gemini client: {e}")
        result["logo_extraction_error"] = True
        return result

    discovery_img = _prepare_discovery_image(img)
    config = _get_logo_config()

    try:
        with track_ai_call(
            PROVIDER_GEMINI, "logo_bbox", model=settings.GEMINI_LOGO_MODEL
        ) as call:
            response = await asyncio.wait_for(
                client.aio.models.generate_content(
                    model=settings.GEMINI_LOGO_MODEL,
                    contents=[discovery_img, "Find the logo bounding box."],
                    config=config,
                ),
                timeout=settings.GEMINI_TIMEOUT_SECONDS,
            )
            record_gemini_success()
            call.set_tokens(*read_token_usage(response))
            response_text = response.text.strip()
            result, crop_bytes, bbox = _crop_logo_from_coords(
                response_text, img)
            if not crop_bytes or not bbox:
                # Billed, and produced nothing usable. Recorded as its own status
                # so a key or model regression shows up as a rising rate here
                # instead of silently degrading every card.
                call.mark_invalid("no usable logo bounding box in response")
        if not crop_bytes or not bbox:
            return result

        upload_result = None
        if storage_uri:
            try:
                upload_result = await asyncio.to_thread(upload_logo, crop_bytes, contact_id=storage_uri)
            except RuntimeError as e:
                logger.error(f"Logo S3 upload failed: {e}")

        result["logo"] = {
            "storage_uri": upload_result["logo_storage_key"] if upload_result else None,
            "logo_url": upload_result["logo_url"] if upload_result else None,
            "bounding_box": bbox,
            "confidence": 0.95,
            "user_approved": False,
        }
        result["logo_base64"] = None if upload_result else base64.b64encode(
            crop_bytes).decode("ascii")
        return result

    except Exception as e:
        logger.error(f"Async logo extraction error: {e}")
        record_gemini_failure(f"Async logo extraction error: {e}")
        # new field, absent/False on the normal "no logo" path
        result["logo_extraction_error"] = True
        return result


def extract_logo_from_image(
    image_bytes: bytes,
    *,
    storage_uri: Optional[str] = None,
    use_cloud_vision: bool = True,
    minimum_confidence: float = 0.48,
    text_boxes: Optional[list[dict]] = None,
    company_name: Optional[str] = None,
) -> dict[str, Any]:
    """Synchronous logo extraction wrapper with AFC disabled and optimized discovery image."""
    result = _empty_result()
    img = _decode_image(image_bytes)
    if img is None:
        return result

    try:
        client = get_genai_client()
    except Exception as e:
        logger.error(f"Failed to initialize Gemini client: {e}")
        record_gemini_failure(f"Failed to initialize Gemini client: {e}")
        result["logo_extraction_error"] = True
        return result

    discovery_img = _prepare_discovery_image(img)
    config = _get_logo_config()

    try:
        with track_ai_call(
            PROVIDER_GEMINI, "logo_bbox", model=settings.GEMINI_LOGO_MODEL
        ) as call:
            response = client.models.generate_content(
                model=settings.GEMINI_LOGO_MODEL,
                contents=[discovery_img, "Find the logo bounding box."],
                config=config,
            )
            record_gemini_success()
            call.set_tokens(*read_token_usage(response))
            response_text = response.text.strip()
            result, crop_bytes, bbox = _crop_logo_from_coords(
                response_text, img)
            if not crop_bytes or not bbox:
                call.mark_invalid("no usable logo bounding box in response")
        if not crop_bytes or not bbox:
            return result

        upload_result = None
        if storage_uri:
            try:
                upload_result = upload_logo(crop_bytes, contact_id=storage_uri)
            except RuntimeError as e:
                logger.error(f"Logo S3 upload failed: {e}")

        result["logo"] = {
            "storage_uri": upload_result["logo_storage_key"] if upload_result else None,
            "logo_url": upload_result["logo_url"] if upload_result else None,
            "bounding_box": bbox,
            "confidence": 0.95,
            "user_approved": False,
        }
        result["logo_base64"] = None if upload_result else base64.b64encode(
            crop_bytes).decode("ascii")
        return result

    except Exception as e:
        logger.error(f"Logo extraction error: {e}")
        record_gemini_failure(f"Logo extraction error: {e}")
        result["logo_extraction_error"] = True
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


async def validate_gemini_key() -> bool:
    """Call once at app startup. Returns False (and logs CRITICAL) if the Gemini key is dead."""
    if not settings.GEMINI_API_KEY:
        msg = "GEMINI_API_KEY is not configured"
        logger.critical(
            f"{msg} at startup — logo extraction and card validation are degraded.")
        set_gemini_startup_status(False, msg)
        record_gemini_failure(msg)
        return False
    try:
        client = get_genai_client()
        # cheapest possible real call that requires valid auth
        await client.aio.models.generate_content(
            model=settings.GEMINI_LOGO_MODEL,
            contents=["ping"],
            config=types.GenerateContentConfig(max_output_tokens=1),
        )
        logger.info("Gemini API key validated successfully at startup")
        set_gemini_startup_status(True)
        record_gemini_success()
        return True
    except Exception as e:
        err_msg = f"Startup validation failed: {e}"
        logger.critical(
            f"GEMINI_API_KEY validation FAILED at startup — logo extraction is degraded: {e}")
        set_gemini_startup_status(False, err_msg)
        record_gemini_failure(err_msg)
        return False


def get_gemini_failure_count() -> int:
    details = get_gemini_health_details()
    return details["consecutive_failures"]
