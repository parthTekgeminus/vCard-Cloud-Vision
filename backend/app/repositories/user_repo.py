from typing import Optional, Dict, Any
from app.db.database import _get_db
from datetime import datetime, timezone
import uuid


async def create_user(user_data: dict) -> dict:
    db = _get_db()
    user_id = str(uuid.uuid4())
    user_doc = {
        "id": user_id,
        "email": user_data["email"],
        "hashed_password": user_data["hashed_password"],
        "full_name": user_data.get("full_name"),
        "is_active": True,
        "is_verified": user_data.get("is_verified", False),
        "created_at": datetime.now(timezone.utc).isoformat()
    }
    await db.users.insert_one(user_doc)
    return user_doc


async def get_user_by_email(email: str) -> Optional[dict]:
    db = _get_db()
    return await db.users.find_one({"email": email})


async def get_user_by_id(user_id: str) -> Optional[dict]:
    db = _get_db()
    return await db.users.find_one({"id": user_id})


async def verify_user(user_id: str) -> bool:
    db = _get_db()
    result = await db.users.update_one(
        {"id": user_id},
        {"$set": {"is_verified": True}}
    )
    return result.modified_count > 0


async def delete_user(user_id: str) -> bool:
    db = _get_db()
    result = await db.users.delete_one({"id": user_id})
    return result.deleted_count > 0


async def update_user_password(user_id: str, new_hashed_password: str) -> bool:
    db = _get_db()
    result = await db.users.update_one(
        {"id": user_id},
        {"$set": {"hashed_password": new_hashed_password}}
    )
    return result.modified_count > 0


async def set_password_reset_otp(email: str, otp: str, expires_at: datetime) -> bool:
    db = _get_db()
    result = await db.users.update_one(
        {"email": email},
        {"$set": {"reset_otp": otp, "reset_otp_expires_at": expires_at.isoformat()}}
    )
    return result.modified_count > 0


async def clear_password_reset_otp(email: str) -> bool:
    db = _get_db()
    result = await db.users.update_one(
        {"email": email},
        {"$unset": {"reset_otp": "", "reset_otp_expires_at": ""}}
    )
    return result.modified_count > 0
