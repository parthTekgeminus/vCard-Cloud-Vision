"""
Compensate host UTC clock skew for outbound Google Cloud Vision and AWS S3 calls.

On hosts where NTP is disabled or unavailable (for example, database hosts where
stepping the OS clock backward is disallowed), AWS SigV4 rejects requests with
RequestTimeTooSkewed and Google Cloud Vision rejects service-account JWTs with
ACCESS_TOKEN_EXPIRED / invalid_grant once host drift reaches ~15 minutes.

When CLOUD_CLOCK_SYNC_ENABLED is true and the measured UTC skew via HTTPS Date
headers meets SKEW_ACTIVATION_THRESHOLD_SECONDS (or when
CLOUD_CLOCK_OFFSET_SECONDS is configured explicitly), this module shifts the
UTC clock helpers used by google-auth and botocore in-process without modifying
the host system clock.
"""

from __future__ import annotations

import importlib
import logging
import threading
import time
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from typing import Callable, Iterable, Optional

import httpx

from app.core.config import settings

logger = logging.getLogger(__name__)

DEFAULT_PROBE_URLS: tuple[str, ...] = (
    "https://www.googleapis.com",
    "https://s3.amazonaws.com",
)
SKEW_ACTIVATION_THRESHOLD_SECONDS = 60.0
MAX_PROBE_RTT_SECONDS = 5.0
PROBE_TIMEOUT_SECONDS = 1.5
REFRESH_INTERVAL_SECONDS = 600.0
FAILURE_RETRY_COOLDOWN_SECONDS = 30.0
EPOCH_CHANGE_THRESHOLD_SECONDS = 30.0

_BOTOCORE_MODULES: tuple[str, ...] = (
    "botocore.compat",
    "botocore.auth",
    "botocore.endpoint",
    "botocore.signers",
    "botocore.utils",
    "botocore.crt.auth",
)

_lock = threading.Lock()
_clock_offset_seconds: float = 0.0
_clock_epoch: int = 0
_patches_installed: bool = False
_last_success_monotonic: Optional[float] = None
_last_attempt_monotonic: Optional[float] = None


def _adjusted_now_utc() -> datetime:
    return datetime.now(timezone.utc) + timedelta(seconds=_clock_offset_seconds)


def _adjusted_google_utcnow() -> datetime:
    """Drop-in replacement for google.auth._helpers.utcnow (naive UTC datetime)."""
    return _adjusted_now_utc().replace(tzinfo=None)


def _adjusted_botocore_get_current_datetime(remove_tzinfo: bool = True) -> datetime:
    """Drop-in replacement for botocore.compat.get_current_datetime."""
    dt = _adjusted_now_utc()
    if remove_tzinfo:
        return dt.replace(tzinfo=None)
    return dt


def _install_patches_locked() -> None:
    """Patch google-auth and botocore UTC helpers idempotently (caller holds _lock)."""
    global _patches_installed
    if _patches_installed:
        return

    try:
        google_helpers = importlib.import_module("google.auth._helpers")
        google_helpers.utcnow = _adjusted_google_utcnow
    except ImportError:
        logger.debug("google.auth._helpers not available; skipping Google clock patch.")

    for module_name in _BOTOCORE_MODULES:
        try:
            mod = importlib.import_module(module_name)
        except ImportError:
            continue
        if hasattr(mod, "get_current_datetime"):
            setattr(mod, "get_current_datetime", _adjusted_botocore_get_current_datetime)

    _patches_installed = True


def _apply_offset_locked(new_offset: float) -> None:
    """Update active clock offset and bump epoch when skew shifts significantly."""
    global _clock_offset_seconds, _clock_epoch

    if new_offset != 0.0:
        _install_patches_locked()

    if abs(new_offset - _clock_offset_seconds) >= EPOCH_CHANGE_THRESHOLD_SECONDS:
        _clock_epoch += 1

    _clock_offset_seconds = new_offset


def _parse_http_date(date_header: str) -> datetime:
    parsed = parsedate_to_datetime(date_header)
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def probe_utc_offset_seconds(
    probe_urls: Iterable[str] = DEFAULT_PROBE_URLS,
    *,
    http_head: Optional[Callable[..., httpx.Response]] = None,
    timeout_seconds: float = PROBE_TIMEOUT_SECONDS,
) -> Optional[float]:
    """
    Estimate (remote_utc - local_utc) in seconds from HTTPS Date headers.

    Returns None if all probes fail or lack a valid Date header.
    """
    head_fn = http_head or httpx.head
    best_slow_offset: Optional[float] = None

    for url in probe_urls:
        try:
            t0 = time.monotonic()
            wall0 = time.time()
            resp = head_fn(url, timeout=timeout_seconds, follow_redirects=False)
            t1 = time.monotonic()
        except Exception as exc:
            logger.debug("Clock probe failed for %s: %s", url, exc)
            continue

        date_header = resp.headers.get("date")
        if not date_header:
            continue

        try:
            server_dt = _parse_http_date(date_header)
        except (TypeError, ValueError) as exc:
            logger.debug("Unparseable Date header %r from %s: %s", date_header, url, exc)
            continue

        rtt = max(0.0, t1 - t0)
        # HTTP Date has 1-second resolution; midpoint RTT minimizes network bias.
        estimated_server_utc = server_dt.timestamp() + (rtt / 2.0)
        local_utc_at_t1 = wall0 + rtt
        offset = estimated_server_utc - local_utc_at_t1

        if rtt <= MAX_PROBE_RTT_SECONDS:
            return offset
        if best_slow_offset is None:
            best_slow_offset = offset

    return best_slow_offset


