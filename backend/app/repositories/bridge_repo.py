from datetime import datetime, timedelta, timezone
from typing import Optional
from pymongo.errors import DuplicateKeyError
from app.db.database import _get_db


async def consume_jti(
    jti: str,
    expires_at: datetime,
    *,
    sub: Optional[str] = None,
) -> bool:
    """
    Atomically record a CommunityGenAI bridge assertion jti as used.

    Returns True on first use and False if the jti was already consumed.
    """
    db = _get_db()
    now = datetime.now(timezone.utc)
    # Keep the replay marker beyond the assertion's expiry + leeway window so
    # MongoDB's background TTL monitor cannot evict it early.
    ttl_until = max(expires_at, now + timedelta(minutes=5))
    try:
        await db.community_bridge_jtis.insert_one({
            "_id": jti,
            "sub": sub,
            "consumed_at": now,
            "expires_at": ttl_until,
        })
        return True
    except DuplicateKeyError:
        return False
