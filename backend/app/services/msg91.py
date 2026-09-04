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

    # Dev / Load-test mode fallback: skip real WhatsApp API delivery if bypass is enabled or auth key is unset
    should_skip = (
        not auth_key
        or settings.DEV_AUTH_BYPASS
        or settings.SKIP_WHATSAPP_OTP
        or os.environ.get("TEST_AUTH_BYPASS", "false").lower() in ("true", "1", "yes")
    )
    if should_skip:
        fixed_otp = settings.DEV_FIXED_OTP or otp
        logger.info(
            "[DEV / TEST MODE] WhatsApp OTP delivery bypassed for %s. Code: %s (MSG91 API call skipped)",
            clean_mobile,
            fixed_otp,
        )
        return {
            "success": True,
            "message": "OTP generated (Dev/Test Mode)",
            "otp": fixed_otp,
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
