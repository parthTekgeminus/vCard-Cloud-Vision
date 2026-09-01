import logging
import httpx
from app.core.config import settings

logger = logging.getLogger(__name__)


async def send_msg91_whatsapp_otp(mobile: str, otp: str) -> dict:
    """
    Sends OTP strictly via MSG91 WhatsApp Template API (No SMS fallback).
    Matches CommunityGenAI msg91.service.ts implementation.
    """
    auth_key = settings.MSG91_AUTHKEY
    endpoint = settings.MSG91_BULK_ENDPOINT
    integrated_number = settings.MSG91_INTEGRATED_NUMBER
    namespace = settings.MSG91_OTP_NAMESPACE
    template_name = settings.MSG91_TEMPLATE_NAME or "otp"

    # Sanitize phone number (digits only, e.g. 919226051984)
    clean_mobile = "".join(filter(str.isdigit, mobile))

    # Dev mode fallback if MSG91 auth key is unset
    if not auth_key:
        logger.info(
            "[DEV / MSG91 MOCK] WhatsApp OTP for %s: %s (MSG91_AUTHKEY not set in .env)",
            clean_mobile,
            otp,
        )
        return {
            "success": True,
            "message": "OTP generated (Dev Mode)",
            "otp": otp,
            "is_dev": True,
        }

    # ── MSG91 WhatsApp Outbound Template Delivery ──
    payload = {
        "integrated_number": integrated_number,
        "content_type": "template",
        "payload": {
            "messaging_product": "whatsapp",
            "type": "template",
            "template": {
                "name": template_name,
                "language": {"code": "en", "policy": "deterministic"},
                "namespace": namespace,
                "to_and_components": [
                    {
                        "to": [clean_mobile],
                        "components": {
                            "body_1": {"type": "text", "value": otp},
                            "button_1": {"subtype": "url", "type": "text", "value": otp},
                        },
                    }
                ],
            },
        },
    }

    headers = {
        "authkey": auth_key,
        "Content-Type": "application/json",
    }

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            response = await client.post(endpoint, json=payload, headers=headers)
            if response.status_code in (200, 201, 202):
                res_json = response.json()
                logger.info("MSG91 WhatsApp OTP delivered successfully to %s: %s", clean_mobile, res_json)
                return {
                    "success": True,
                    "message": "OTP sent successfully via WhatsApp",
                    "response": res_json,
                }
            else:
                logger.error(
                    "MSG91 WhatsApp API failed (%s): %s",
                    response.status_code,
                    response.text,
                )
                return {
                    "success": False,
                    "error": f"MSG91 WhatsApp Error ({response.status_code}): {response.text}",
                }
    except Exception as exc:
        logger.error("Failed to connect to MSG91 WhatsApp API: %s", exc)
        return {
            "success": False,
            "error": str(exc),
        }
