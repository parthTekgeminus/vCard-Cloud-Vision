from typing import Optional
from datetime import datetime, timezone, timedelta
from app.db.database import _get_db
from app.db.identity import CHALLENGE_ID, from_mongo

OTP_TTL_MINUTES = 5
MAX_ATTEMPTS = 5


async def ensure_otp_indexes():
    """Ensures TTL index on expires_at for automatic cleanup of expired OTP challenges."""
    try:
        db = _get_db()
        await db.otp_challenges.create_index("expires_at", expireAfterSeconds=0)
        # challenge_id is now the _id: unique by construction, no index needed.
    except Exception:
        pass


async def create_otp_challenge(challenge_id: str, phone: str, otp_hash: str) -> dict:
    """Stores an OTP challenge in MongoDB with 5-minute TTL and hash."""
    db = _get_db()
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(minutes=OTP_TTL_MINUTES)

    challenge_doc = {
        "_id": challenge_id,
        "phone": phone,
        "otp_hash": otp_hash,
        "attempts": 0,
        "used": False,
        "created_at": now.isoformat(),
        "expires_at": expires_at,
    }
    await db.otp_challenges.insert_one(challenge_doc)
    return from_mongo(challenge_doc, CHALLENGE_ID)


async def get_otp_challenge(challenge_id: str) -> Optional[dict]:
    """Retrieves an active OTP challenge by challenge_id."""
    db = _get_db()
    doc = await db.otp_challenges.find_one({"_id": challenge_id})
    return from_mongo(doc, CHALLENGE_ID)


async def record_failed_attempt(challenge_id: str) -> int:
    """Increments the failed attempts count for a challenge."""
    db = _get_db()
    res = await db.otp_challenges.find_one_and_update(
        {"_id": challenge_id},
        {"$inc": {"attempts": 1}},
        return_document=True,
    )
    return res.get("attempts", 1) if res else 1


async def mark_otp_used(challenge_id: str) -> bool:
    """Marks an OTP challenge as used to prevent replay attacks, recording timestamp."""
    db = _get_db()
    result = await db.otp_challenges.update_one(
        {"_id": challenge_id},
        {"$set": {"used": True, "used_at": datetime.now(timezone.utc)}}
    )
    return result.modified_count > 0
