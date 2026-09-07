"""Reads and writes for the `ai_usage` collection."""

from datetime import datetime
from typing import Any, Optional

from app.db.database import _get_db

COLLECTION = "ai_usage"


async def insert_records(records: list[dict]) -> int:
    if not records:
        return 0
    db = _get_db()
    result = await db[COLLECTION].insert_many(records, ordered=False)
    return len(result.inserted_ids)


def _window(start: Optional[datetime], end: Optional[datetime]) -> dict:
    match: dict[str, Any] = {}
    ts: dict[str, Any] = {}
    if start:
        ts["$gte"] = start
    if end:
        ts["$lte"] = end
    if ts:
        match["ts"] = ts
    return match


async def summary_by_user(
    start: Optional[datetime] = None,
    end: Optional[datetime] = None,
    *,
    provider: Optional[str] = None,
    limit: int = 100,
) -> list[dict]:
    """Who is using the AI, ranked by call volume."""
    db = _get_db()
    match = _window(start, end)
    if provider:
        match["provider"] = provider

    pipeline: list[dict] = [
        {"$match": match},
        {"$group": {
            "_id": "$user_id",
            "calls": {"$sum": 1},
            "errors": {"$sum": {"$cond": [{"$eq": ["$status", "error"]}, 1, 0]}},
            "input_tokens": {"$sum": {"$ifNull": ["$input_tokens", 0]}},
            "output_tokens": {"$sum": {"$ifNull": ["$output_tokens", 0]}},
            "units": {"$sum": {"$ifNull": ["$units", 0]}},
            "estimated_cost_usd": {"$sum": {"$ifNull": ["$estimated_cost_usd", 0]}},
            "providers": {"$addToSet": "$provider"},
            "jobs": {"$addToSet": "$job_id"},
            "last_seen": {"$max": "$ts"},
            "first_seen": {"$min": "$ts"},
        }},
        {"$sort": {"calls": -1}},
        {"$limit": max(1, min(limit, 1000))},
        # Identify the user. ai_usage stores the same value the users
        # collection now keeps in _id, so this joins _id to _id.
        {"$lookup": {
            "from": "users",
            "localField": "_id",
            "foreignField": "_id",
            "as": "_user",
        }},
        {"$project": {
            "_id": 0,
            "user_id": "$_id",
            "phone": {"$first": "$_user.phone"},
            "full_name": {"$first": "$_user.full_name"},
            "calls": 1,
            "errors": 1,
            "input_tokens": 1,
            "output_tokens": 1,
            "units": 1,
            "estimated_cost_usd": 1,
            "providers": 1,
            "job_count": {"$size": "$jobs"},
            "first_seen": 1,
            "last_seen": 1,
        }},
    ]
    return await db[COLLECTION].aggregate(pipeline).to_list(length=None)


async def summary_by_provider(
    start: Optional[datetime] = None,
    end: Optional[datetime] = None,
) -> list[dict]:
    db = _get_db()
    pipeline = [
        {"$match": _window(start, end)},
        {"$group": {
            "_id": {"provider": "$provider", "operation": "$operation", "model": "$model"},
            "calls": {"$sum": 1},
            "errors": {"$sum": {"$cond": [{"$eq": ["$status", "error"]}, 1, 0]}},
            "input_tokens": {"$sum": {"$ifNull": ["$input_tokens", 0]}},
            "output_tokens": {"$sum": {"$ifNull": ["$output_tokens", 0]}},
            "units": {"$sum": {"$ifNull": ["$units", 0]}},
            "estimated_cost_usd": {"$sum": {"$ifNull": ["$estimated_cost_usd", 0]}},
            "avg_latency_ms": {"$avg": "$latency_ms"},
            "users": {"$addToSet": "$user_id"},
        }},
        {"$project": {
            "_id": 0,
            "provider": "$_id.provider",
            "operation": "$_id.operation",
            "model": "$_id.model",
            "calls": 1,
            "errors": 1,
            "input_tokens": 1,
            "output_tokens": 1,
            "units": 1,
            "estimated_cost_usd": 1,
            "avg_latency_ms": {"$round": ["$avg_latency_ms", 1]},
            "user_count": {"$size": "$users"},
        }},
        {"$sort": {"calls": -1}},
    ]
    return await db[COLLECTION].aggregate(pipeline).to_list(length=None)


async def recent_calls(
    limit: int = 100,
    *,
    user_id: Optional[str] = None,
    provider: Optional[str] = None,
    status: Optional[str] = None,
) -> list[dict]:
    db = _get_db()
    query: dict[str, Any] = {}
    if user_id:
        query["user_id"] = user_id
    if provider:
        query["provider"] = provider
    if status:
        query["status"] = status
    cursor = (
        db[COLLECTION]
        .find(query, {"_id": 0})
        .sort("ts", -1)
        .limit(max(1, min(limit, 1000)))
    )
    return await cursor.to_list(length=None)


