import os
from datetime import datetime, timezone
from typing import Optional

import motor.motor_asyncio
from app.core.config import settings

_client: Optional[motor.motor_asyncio.AsyncIOMotorClient] = None
_db: Optional[motor.motor_asyncio.AsyncIOMotorDatabase] = None
_deleted_client: Optional[motor.motor_asyncio.AsyncIOMotorClient] = None
_deleted_db: Optional[motor.motor_asyncio.AsyncIOMotorDatabase] = None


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
    _client = motor.motor_asyncio.AsyncIOMotorClient(
        uri,
        minPoolSize=10,
        maxPoolSize=100,
        maxIdleTimeMS=45000,
        waitQueueTimeoutMS=5000,
    )
    _db = _client[db_name]

    # 1. Contacts Indexes
    try:
        await _db.contacts.create_index("contact_id", unique=True)
        await _db.contacts.create_index([("emails.value", 1)])
        await _db.contacts.create_index([("phones.normalized", 1)])
        await _db.contacts.create_index([("user_id", 1), ("created_at", -1)])
        await _db.contacts.create_index([("user_id", 1), ("is_starred", 1), ("starred_at", -1)])
        await _db.contacts.create_index([
            ("person.display_name", "text"),
            ("organization.name", "text"),
            ("emails.value", "text"),
        ], name="contact_text_search")
    except Exception as e:
        # Avoid crashing if index exists with different options
        pass

    # 2. Card Jobs Indexes (Fast dashboard queries & job lookups)
    try:
        await _db.card_jobs.create_index("job_id", unique=True)
        await _db.card_jobs.create_index([("job_id", 1), ("user_id", 1)])
        await _db.card_jobs.create_index([("user_id", 1), ("created_at", -1)])
        await _db.card_jobs.create_index([("user_id", 1), ("status", 1), ("created_at", -1)])
    except Exception:
        pass

    # 3. User Indexes (Fast auth & phone lookups)
    try:
        await _db.users.create_index("id", unique=True)
        try:
            await _db.users.drop_index("email_1")
        except Exception:
            pass
        await _db.users.create_index("phone", sparse=True)
        await _db.users.create_index([("phone", 1), ("is_active", 1)])
    except Exception:
        pass

    # 4. OTP Challenges Indexes (Fast verification & auto-TTL cleanup)
    try:
        await _db.otp_challenges.create_index("challenge_id", unique=True)
        await _db.otp_challenges.create_index("expires_at", expireAfterSeconds=0)
    except Exception:
        pass


def _get_db() -> motor.motor_asyncio.AsyncIOMotorDatabase:
    if _db is None:
        raise RuntimeError("Database not initialised — call init_db() first.")
    return _db


def get_deleted_db() -> motor.motor_asyncio.AsyncIOMotorDatabase:
    """
    Returns the separate MongoDB database used for archiving deleted user data.
    If MONGODB_DELETED_URI is set, connects to that URI; otherwise reuses the main client
    or connects to the same cluster with MONGODB_DELETED_DB_NAME.
    """
    global _deleted_client, _deleted_db
    if _deleted_db is not None:
        return _deleted_db

    deleted_db_name = settings.MONGODB_DELETED_DB_NAME
    deleted_uri = settings.MONGODB_DELETED_URI

    if deleted_uri:
        _deleted_client = motor.motor_asyncio.AsyncIOMotorClient(deleted_uri)
        _deleted_db = _deleted_client[deleted_db_name]
    elif _client is not None:
        _deleted_db = _client[deleted_db_name]
    else:
        uri = settings.MONGODB_URI
        if not uri:
            raise RuntimeError("MONGODB_URI is not set.")
        _deleted_client = motor.motor_asyncio.AsyncIOMotorClient(uri)
        _deleted_db = _deleted_client[deleted_db_name]

    return _deleted_db


async def close_db() -> None:
    global _client, _db, _deleted_client, _deleted_db
    if _client:
        _client.close()
    if _deleted_client and _deleted_client != _client:
        _deleted_client.close()
    _client = None
    _db = None
    _deleted_client = None
    _deleted_db = None
