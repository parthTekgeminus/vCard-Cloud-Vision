"""
Short-lived HS256 JWT assertion exchange for CommunityGenAI -> BizScan.

Validates single-use assertions minted by CommunityGenAI (`scope == "card_scan"`,
lifetime <= 60s, unique `jti`), provisions or links the BizScan user by phone
(and sub), and mints a 15-minute BizScan bearer token (`expires_in == 900`).
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

import jwt

from app.core.config import settings
from app.core.security import create_access_token
from app.repositories import bridge_repo, user_repo

logger = logging.getLogger(__name__)

SESSION_SECONDS = 15 * 60  # Exact integer 900 required by bizscan-session.service.ts
MAX_ASSERTION_TTL_SECONDS = 60
CLOCK_SKEW_LEEWAY_SECONDS = 5
REQUIRED_SCOPE = "card_scan"


class CommunityBridgeConfigError(RuntimeError):
    """Raised when COMMUNITY_BRIDGE_* settings are incomplete."""


class CommunityBridgeAuthError(ValueError):
    """Raised when the assertion JWT fails signature, claim, or replay checks."""


class CommunityBridgeInactiveUserError(PermissionError):
    """Raised when the resolved BizScan user account is inactive."""


def _clean_optional_str(value: Any) -> Optional[str]:
    if not isinstance(value, str):
        return None
    stripped = value.strip()
    return stripped or None


def _numeric_timestamp(value: Any, claim_name: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise CommunityBridgeAuthError(f"Invalid {claim_name} claim.")
    return float(value)


def _validate_and_decode_assertion(assertion: str) -> tuple[dict[str, Any], datetime]:
    secret = (settings.COMMUNITY_BRIDGE_SECRET or "").strip()
    issuer = (settings.COMMUNITY_BRIDGE_ISSUER or "").strip()
    audience = (settings.COMMUNITY_BRIDGE_AUDIENCE or "").strip()
    if not secret or not issuer or not audience:
        raise CommunityBridgeConfigError("Community bridge authentication is not configured.")

    token = (assertion or "").strip() if isinstance(assertion, str) else ""
    if not token:
        raise CommunityBridgeAuthError("Missing bridge assertion.")

    try:
        payload = jwt.decode(
            token,
            secret,
            algorithms=["HS256"],
            issuer=issuer,
            audience=audience,
            leeway=CLOCK_SKEW_LEEWAY_SECONDS,
            options={"require": ["exp", "iss", "aud", "jti", "sub"]},
        )
    except jwt.PyJWTError as exc:
        raise CommunityBridgeAuthError("Invalid or expired bridge assertion.") from exc

    if payload.get("scope") != REQUIRED_SCOPE:
        raise CommunityBridgeAuthError("Invalid bridge assertion scope.")

    jti = _clean_optional_str(payload.get("jti"))
    sub = _clean_optional_str(payload.get("sub"))
    if not jti or not sub:
        raise CommunityBridgeAuthError("Bridge assertion requires non-empty jti and sub claims.")

    now_ts = datetime.now(timezone.utc).timestamp()
    exp_ts = _numeric_timestamp(payload.get("exp"), "exp")

    if exp_ts - now_ts > MAX_ASSERTION_TTL_SECONDS + CLOCK_SKEW_LEEWAY_SECONDS:
        raise CommunityBridgeAuthError("Bridge assertion lifetime exceeds 60 seconds.")

    if "iat" in payload and payload["iat"] is not None:
        iat_ts = _numeric_timestamp(payload["iat"], "iat")
        if iat_ts > now_ts + CLOCK_SKEW_LEEWAY_SECONDS:
            raise CommunityBridgeAuthError("Bridge assertion iat is in the future.")
        ttl = exp_ts - iat_ts
        if ttl <= 0 or ttl > MAX_ASSERTION_TTL_SECONDS:
            raise CommunityBridgeAuthError("Bridge assertion lifetime exceeds 60 seconds.")

    raw_phone = payload.get("phone")
    if raw_phone is not None:
        if not isinstance(raw_phone, str):
            raise CommunityBridgeAuthError("Invalid phone claim.")
        digits = "".join(filter(str.isdigit, raw_phone))
        if len(digits) < 7 or len(digits) > 15:
            raise CommunityBridgeAuthError("Invalid phone claim.")

    exp_dt = datetime.fromtimestamp(exp_ts, tz=timezone.utc)
    return payload, exp_dt


async def exchange_community_assertion(assertion: str) -> dict[str, Any]:
    """
    Validate a single-use CommunityGenAI HS256 assertion and return a short-lived
    BizScan access token payload.
    """
    payload, exp_dt = _validate_and_decode_assertion(assertion)
    jti = payload["jti"].strip()
    sub = payload["sub"].strip()

    raw_phone = _clean_optional_str(payload.get("phone"))
    full_name = _clean_optional_str(payload.get("name")) or _clean_optional_str(payload.get("full_name"))

    # Consume jti atomically before provisioning or minting a session token.
    is_fresh = await bridge_repo.consume_jti(jti, exp_dt, sub=sub)
    if not is_fresh:
        raise CommunityBridgeAuthError("Bridge assertion has already been used.")

    user, _ = await user_repo.find_or_create_community_user(
        sub=sub,
        phone=raw_phone,
        full_name=full_name,
    )
    if not user.get("is_active", True):
        raise CommunityBridgeInactiveUserError("Inactive user account.")

    access_token = create_access_token(
        subject=user["id"],
        expires_delta=timedelta(seconds=SESSION_SECONDS),
    )
    return {
        "access_token": access_token,
        "token_type": "bearer",
        "expires_in": SESSION_SECONDS,
    }
