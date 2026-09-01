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


async def get_user_by_phone(phone: str) -> Optional[dict]:
    db = _get_db()
    # Normalize phone to digits
    clean_phone = "".join(filter(str.isdigit, phone))
    return await db.users.find_one({
        "$or": [
            {"phone": phone},
            {"phone": clean_phone},
            {"phone": f"+{clean_phone}"},
        ]
    })


async def find_or_create_user_by_phone(phone: str, full_name: Optional[str] = None) -> tuple[dict, bool]:
    """
    Finds existing user by phone or creates a new one upon verified OTP.
    Returns (user_dict, is_new_user).
    """
    db = _get_db()
    clean_phone = "".join(filter(str.isdigit, phone))
    existing = await get_user_by_phone(clean_phone)
    if existing:
        if full_name:
            await db.users.update_one({"id": existing["id"]}, {"$set": {"full_name": full_name}})
            existing["full_name"] = full_name
        return existing, False

    user_id = str(uuid.uuid4())
    new_user = {
        "id": user_id,
        "phone": clean_phone,
        "email": f"{clean_phone}@bizscan.jsgbiznetwork.com",
        "full_name": full_name or f"User {clean_phone[-4:]}",
        "is_active": True,
        "is_verified": True,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    await db.users.insert_one(new_user)
    return new_user, True


async def update_user_profile(user_id: str, updates: dict) -> Optional[dict]:
    db = _get_db()
    allowed_updates = {k: v for k, v in updates.items() if k in ["full_name", "email", "phone"]}
    if allowed_updates:
        await db.users.update_one({"id": user_id}, {"$set": allowed_updates})
    return await get_user_by_id(user_id)


async def delete_user(user_id: str) -> bool:
    db = _get_db()
    result = await db.users.delete_one({"id": user_id})
    return result.deleted_count > 0

