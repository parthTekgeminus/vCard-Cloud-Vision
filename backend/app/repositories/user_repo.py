from typing import Optional, Dict, Any
from app.db.database import _get_db, get_deleted_db
from datetime import datetime, timezone
import uuid
import logging

logger = logging.getLogger(__name__)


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


async def archive_and_delete_user(user_id: str) -> dict:
    """
    Safely archives all data for the given user into the separate deleted MongoDB database
    (users, contacts, card_jobs, and relevant OTP challenges) with deletion metadata,
    then deletes the active records from the primary database.
    """
    db = _get_db()
    deleted_db = get_deleted_db()
    now_iso = datetime.now(timezone.utc).isoformat()

    # 1. Fetch user profile
    user = await db.users.find_one({"id": user_id})
    if not user:
        return {"success": False, "message": "User not found."}

    user_phone = user.get("phone")

    # 2. Fetch all contacts and card jobs
    contacts = await db.contacts.find({"user_id": user_id}).to_list(length=None)
    card_jobs = await db.card_jobs.find({"user_id": user_id}).to_list(length=None)

    # 3. Archive User Document to deleted MongoDB database
    archived_user = dict(user)
    archived_user["deleted_at"] = now_iso
    archived_user["account_status"] = "deleted"
    archived_user["archived_from_db"] = db.name
    archived_user.pop("_id", None)
    await deleted_db.users.update_one(
        {"id": user_id},
        {"$set": archived_user},
        upsert=True,
    )

    # 4. Archive Contacts to deleted MongoDB database
    archived_contacts_count = 0
    if contacts:
        for c in contacts:
            c_copy = dict(c)
            c_copy.pop("_id", None)
            c_copy["archived_at"] = now_iso
            c_copy["deleted_at"] = now_iso
            contact_id = c_copy.get("contact_id")
            if contact_id:
                await deleted_db.contacts.update_one(
                    {"contact_id": contact_id, "user_id": user_id},
                    {"$set": c_copy},
                    upsert=True,
                )
            else:
                await deleted_db.contacts.insert_one(c_copy)
        archived_contacts_count = len(contacts)

    # 5. Archive Card Jobs to deleted MongoDB database
    archived_jobs_count = 0
    if card_jobs:
        for j in card_jobs:
            j_copy = dict(j)
            j_copy.pop("_id", None)
            j_copy["archived_at"] = now_iso
            j_copy["deleted_at"] = now_iso
            job_id = j_copy.get("job_id")
            if job_id:
                await deleted_db.card_jobs.update_one(
                    {"job_id": job_id, "user_id": user_id},
                    {"$set": j_copy},
                    upsert=True,
                )
            else:
                await deleted_db.card_jobs.insert_one(j_copy)
        archived_jobs_count = len(card_jobs)

    # 6. Archive OTP Challenges if phone exists
    if user_phone:
        otp_challenges = await db.otp_challenges.find({"phone": user_phone}).to_list(length=None)
        if otp_challenges:
            for otp_c in otp_challenges:
                otp_copy = dict(otp_c)
                otp_copy.pop("_id", None)
                otp_copy["archived_at"] = now_iso
                cid = otp_copy.get("challenge_id")
                if cid:
                    await deleted_db.otp_challenges.update_one(
                        {"challenge_id": cid},
                        {"$set": otp_copy},
                        upsert=True,
                    )
            await db.otp_challenges.delete_many({"phone": user_phone})

    # 7. Remove records from the primary active database
    await db.contacts.delete_many({"user_id": user_id})
    await db.card_jobs.delete_many({"user_id": user_id})
    await db.users.delete_one({"id": user_id})

    logger.info(
        "Successfully archived and deleted user %s into database %s (contacts: %d, jobs: %d)",
        user_id,
        deleted_db.name,
        archived_contacts_count,
        archived_jobs_count,
    )

    return {
        "success": True,
        "user_id": user_id,
        "archive_db": deleted_db.name,
        "archived_contacts": archived_contacts_count,
        "archived_jobs": archived_jobs_count,
        "deleted_at": now_iso,
    }

