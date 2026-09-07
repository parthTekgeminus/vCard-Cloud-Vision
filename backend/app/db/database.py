import logging
import os
import re
from datetime import datetime, timezone
from typing import Optional

import motor.motor_asyncio
from app.core.config import settings

logger = logging.getLogger(__name__)


class WrongEnvironmentDatabase(RuntimeError):
    """Raised at startup when the configured database is not the expected one."""


def _uri_host(uri: str) -> str:
    """
    Host portion of a Mongo URI, with any credentials stripped.

    Never returns the password — this value ends up in a fatal log line, and a
    guard that leaks the credential it was protecting is worse than no guard.
    """
    without_scheme = re.sub(r"^mongodb(\+srv)?://", "", uri or "")
    after_credentials = without_scheme.rsplit("@", 1)[-1]
    return after_credentials.split("/")[0].split("?")[0]


def verify_expected_db(
    db_name: str,
    expected_db_name: Optional[str],
    *,
    uri: str = "",
    expected_host: Optional[str] = None,
    label: str = "database",
) -> None:
    """
    Wrong-environment guard. Raises unless the database we are about to use is
    the one this environment is supposed to use.

    A mis-set MONGODB_URI or MONGODB_DB_NAME is otherwise completely silent:
    staging writes real customer records and every log line looks healthy. This
    matters twice over while the old private Atlas cluster still exists, because
    both clusters hold a database of the same name -- so the host is checked too.

    A no-op when nothing is expected, which is the local-dev case.
    """
    if expected_db_name and db_name != expected_db_name:
        raise WrongEnvironmentDatabase(
            f'FATAL: {label} resolved to "{db_name}" but EXPECTED_DB_NAME is '
            f'"{expected_db_name}". Refusing to start (wrong-environment DB guard).'
        )

    if expected_host:
        host = _uri_host(uri)
        if expected_host not in host:
            raise WrongEnvironmentDatabase(
                f'FATAL: {label} "{db_name}" is on Mongo host "{host}" but '
                f'EXPECTED_DB_HOST is "{expected_host}". Refusing to start '
                f"(wrong-cluster guard)."
            )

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

    verify_expected_db(
        db_name,
        settings.EXPECTED_DB_NAME,
        uri=uri,
        expected_host=settings.EXPECTED_DB_HOST,
        label="main database",
    )

    _client = motor.motor_asyncio.AsyncIOMotorClient(
        uri,
        minPoolSize=10,
        maxPoolSize=100,
        maxIdleTimeMS=45000,
        waitQueueTimeoutMS=5000,
    )
    _db = _client[db_name]

    # Fail loudly here rather than on the first request. Every index block below
    # swallows its exceptions, so without this an unreachable or unauthorised
    # cluster would let the app start and only surface as request-time errors.
    await _client.admin.command("ping")
    logger.info(
        "MongoDB connected: host=%s db=%s%s",
        _uri_host(uri),
        db_name,
        " (matches EXPECTED_DB_NAME)" if settings.EXPECTED_DB_NAME else "",
    )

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
        # Drop indexes left behind by earlier schemas. Both are UNIQUE on fields
        # nothing writes any more, which is a trap rather than clutter: if code
        # ever starts writing one again, signup fails with a duplicate-key error
        # nobody can explain. They also live on in old mongodump metadata, so a
        # restore reintroduces them — hence dropping on every start, not once.
        #   email_1  — from password auth, removed in v0.4.0
        #   msisdn_1 — the phone field before it was renamed to `phone`
        for dead_index in ("email_1", "msisdn_1"):
            try:
                await _db.users.drop_index(dead_index)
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

    # 5. AI Usage Indexes (per-user attribution, provider rollups, TTL cleanup)
    try:
        await _db.ai_usage.create_index([("ts", -1)])
        await _db.ai_usage.create_index([("user_id", 1), ("ts", -1)])
        await _db.ai_usage.create_index([("provider", 1), ("ts", -1)])
        await _db.ai_usage.create_index([("job_id", 1)])
    except Exception:
        pass

    await _sync_ai_usage_ttl()


async def _sync_ai_usage_ttl() -> None:
    """
    Apply AI_USAGE_RETENTION_DAYS as a TTL on ai_usage.ts.

    Mongo rejects create_index for an existing index whose expireAfterSeconds
    differs, so changing the retention window needs collMod on the existing
    index rather than a create. 0 days means keep forever, and drops the TTL.
    """
    days = settings.AI_USAGE_RETENTION_DAYS
    name = "ai_usage_ttl"

    if days <= 0:
        try:
            await _db.ai_usage.drop_index(name)
        except Exception:
            pass
        return

    seconds = days * 24 * 60 * 60
    try:
        await _db.ai_usage.create_index(
            [("ts", 1)], name=name, expireAfterSeconds=seconds)
    except Exception:
        try:
            await _db.command({
                "collMod": "ai_usage",
                "index": {"name": name, "expireAfterSeconds": seconds},
            })
        except Exception as exc:
            logger.warning("Could not apply ai_usage TTL of %s days: %s", days, exc)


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

    # The archive holds the personal data of users who asked to be deleted, so
    # it gets the same wrong-environment check as the main database.
    verify_expected_db(
        deleted_db_name,
        settings.EXPECTED_DELETED_DB_NAME,
        uri=deleted_uri or settings.MONGODB_URI,
        expected_host=settings.EXPECTED_DB_HOST,
        label="deleted-data archive database",
    )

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
