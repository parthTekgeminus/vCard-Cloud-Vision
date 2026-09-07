"""
Read-only view of AI consumption: who is using it, on what, and how much.

Gated by an explicit phone allowlist (ADMIN_PHONES) rather than a role on the
user document, because there is no role model in this app yet and inventing one
here would be the larger change. An empty allowlist denies everyone, which is
the right default for a route that exposes every user's activity.
"""

import logging
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.api.dependencies import get_current_active_user
from app.core.config import settings
from app.repositories import ai_usage_repo
from app.services import ai_usage

logger = logging.getLogger(__name__)
router = APIRouter()


def _admin_phones() -> set[str]:
    return {p.strip() for p in (settings.ADMIN_PHONES or "").split(",") if p.strip()}


async def require_admin(current_user: dict = Depends(get_current_active_user)) -> dict:
    allowed = _admin_phones()
    phone = (current_user.get("phone") or "").strip()
    if not allowed or phone not in allowed:
        # 404, not 403: a 403 confirms the route exists to anyone holding any
        # valid token, which is a free hint about what else is worth probing.
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")
    return current_user


def _window(days: int) -> tuple[datetime, datetime]:
    end = datetime.now(timezone.utc)
    return end - timedelta(days=days), end


@router.get("/summary")
async def usage_by_user(
    days: int = Query(7, ge=1, le=365),
    provider: Optional[str] = Query(None),
    limit: int = Query(100, ge=1, le=1000),
    _: dict = Depends(require_admin),
) -> dict:
    start, end = _window(days)
    rows = await ai_usage_repo.summary_by_user(
        start, end, provider=provider, limit=limit)
    return {
        "environment": settings.ENVIRONMENT,
        "window_days": days,
        "from": start,
        "to": end,
        "user_count": len(rows),
        "users": rows,
    }


@router.get("/providers")
async def usage_by_provider(
    days: int = Query(7, ge=1, le=365),
    _: dict = Depends(require_admin),
) -> dict:
    start, end = _window(days)
    rows = await ai_usage_repo.summary_by_provider(start, end)
    return {
        "environment": settings.ENVIRONMENT,
        "window_days": days,
        "from": start,
        "to": end,
        # Null when no rate is configured for that model — see ai_pricing.py.
        # Absent cost is not zero cost.
        "breakdown": rows,
    }


@router.get("/recent")
async def recent_calls(
    limit: int = Query(100, ge=1, le=1000),
    user_id: Optional[str] = Query(None),
    provider: Optional[str] = Query(None),
    call_status: Optional[str] = Query(None, alias="status"),
    _: dict = Depends(require_admin),
) -> dict:
    rows = await ai_usage_repo.recent_calls(
        limit, user_id=user_id, provider=provider, status=call_status)
    return {"environment": settings.ENVIRONMENT, "count": len(rows), "calls": rows}


@router.get("/overview")
async def overview(
    days: int = Query(7, ge=1, le=365),
    _: dict = Depends(require_admin),
) -> dict:
    """How many people used AI in the window, how much, and how much failed."""
    start, end = _window(days)
    return {
        "environment": settings.ENVIRONMENT,
        "window_days": days,
        "from": start,
        "to": end,
        **await ai_usage_repo.overview(start, end),
    }


@router.get("/timeseries")
async def timeseries(
    days: int = Query(30, ge=1, le=365),
    unit: str = Query("day", pattern="^(hour|day|week)$"),
    _: dict = Depends(require_admin),
) -> dict:
    start, end = _window(days)
    return {
        "environment": settings.ENVIRONMENT,
        "unit": unit,
        "from": start,
        "to": end,
        "series": await ai_usage_repo.timeseries(start, end, unit=unit),
    }


@router.get("/users/{user_id}")
async def user_detail(
    user_id: str,
    days: int = Query(30, ge=1, le=365),
    _: dict = Depends(require_admin),
) -> dict:
    """One user's activity, split by provider, operation and pipeline source."""
    start, end = _window(days)
    return {
        "environment": settings.ENVIRONMENT,
        "window_days": days,
        **await ai_usage_repo.user_detail(user_id, start, end),
    }


@router.get("/dashboard")
async def dashboard(
    days: int = Query(7, ge=1, le=365),
    top: int = Query(20, ge=1, le=200),
    _: dict = Depends(require_admin),
) -> dict:
    """
    Everything in one request: headline numbers, the daily trend, who is using
    it, and where. Exists so a UI needs one round trip rather than four.
    """
    start, end = _window(days)
    return {
        "environment": settings.ENVIRONMENT,
        "window_days": days,
        "from": start,
        "to": end,
        "overview": await ai_usage_repo.overview(start, end),
        "series": await ai_usage_repo.timeseries(start, end, unit="day"),
        "top_users": await ai_usage_repo.summary_by_user(start, end, limit=top),
        "by_provider": await ai_usage_repo.summary_by_provider(start, end),
    }


@router.post("/flush")
async def flush_buffer(_: dict = Depends(require_admin)) -> dict:
    """Force the in-memory buffer to Mongo, so a check right after a scan sees it."""
    written = await ai_usage.flush_once()
    return {"flushed": written}
