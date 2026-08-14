import os
from datetime import datetime, timezone
from typing import Optional

import motor.motor_asyncio
from app.core.config import settings

_client: Optional[motor.motor_asyncio.AsyncIOMotorClient] = None
_db: Optional[motor.motor_asyncio.AsyncIOMotorDatabase] = None


async def init_db() -> None:
    """Call once at app startup (FastAPI lifespan)."""
    global _client, _db
    uri = settings.MONGODB_URI
    db_name = settings.MONGODB_DB_NAME
    if not uri:
        raise RuntimeError(
            "MONGODB_URI is not set — add it to backend/.env "
            "(see the commented-out template already there)."
        )
    _client = motor.motor_asyncio.AsyncIOMotorClient(uri)
    _db = _client[db_name]

    # Indexes for fast lookups & dedup
    await _db.contacts.create_index("contact_id", unique=True)
    await _db.contacts.create_index([("emails.value", 1)])
    await _db.contacts.create_index([("phones.normalized", 1)])
    await _db.contacts.create_index([
        ("person.display_name", "text"),
        ("organization.name", "text"),
        ("emails.value", "text"),
    ], name="contact_text_search")

    await _db.card_jobs.create_index("job_id", unique=True)

    # User Indexes
    await _db.users.create_index("id", unique=True)
    await _db.users.create_index("email", unique=True)


def _get_db() -> motor.motor_asyncio.AsyncIOMotorDatabase:
    if _db is None:
        raise RuntimeError("Database not initialised — call init_db() first.")
    return _db


async def close_db() -> None:
    global _client, _db
    if _client:
        _client.close()
    _client = None
    _db = None
