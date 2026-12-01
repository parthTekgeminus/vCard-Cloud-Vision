"""
Reconciles in-flight card jobs against Inngest run state and staleness bounds.

Prevents the dashboard "Batch Processing" counter from spinning indefinitely when
an Inngest event never starts a run, disappears after a dev server restart, is
cancelled/deleted from the Inngest dashboard, or stalls mid-pipeline without
reaching a terminal MongoDB status.
"""
from __future__ import annotations

import asyncio
import logging
import os
import time
from datetime import datetime, timezone
from typing import Any, Optional

import httpx

from app.db.database import _get_db
from app.inngest_client import inngest_client

logger = logging.getLogger(__name__)

IN_FLIGHT_STATUSES = (
    "queued",
    "quality_check",
    "cropping",
    "ocr_processing",
    "extracting",
)

# Grace window after send() before checking Inngest for an active run.
_DEV_EVENT_GRACE_SECONDS = 15.0
_PROD_EVENT_GRACE_SECONDS = 30.0

# Fallback staleness limits when no inngest_event_id is present or Inngest REST cannot confirm.
_STALE_UNTRACKED_DEV_SECONDS = 90.0
_STALE_UNTRACKED_PROD_SECONDS = 300.0
_DEV_SERVER_DOWN_STALE_SECONDS = 45.0
_HARD_STUCK_RUNNING_SECONDS = 1800.0  # 30 minutes without DB progress

_ALIVE_CACHE_TTL_SECONDS = 15.0
_HTTP_TIMEOUT_SECONDS = 2.5
_MAX_CONCURRENT_CHECKS = 5

# job_id -> monotonic expiry timestamp for jobs recently verified alive in Inngest
_alive_cache: dict[str, float] = {}


def clear_reconciler_cache() -> None:
    """Clear the short-lived alive cache (primarily for tests)."""
    _alive_cache.clear()


