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
        # Identify the user. `users.id` is the application id that ai_usage
        # stores, not Mongo's _id.
        {"$lookup": {
            "from": "users",
            "localField": "_id",
            "foreignField": "id",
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
