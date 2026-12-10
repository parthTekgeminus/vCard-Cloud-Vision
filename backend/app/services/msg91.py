import os
import logging
from typing import Optional
import httpx
from app.core.config import settings

logger = logging.getLogger(__name__)

_msg91_client: Optional[httpx.AsyncClient] = None


def get_msg91_client() -> httpx.AsyncClient:
    """Returns a shared, connection-pooled AsyncClient to prevent TCP/TLS handshake churn."""
    global _msg91_client
    if _msg91_client is None or _msg91_client.is_closed:
        _msg91_client = httpx.AsyncClient(
            timeout=httpx.Timeout(10.0, connect=5.0),
            limits=httpx.Limits(max_keepalive_connections=20, max_connections=50),
        )
    return _msg91_client


async def close_msg91_client() -> None:
    """Closes the shared MSG91 HTTP client on shutdown."""
    global _msg91_client
    if _msg91_client and not _msg91_client.is_closed:
        await _msg91_client.aclose()
        _msg91_client = None


async def send_msg91_whatsapp_otp(mobile: str, otp: str) -> dict:
    """
    Sends OTP strictly via MSG91 WhatsApp Template API (No SMS fallback).
    Matches CommunityGenAI msg91.service.ts implementation.
    """
    # Sanitize phone number (digits only, e.g. 919226051984)
    clean_mobile = "".join(filter(str.isdigit, mobile))

    # Dev / Test mode fallback: ONLY bypass real delivery if explicit dev bypass flag is active AND not in production
    should_skip = (
        settings.DEV_AUTH_BYPASS
        or settings.TEST_AUTH_BYPASS
        or settings.SKIP_WHATSAPP_OTP
    ) and (settings.ENVIRONMENT != "production")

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

    # In production / real delivery mode: MSG91_AUTHKEY is strictly required
    auth_key = settings.MSG91_AUTHKEY
    if not auth_key:
        logger.error("MSG91_AUTHKEY is not configured and bypass is disabled — cannot send WhatsApp OTP (MSG91-204)")
        return {
            "success": False,
            "error": "OTP delivery service is not configured (missing MSG91_AUTHKEY)",
        }

    endpoint = settings.MSG91_BULK_ENDPOINT
    integrated_number = settings.MSG91_INTEGRATED_NUMBER
    namespace = settings.MSG91_OTP_NAMESPACE
    template_name = settings.MSG91_TEMPLATE_NAME or "otp"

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
        client = get_msg91_client()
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
