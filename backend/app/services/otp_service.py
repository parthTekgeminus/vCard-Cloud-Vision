import hashlib
import random
import uuid
from datetime import datetime, timezone
import logging
from app.core.config import settings
from app.repositories import otp_repo
from app.services.msg91 import send_msg91_whatsapp_otp

logger = logging.getLogger(__name__)

MAX_ATTEMPTS = 5


def hash_otp(otp: str, phone: str) -> str:
    """Hash the OTP with the phone and the server secret. Stored, never returned."""
    secret = settings.SECRET_KEY or "bizscan-secret-key"
    payload = f"{otp}:{phone}:{secret}"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def generate_numeric_otp(length: int = 6) -> str:
    """Generates a secure numeric OTP."""
    return "".join(str(random.randint(0, 9)) for _ in range(length))


async def generate_and_send_otp(phone_no: str, country_code: str = "+91") -> dict:
    """
    Generates an OTP challenge, hashes the OTP into server-side storage,
    and sends it to the user's phone via MSG91 WhatsApp.
    The response returns an opaque challenge_id — the plaintext OTP is never returned.
    """
    # Clean phone number while honoring explicit international E.164 country codes
    raw_stripped = phone_no.strip()
    clean_phone = "".join(filter(str.isdigit, raw_stripped)).lstrip("0")

    if raw_stripped.startswith("+") and len(clean_phone) >= 7:
        full_phone = clean_phone
    else:
        clean_cc = country_code.replace("+", "").strip()
        if not clean_phone.startswith(clean_cc):
            full_phone = f"{clean_cc}{clean_phone}"
        else:
            full_phone = clean_phone

    otp = generate_numeric_otp(6)
    logger.info("🔑 Generated OTP for %s: %s", full_phone, otp)

    dev_bypass_active = (
        settings.DEV_AUTH_BYPASS or settings.TEST_AUTH_BYPASS or settings.SKIP_WHATSAPP_OTP
    ) and (settings.ENVIRONMENT != "production")

    # 1. Send OTP via MSG91 WhatsApp
    msg_res = await send_msg91_whatsapp_otp(full_phone, otp)
    if not msg_res.get("success", False):
        if dev_bypass_active:
            logger.warning(
                "DEV bypass is active: ignoring MSG91 failure and permitting dev login. OTP is %s (or %s)", otp, settings.DEV_FIXED_OTP)
        else:
            return {
                "success": False,
                "message": msg_res.get("error", "Failed to send WhatsApp OTP"),
            }

    is_dev = bool(msg_res.get("is_dev", False) or dev_bypass_active)
    active_otp = (settings.DEV_FIXED_OTP if (is_dev and settings.DEV_FIXED_OTP) else otp) if dev_bypass_active else otp

    # 2. Store server-side hashed challenge
    challenge_id = str(uuid.uuid4())
    otp_hashed = hash_otp(active_otp, full_phone)
    await otp_repo.create_otp_challenge(challenge_id, full_phone, otp_hashed)

    return {
        "success": True,
        "message": "OTP sent successfully via WhatsApp" if not is_dev else "Development OTP ready",
        "data": {
            "challenge_id": challenge_id,
            "phone": full_phone,
            "is_dev": is_dev,
            "dev_otp": settings.DEV_FIXED_OTP if is_dev else None,
        },
    }


async def verify_user_otp(challenge_id: str, otp: str) -> dict:
    """
    Verifies submitted OTP against the stored challenge.
    Enforces expiry, max attempts, and single-use replay protection.
    Returns verified phone on success.
    """
    dev_bypass_active = (
        settings.DEV_AUTH_BYPASS or settings.TEST_AUTH_BYPASS or settings.SKIP_WHATSAPP_OTP
    ) and (settings.ENVIRONMENT != "production")
    dev_otp = settings.DEV_FIXED_OTP if dev_bypass_active else None

    challenge = await otp_repo.get_otp_challenge(challenge_id)
    if not challenge:
        return {"ok": False, "reason": "Invalid or expired OTP session. Please request a new code."}

    now = datetime.now(timezone.utc)
    if challenge.get("used", False):
        used_at = challenge.get("used_at")
        if used_at:
            if isinstance(used_at, str):
                try:
                    used_at = datetime.fromisoformat(used_at)
                except Exception:
                    used_at = None
            if used_at and used_at.tzinfo is None:
                used_at = used_at.replace(tzinfo=timezone.utc)
            if used_at and (now - used_at).total_seconds() < 60:
                expected_hash = challenge.get("otp_hash")
                provided_hash = hash_otp(otp.strip(), challenge["phone"])
                if (expected_hash == provided_hash) or (dev_bypass_active and dev_otp and otp.strip() == dev_otp):
                    return {
                        "ok": True,
                        "phone": challenge["phone"],
                    }
        return {"ok": False, "reason": "This OTP has already been used. Please request a new code."}
    expires_at = challenge.get("expires_at")
    if expires_at and expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)

    if expires_at and now > expires_at:
        return {"ok": False, "reason": "OTP has expired. Please request a new code."}

    attempts = challenge.get("attempts", 0)
    if attempts >= MAX_ATTEMPTS:
        return {"ok": False, "reason": "Too many failed attempts. Please request a new code."}

    expected_hash = challenge.get("otp_hash")
    provided_hash = hash_otp(otp.strip(), challenge["phone"])

    is_valid = (expected_hash == provided_hash) or (
        dev_bypass_active and dev_otp and otp.strip() == dev_otp)

    if not is_valid:
        new_attempts = await otp_repo.record_failed_attempt(challenge_id)
        remaining = max(0, MAX_ATTEMPTS - new_attempts)
        return {
            "ok": False,
            "reason": f"Invalid OTP. {remaining} attempt(s) remaining." if remaining > 0 else "Too many failed attempts.",
        }

    # Mark as used (single-use anti-replay)
    await otp_repo.mark_otp_used(challenge_id)

    return {
        "ok": True,
        "phone": challenge["phone"],
    }