def sync_cloud_clock_skew(
    *,
    force: bool = False,
    probe_urls: Iterable[str] = DEFAULT_PROBE_URLS,
    http_head: Optional[Callable[..., httpx.Response]] = None,
) -> float:
    """
    Ensure external cloud signing clock offset is calibrated when skew >= threshold.

    Safe to call frequently from hot paths: returns immediately in O(1) unless
    forced or stale beyond REFRESH_INTERVAL_SECONDS.
    """
    global _last_attempt_monotonic, _last_success_monotonic

    now_mono = time.monotonic()
    explicit_offset = settings.CLOUD_CLOCK_OFFSET_SECONDS
    sync_enabled = settings.CLOUD_CLOCK_SYNC_ENABLED

    if (
        not force
        and explicit_offset is None
        and _last_success_monotonic is not None
        and (now_mono - _last_success_monotonic) < REFRESH_INTERVAL_SECONDS
    ):
        return _clock_offset_seconds

    with _lock:
        now_mono = time.monotonic()

        if explicit_offset is not None:
            if abs(_clock_offset_seconds - explicit_offset) > 1e-6 or not _patches_installed:
                _apply_offset_locked(float(explicit_offset))
                logger.info(
                    "Using explicit cloud clock offset of %+0.1fs for GCP/AWS signing.",
                    _clock_offset_seconds,
                )
            _last_attempt_monotonic = now_mono
            _last_success_monotonic = now_mono
            return _clock_offset_seconds

        if not sync_enabled:
            if _clock_offset_seconds != 0.0:
                _apply_offset_locked(0.0)
            return _clock_offset_seconds

        if not force:
            if (
                _last_success_monotonic is not None
                and (now_mono - _last_success_monotonic) < REFRESH_INTERVAL_SECONDS
            ):
                return _clock_offset_seconds
            if (
                _last_attempt_monotonic is not None
                and (now_mono - _last_attempt_monotonic) < FAILURE_RETRY_COOLDOWN_SECONDS
            ):
                return _clock_offset_seconds

        _last_attempt_monotonic = now_mono
        measured = probe_utc_offset_seconds(probe_urls=probe_urls, http_head=http_head)
        if measured is None:
            logger.warning(
                "Could not probe remote UTC clock; keeping current cloud clock offset (%+0.1fs).",
                _clock_offset_seconds,
            )
            return _clock_offset_seconds

        _last_success_monotonic = time.monotonic()
        effective = measured if abs(measured) >= SKEW_ACTIVATION_THRESHOLD_SECONDS else 0.0
        previous = _clock_offset_seconds
        _apply_offset_locked(effective)

        if effective != 0.0 and (abs(effective - previous) >= 1.0 or previous == 0.0):
            logger.warning(
                "Detected host UTC clock skew (%+0.1fs vs remote HTTPS Date). "
                "Applying in-process compensation (%+0.1fs) for GCP/AWS signing without changing host OS time.",
                measured,
                effective,
            )
        elif previous != 0.0 and effective == 0.0:
            logger.info("Host UTC clock skew resolved; disabled in-process clock offset.")

        return _clock_offset_seconds


def ensure_cloud_clock_synced(*, force: bool = False) -> float:
    """Fast-path entry point for cloud clients (O(1) between refresh intervals)."""
    if (
        not force
        and not settings.CLOUD_CLOCK_SYNC_ENABLED
        and settings.CLOUD_CLOCK_OFFSET_SECONDS is None
        and _clock_offset_seconds == 0.0
    ):
        return 0.0
    if (
        not force
        and settings.CLOUD_CLOCK_OFFSET_SECONDS is None
        and _last_success_monotonic is not None
        and (time.monotonic() - _last_success_monotonic) < REFRESH_INTERVAL_SECONDS
    ):
        return _clock_offset_seconds
    return sync_cloud_clock_skew(force=force)


def get_clock_epoch() -> int:
    """Monotonic counter incremented whenever active skew compensation changes materially."""
    return _clock_epoch


def get_cloud_clock_status() -> dict[str, object]:
    """Return non-sensitive diagnostic state for health checks and tests."""
    age = (
        round(time.monotonic() - _last_success_monotonic, 2)
        if _last_success_monotonic is not None
        else None
    )
    return {
        "sync_enabled": settings.CLOUD_CLOCK_SYNC_ENABLED,
        "explicit_offset_seconds": settings.CLOUD_CLOCK_OFFSET_SECONDS,
        "active_offset_seconds": round(_clock_offset_seconds, 2),
        "epoch": _clock_epoch,
        "patches_installed": _patches_installed,
        "last_synced_ago_seconds": age,
    }


def _reset_for_tests() -> None:
    """Reset module state (for isolated unit tests only)."""
    global _clock_offset_seconds, _clock_epoch, _last_success_monotonic, _last_attempt_monotonic
    with _lock:
        _clock_offset_seconds = 0.0
        _clock_epoch = 0
        _last_success_monotonic = None
        _last_attempt_monotonic = None
