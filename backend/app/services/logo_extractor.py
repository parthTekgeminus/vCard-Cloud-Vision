"""Gemini-based business-card logo extraction."""

import base64
import json
import logging
import os
from typing import Any, Optional
from io import BytesIO

import PIL.Image
from google import genai

logger = logging.getLogger(__name__)

# Fallback or initialization of Gemini Client
_genai_client = None

def get_genai_client() -> genai.Client:
    global _genai_client
    if _genai_client is None:
        api_key = os.getenv("GEMINI_API_KEY")
        if not api_key:
            logger.error("GEMINI_API_KEY not found in environment")
            raise ValueError("GEMINI_API_KEY not found")
        _genai_client = genai.Client(api_key=api_key)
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
    except Exception as e:
        logger.error(f"Error decoding image for logo extraction: {e}")
        return None

def extract_logo_from_image(
    image_bytes: bytes,
    *,
    storage_uri: Optional[str] = None,
    use_cloud_vision: bool = True,
    minimum_confidence: float = 0.48,
    text_boxes: Optional[list[dict]] = None,
    company_name: Optional[str] = None,
) -> dict[str, Any]:
    """Extract the best logo candidate using Gemini and return API-ready structured data."""
    result = _empty_result()
    img = _decode_image(image_bytes)
    if img is None:
        logger.warning("Logo extraction received an unreadable image")
        return result

    try:
        client = get_genai_client()
    except Exception as e:
        logger.error(f"Failed to initialize Gemini client: {e}")
        return result
        
    prompt = """
    Analyze this business card image and find the logo. 
    Return the bounding box coordinates of the logo in the following JSON format:
    {"ymin": <value>, "xmin": <value>, "ymax": <value>, "xmax": <value>}
    
    The values should be normalized coordinates between 0 and 1000. 
    Only return the JSON object, nothing else. If there is absolutely no logo, return {}.
    """

    try:
        response = client.models.generate_content(
            model='gemini-3.5-flash-lite',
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
            
        coords = json.loads(response_text.strip())
        
        if not coords or "ymin" not in coords:
            logger.info("Gemini could not find a logo on this card.")
            return result
            
        # Parse normalized coordinates (0-1000)
        ymin = coords.get("ymin", 0) / 1000.0
        xmin = coords.get("xmin", 0) / 1000.0
        ymax = coords.get("ymax", 0) / 1000.0
        xmax = coords.get("xmax", 0) / 1000.0
        
        # Convert to absolute pixels
        width, height = img.size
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
            logger.warning("Invalid bounding box returned by Gemini.")
            return result

        # Crop the image and save to base64
        crop = img.crop((abs_xmin, abs_ymin, abs_xmax, abs_ymax))
        
        buffered = BytesIO()
        crop.save(buffered, format="PNG", optimize=True)
        logo_base64 = base64.b64encode(buffered.getvalue()).decode("ascii")

        result["logo"] = {
            "storage_uri": storage_uri,
            "bounding_box": {
                "x": abs_xmin,
                "y": abs_ymin,
                "width": abs_xmax - abs_xmin,
                "height": abs_ymax - abs_ymin,
                "image_width": width,
                "image_height": height,
                "normalized": {
                    "x": round(abs_xmin / width, 6),
                    "y": round(abs_ymin / height, 6),
                    "width": round((abs_xmax - abs_xmin) / width, 6),
                    "height": round((abs_ymax - abs_ymin) / height, 6),
                },
                "shape": "gemini_extracted",
                "detector": "gemini-3.5-flash-lite",
            },
            "confidence": 0.95, 
            "user_approved": False,
        }
        result["logo_base64"] = logo_base64
        logger.info("Logo successfully extracted using Gemini.")
        
        return result

    except json.JSONDecodeError:
        logger.error(f"Failed to parse JSON response from Gemini")
        return result
    except Exception as e:
        logger.error(f"Error during Gemini logo extraction: {e}")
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