async def overview(
    start: Optional[datetime] = None,
    end: Optional[datetime] = None,
) -> dict:
    """Headline numbers for a window: how many people, how much, how much failed."""
    db = _get_db()
    pipeline = [
        {"$match": _window(start, end)},
        {"$group": {
            "_id": None,
            "calls": {"$sum": 1},
            "ok": {"$sum": {"$cond": [{"$eq": ["$status", "ok"]}, 1, 0]}},
            "errors": {"$sum": {"$cond": [{"$eq": ["$status", "error"]}, 1, 0]}},
            # Billed, answered, produced nothing usable — the failure that hides
            # behind a 200 and the reason this is broken out separately.
            "invalid": {"$sum": {"$cond": [{"$eq": ["$status", "invalid"]}, 1, 0]}},
            "input_tokens": {"$sum": {"$ifNull": ["$input_tokens", 0]}},
            "output_tokens": {"$sum": {"$ifNull": ["$output_tokens", 0]}},
            "units": {"$sum": {"$ifNull": ["$units", 0]}},
            "estimated_cost_usd": {"$sum": {"$ifNull": ["$estimated_cost_usd", 0]}},
            "avg_latency_ms": {"$avg": "$latency_ms"},
            "users": {"$addToSet": "$user_id"},
            "jobs": {"$addToSet": "$job_id"},
            "providers": {"$addToSet": "$provider"},
        }},
        {"$project": {
            "_id": 0,
            "calls": 1, "ok": 1, "errors": 1, "invalid": 1,
            "input_tokens": 1, "output_tokens": 1, "units": 1,
            "estimated_cost_usd": 1,
            "avg_latency_ms": {"$round": ["$avg_latency_ms", 1]},
            # $addToSet keeps one null for unattributed calls; don't count it
            # as a person.
            "active_users": {"$size": {"$setDifference": ["$users", [None]]}},
            "jobs": {"$size": {"$setDifference": ["$jobs", [None]]}},
            "providers": 1,
        }},
    ]
    rows = await db[COLLECTION].aggregate(pipeline).to_list(length=1)
    if not rows:
        return {
            "calls": 0, "ok": 0, "errors": 0, "invalid": 0,
            "input_tokens": 0, "output_tokens": 0, "units": 0,
            "estimated_cost_usd": 0, "avg_latency_ms": None,
            "active_users": 0, "jobs": 0, "providers": [],
        }
    return rows[0]


async def timeseries(
    start: Optional[datetime] = None,
    end: Optional[datetime] = None,
    *,
    unit: str = "day",
) -> list[dict]:
    """Per-bucket volume, so 'how much is being used' has a trend, not just a total."""
    if unit not in ("hour", "day", "week"):
        unit = "day"
    db = _get_db()
    pipeline = [
        {"$match": _window(start, end)},
        {"$group": {
            "_id": {"$dateTrunc": {"date": "$ts", "unit": unit}},
            "calls": {"$sum": 1},
            "errors": {"$sum": {"$cond": [{"$eq": ["$status", "error"]}, 1, 0]}},
            "invalid": {"$sum": {"$cond": [{"$eq": ["$status", "invalid"]}, 1, 0]}},
            "input_tokens": {"$sum": {"$ifNull": ["$input_tokens", 0]}},
            "output_tokens": {"$sum": {"$ifNull": ["$output_tokens", 0]}},
            "units": {"$sum": {"$ifNull": ["$units", 0]}},
            "estimated_cost_usd": {"$sum": {"$ifNull": ["$estimated_cost_usd", 0]}},
            "users": {"$addToSet": "$user_id"},
        }},
        {"$project": {
            "_id": 0,
            "bucket": "$_id",
            "calls": 1, "errors": 1, "invalid": 1,
            "input_tokens": 1, "output_tokens": 1, "units": 1,
            "estimated_cost_usd": 1,
            "active_users": {"$size": {"$setDifference": ["$users", [None]]}},
        }},
        {"$sort": {"bucket": 1}},
    ]
    return await db[COLLECTION].aggregate(pipeline).to_list(length=None)


async def user_detail(
    user_id: str,
    start: Optional[datetime] = None,
    end: Optional[datetime] = None,
) -> dict:
    """One user's activity, split by where in the pipeline it happened."""
    db = _get_db()
    match = _window(start, end)
    match["user_id"] = user_id

    by_operation = [
        {"$match": match},
        {"$group": {
            "_id": {"provider": "$provider", "operation": "$operation",
                    "model": "$model", "source": "$source"},
            "calls": {"$sum": 1},
            "errors": {"$sum": {"$cond": [{"$eq": ["$status", "error"]}, 1, 0]}},
            "invalid": {"$sum": {"$cond": [{"$eq": ["$status", "invalid"]}, 1, 0]}},
            "input_tokens": {"$sum": {"$ifNull": ["$input_tokens", 0]}},
            "output_tokens": {"$sum": {"$ifNull": ["$output_tokens", 0]}},
            "units": {"$sum": {"$ifNull": ["$units", 0]}},
            "estimated_cost_usd": {"$sum": {"$ifNull": ["$estimated_cost_usd", 0]}},
            "avg_latency_ms": {"$avg": "$latency_ms"},
        }},
        {"$project": {
            "_id": 0,
            "provider": "$_id.provider", "operation": "$_id.operation",
            "model": "$_id.model", "source": "$_id.source",
            "calls": 1, "errors": 1, "invalid": 1,
            "input_tokens": 1, "output_tokens": 1, "units": 1,
            "estimated_cost_usd": 1,
            "avg_latency_ms": {"$round": ["$avg_latency_ms", 1]},
        }},
        {"$sort": {"calls": -1}},
    ]

    user = await db.users.find_one({"_id": user_id}, {"phone": 1, "full_name": 1})
    return {
        "user_id": user_id,
        "phone": (user or {}).get("phone"),
        "full_name": (user or {}).get("full_name"),
        "breakdown": await db[COLLECTION].aggregate(by_operation).to_list(length=None),
    }
