import logging
from datetime import datetime, timezone
from typing import Optional, Dict, Any

logger = logging.getLogger(__name__)

GEMINI_FAILURE_THRESHOLD = 3

_gemini_healthy: bool = True
_consecutive_failures: int = 0
_last_error: Optional[str] = None
_last_success_at: Optional[str] = None
_last_failure_at: Optional[str] = None
_startup_validated: bool = False


def record_gemini_success() -> None:
    """Records a successful Gemini API call, clearing consecutive failure counts."""
    global _gemini_healthy, _consecutive_failures, _last_success_at
    _gemini_healthy = True
    _consecutive_failures = 0
    _last_success_at = datetime.now(timezone.utc).isoformat()


def record_gemini_failure(error_msg: str) -> None:
    """Records a failed Gemini API call. Escalates to critical alert on consecutive failures."""
    global _gemini_healthy, _consecutive_failures, _last_error, _last_failure_at
    _consecutive_failures += 1
    _last_error = str(error_msg)
    _last_failure_at = datetime.now(timezone.utc).isoformat()

    if _consecutive_failures >= GEMINI_FAILURE_THRESHOLD:
        _gemini_healthy = False
        logger.critical(
            "Gemini API has failed %d consecutive times (threshold: %d). "
            "Visual card validation and logo extraction are DEGRADED. Last error: %s",
            _consecutive_failures,
            GEMINI_FAILURE_THRESHOLD,
            _last_error,
        )
    else:
        logger.warning(
            "Gemini API call failed (%d/%d): %s",
            _consecutive_failures,
            GEMINI_FAILURE_THRESHOLD,
            _last_error,
        )


def set_gemini_startup_status(healthy: bool, error_msg: Optional[str] = None) -> None:
    """Records initial Gemini health during application startup."""
    global _gemini_healthy, _startup_validated, _last_error, _last_failure_at
    _startup_validated = True
    _gemini_healthy = healthy
    if not healthy:
        _last_error = error_msg or "Startup validation failed"
        _last_failure_at = datetime.now(timezone.utc).isoformat()


def is_gemini_healthy() -> bool:
    """Returns True if Gemini is considered operational."""
    return _gemini_healthy


def is_gemini_degraded() -> bool:
    """Returns True if Gemini is degraded or experiencing failures."""
    return (not _gemini_healthy) or (_consecutive_failures > 0)


def get_gemini_health_details() -> Dict[str, Any]:
    """Returns health and diagnostic dictionary for monitoring endpoints."""
    return {
        "healthy": _gemini_healthy,
        "degraded": is_gemini_degraded(),
        "consecutive_failures": _consecutive_failures,
        "failure_threshold": GEMINI_FAILURE_THRESHOLD,
        "startup_validated": _startup_validated,
        "last_error": _last_error,
        "last_success_at": _last_success_at,
        "last_failure_at": _last_failure_at,
    }