def _parse_iso_age_seconds(timestamp_str: Optional[str], now_utc: datetime) -> Optional[float]:
    if not timestamp_str:
        return None
    try:
        parsed = datetime.fromisoformat(str(timestamp_str).replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return max(0.0, (now_utc - parsed).total_seconds())
    except ValueError:
        return None


def _get_inngest_api_origin() -> str:
    origin = getattr(inngest_client, "_api_origin", None)
    if origin:
        return str(origin)
    env_origin = (
        os.getenv("INNGEST_API_BASE_URL")
        or os.getenv("INNGEST_BASE_URL")
        or os.getenv("INNGEST_DEV")
    )
    if env_origin and env_origin.startswith(("http://", "https://")):
        return env_origin
    is_prod = bool(getattr(inngest_client, "is_production", False))
    return "https://api.inngest.com/" if is_prod else "http://127.0.0.1:8288/"


def _inngest_headers() -> dict[str, str]:
    signing_key = getattr(inngest_client, "_signing_key", None)
    if signing_key:
        return {"Authorization": f"Bearer {signing_key}"}
    return {}


async def _inspect_inngest_event(
    client: httpx.AsyncClient,
    event_id: str,
    age_seconds: float,
    is_prod: bool,
) -> tuple[str, Optional[str], Optional[str]]:
    """
    Query Inngest REST API for runs belonging to `event_id`.
    Returns: (verdict, error_code, user_message)
      verdict in {"alive", "dead", "unknown"}
    """
    url = f"{_get_inngest_api_origin().rstrip('/')}/v1/events/{event_id}/runs"
    try:
        resp = await client.get(url, headers=_inngest_headers())
    except httpx.RequestError as exc:
        logger.debug("Inngest runs lookup unreachable for event %s: %s", event_id, exc)
        if not is_prod and age_seconds >= _DEV_SERVER_DOWN_STALE_SECONDS:
            return (
                "dead",
                "queue_unavailable",
                "Card processing queue service is unreachable. Please scan again.",
            )
        return ("unknown", None, None)

    if resp.status_code == 404:
        return (
            "dead",
            "queue_unavailable",
            "Scan request is no longer listed in the processing queue. Please scan again.",
        )

    if resp.status_code != 200:
        logger.debug(
            "Inngest runs lookup returned HTTP %s for event %s",
            resp.status_code,
            event_id,
        )
        return ("unknown", None, None)

    try:
        payload = resp.json() or {}
    except ValueError:
        return ("unknown", None, None)

    runs = payload.get("data")
    if not isinstance(runs, list):
        return ("unknown", None, None)

    if len(runs) == 0:
        return (
            "dead",
            "queue_unavailable",
            "Scan request has no active run in the processing queue. Please scan again.",
        )

    statuses = [str(run.get("status") or "").strip().lower() for run in runs]
    if any(s in ("queued", "running") for s in statuses):
        return ("alive", None, None)
    if any(s in ("cancelled", "canceled") for s in statuses):
        return (
            "dead",
            "queue_cancelled",
            "Scan processing was cancelled in the queue. Please scan again.",
        )
    if any(s == "failed" for s in statuses):
        return (
            "dead",
            "queue_failed",
            "Scan processing did not finish in the queue. Please scan again.",
        )
    if any(s == "completed" for s in statuses):
        return (
            "dead",
            "processing_incomplete",
            "Scan run ended before saving results. Please scan again.",
        )
    return ("unknown", None, None)


async def _mark_job_dead(
    job_id: str,
    user_id: str,
    error_code: str,
    message: str,
) -> bool:
    """
    Transition an orphaned/dead in-flight job to 'failed' atomically.
    Only updates if the document is still in IN_FLIGHT_STATUSES so concurrent
    worker completions are never overwritten.
    """
    db = _get_db()
    now = datetime.now(timezone.utc).isoformat()
    result = await db.card_jobs.update_one(
        {
            "_id": job_id,
            "user_id": user_id,
            "status": {"$in": list(IN_FLIGHT_STATUSES)},
        },
        {
            "$set": {
                "status": "failed",
                "error": error_code,
                "warnings": [
                    {
                        "code": "QUEUE_LOST",
                        "field": "pipeline",
                        "message": message,
                    }
                ],
                "updated_at": now,
            },
            "$push": {
                "history": {
                    "status": "failed",
                    "timestamp": now,
                }
            },
        },
    )
    _alive_cache.pop(job_id, None)
    return bool(getattr(result, "modified_count", 0))


async def _evaluate_job(
    doc: dict[str, Any],
    user_id: str,
    now_utc: datetime,
    now_mono: float,
    is_prod: bool,
    client: httpx.AsyncClient,
    semaphore: asyncio.Semaphore,
) -> int:
    job_id = doc.get("_id")
    if not job_id:
        return 0

    age_seconds = _parse_iso_age_seconds(
        doc.get("updated_at") or doc.get("created_at"), now_utc
    )
    if age_seconds is None:
        return 0

    grace_seconds = (
        _PROD_EVENT_GRACE_SECONDS if is_prod else _DEV_EVENT_GRACE_SECONDS
    )
    if age_seconds < grace_seconds:
        return 0

    stale_limit = (
        _STALE_UNTRACKED_PROD_SECONDS if is_prod else _STALE_UNTRACKED_DEV_SECONDS
    )
    event_id = doc.get("inngest_event_id")

    if not event_id:
        if age_seconds >= stale_limit:
            updated = await _mark_job_dead(
                job_id,
                user_id,
                "stalled_in_queue",
                "Card processing stalled and is no longer queued. Please scan again.",
            )
            return 1 if updated else 0
        return 0

    if age_seconds >= _HARD_STUCK_RUNNING_SECONDS:
        updated = await _mark_job_dead(
            job_id,
            user_id,
            "stalled_in_queue",
            "Card processing took too long without progress. Please scan again.",
        )
        return 1 if updated else 0

    cached_until = _alive_cache.get(job_id)
    if cached_until is not None and cached_until > now_mono:
        return 0

    async with semaphore:
        verdict, error_code, message = await _inspect_inngest_event(
            client, str(event_id), age_seconds, is_prod
        )

    if verdict == "alive":
        _alive_cache[job_id] = time.monotonic() + _ALIVE_CACHE_TTL_SECONDS
        return 0

    if verdict == "dead":
        updated = await _mark_job_dead(
            job_id,
            user_id,
            error_code or "queue_unavailable",
            message or "Scan request is no longer listed in the processing queue. Please scan again.",
        )
        return 1 if updated else 0

    # Verdict unknown (e.g. Cloud API unreachable / 401): fall back to staleness ceiling
    if age_seconds >= stale_limit:
        updated = await _mark_job_dead(
            job_id,
            user_id,
            "stalled_in_queue",
            "Card processing stalled and could not be verified in the queue. Please scan again.",
        )
        return 1 if updated else 0

    return 0


async def reconcile_user_in_flight_jobs(
    user_id: str,
    target_job_id: Optional[str] = None,
) -> int:
    """
    Check in-flight card jobs for `user_id` against Inngest and staleness limits.
    Returns the number of dead/unlisted jobs transitioned to 'failed'.
    """
    db = _get_db()
    query: dict[str, Any] = {
        "user_id": user_id,
        "status": {"$in": list(IN_FLIGHT_STATUSES)},
    }
    if target_job_id:
        query["_id"] = target_job_id

    projection = {
        "_id": 1,
        "status": 1,
        "inngest_event_id": 1,
        "created_at": 1,
        "updated_at": 1,
    }
    docs = await db.card_jobs.find(query, projection).limit(100).to_list(length=100)
    if not docs:
        return 0

    now_utc = datetime.now(timezone.utc)
    now_mono = time.monotonic()
    is_prod = bool(getattr(inngest_client, "is_production", False))
    semaphore = asyncio.Semaphore(_MAX_CONCURRENT_CHECKS)

    async with httpx.AsyncClient(timeout=_HTTP_TIMEOUT_SECONDS) as client:
        counts = await asyncio.gather(
            *(
                _evaluate_job(
                    doc, user_id, now_utc, now_mono, is_prod, client, semaphore
                )
                for doc in docs
            ),
            return_exceptions=True,
        )

    cleaned = 0
    for item in counts:
        if isinstance(item, int):
            cleaned += item
        elif isinstance(item, Exception):
            logger.warning("Failed to reconcile in-flight job: %s", item)

    if cleaned:
        logger.info(
            "Reconciled %d dead/unlisted queued job(s) to failed for user %s",
            cleaned,
            user_id,
        )
    return cleaned
