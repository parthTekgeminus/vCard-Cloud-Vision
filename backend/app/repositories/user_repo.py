from bson import ObjectId
from typing import Optional, Dict, Any
from app.db.database import _get_db, get_deleted_db
from app.db.identity import USER_ID, from_mongo
from datetime import datetime, timezone
import uuid
import logging

logger = logging.getLogger(__name__)


async def create_user(user_data: dict) -> dict:
    db = _get_db()
    user_id = str(uuid.uuid4())
    user_doc = {
        "_id": user_id,
        "phone": user_data.get("phone"),
        "full_name": user_data.get("full_name"),
        "is_active": True,
        "is_verified": user_data.get("is_verified", False),
        "created_at": datetime.now(timezone.utc).isoformat()
    }
    await db.users.insert_one(user_doc)
    return from_mongo(user_doc, USER_ID)


def _user_id_filter(user_id: str) -> dict:
    """Match users stored under consolidated `_id` or legacy `id` / `ObjectId(_id)`."""
    queries: list[dict[str, Any]] = [{"_id": user_id}, {"id": user_id}]
    if isinstance(user_id, str) and ObjectId.is_valid(user_id):
        queries.append({"_id": ObjectId(user_id)})
    return {"$or": queries}


async def _resolve_raw_user_id(db: Any, user_id: Any) -> Any:
    """Resolve the stored Mongo `_id` for `user_id` (handles legacy `id`/`ObjectId` docs)."""
    doc = await db.users.find_one(_user_id_filter(user_id))
    return doc["_id"] if doc and "_id" in doc else user_id


async def get_user_by_id(user_id: str) -> Optional[dict]:
    db = _get_db()
    return from_mongo(await db.users.find_one(_user_id_filter(user_id)), USER_ID)


async def get_user_by_phone(phone: str) -> Optional[dict]:
    db = _get_db()
    # Normalize phone to digits
    clean_phone = "".join(filter(str.isdigit, phone))
    doc = await db.users.find_one({
        "$or": [
            {"phone": phone},
            {"phone": clean_phone},
            {"phone": f"+{clean_phone}"},
        ]
    })
    return from_mongo(doc, USER_ID)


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
            raw_id = await _resolve_raw_user_id(db, existing[USER_ID])
            await db.users.update_one({"_id": raw_id}, {"$set": {"full_name": full_name}})
            existing["full_name"] = full_name
        return existing, False

    user_id = str(uuid.uuid4())
    new_user = {
        "_id": user_id,
        "phone": clean_phone,
        "full_name": full_name or None,
        "is_active": True,
        "is_verified": True,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    await db.users.insert_one(new_user)
    return from_mongo(new_user, USER_ID), True


async def get_user_by_community_sub(sub: str) -> Optional[dict]:
    db = _get_db()
    doc = await db.users.find_one({"community_sub": sub})
    return from_mongo(doc, USER_ID)


async def find_or_create_community_user(
    *,
    sub: str,
    phone: Optional[str] = None,
    full_name: Optional[str] = None,
) -> tuple[dict, bool]:
    """
    Find or provision a BizScan user for CommunityGenAI assertion exchange.

    Looks up by phone first (matching existing WhatsApp OTP accounts), then by
    community_sub. Links community_sub (and missing full_name) on match without
    overwriting user-edited names. Returns (user_dict, is_new_user).
    """
    db = _get_db()
    clean_phone = "".join(filter(str.isdigit, phone or ""))
    existing: Optional[dict] = None

    if clean_phone:
        existing = await get_user_by_phone(phone.strip() if phone else clean_phone)
        if existing is None and len(clean_phone) == 10 and clean_phone[0] in "6789":
            existing = await get_user_by_phone(f"91{clean_phone}")

    if existing is None and sub:
        existing = await get_user_by_community_sub(sub)

    if existing:
        patch: dict[str, Any] = {}
        if sub and not existing.get("community_sub"):
            patch["community_sub"] = sub
        if full_name and not existing.get("full_name"):
            patch["full_name"] = full_name
        if patch:
            raw_id = await _resolve_raw_user_id(db, existing[USER_ID])
            await db.users.update_one({"_id": raw_id}, {"$set": patch})
            existing.update(patch)
        return existing, False

    user_id = str(uuid.uuid4())
    stored_phone: Optional[str] = None
    if clean_phone:
        stored_phone = (
            f"91{clean_phone}"
            if len(clean_phone) == 10 and clean_phone[0] in "6789"
            else clean_phone
        )

    new_user = {
        "_id": user_id,
        "phone": stored_phone,
        "community_sub": sub,
        "full_name": full_name or None,
        "is_active": True,
        "is_verified": True,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    await db.users.insert_one(new_user)
    return from_mongo(new_user, USER_ID), True


async def update_user_profile(user_id: str, updates: dict) -> Optional[dict]:
    db = _get_db()
    allowed_updates = {k: v for k, v in updates.items() if k in ["full_name", "phone"]}
    if allowed_updates:
        raw_id = await _resolve_raw_user_id(db, user_id)
        await db.users.update_one({"_id": raw_id}, {"$set": allowed_updates})
    return await get_user_by_id(user_id)


async def delete_user(user_id: str) -> bool:
    db = _get_db()
    raw_id = await _resolve_raw_user_id(db, user_id)
    result = await db.users.delete_one({"_id": raw_id})
    return result.deleted_count > 0


def _archive_payload(doc: dict, now_iso: str, **extra: Any) -> tuple[Any, dict]:
    """
    Split a document into (its _id, the fields to $set).

    Mongo rejects an update that $sets _id, so the identifier has to travel in
    the filter and be stripped from the payload. Before the ids were
    consolidated this happened to work by accident, because _id was a
    throwaway ObjectId that got popped and the real id was an ordinary field.
    """
    payload = dict(doc)
    doc_id = payload.pop("_id", None)
    payload["archived_at"] = now_iso
    payload["deleted_at"] = now_iso
    payload.update(extra)
    return doc_id, payload


async def _archive_docs(docs: list[dict], dst_coll: Any, now_iso: str) -> int:
    """Upsert each document into `dst_coll` by its original `_id` with archive timestamps."""
    for doc in docs:
        doc_id, payload = _archive_payload(doc, now_iso)
        if doc_id is not None:
            await dst_coll.update_one({"_id": doc_id}, {"$set": payload}, upsert=True)
        else:
            await dst_coll.insert_one(payload)
    return len(docs)


async def archive_and_delete_user(user_id: str) -> dict:
    """
    Safely archives all data for the given user into the separate deleted MongoDB database
    (users, contacts, card_jobs, and relevant OTP challenges) with deletion metadata,
    then deletes the active records from the primary database.
    """
    db = _get_db()
    deleted_db = get_deleted_db()
    now_iso = datetime.now(timezone.utc).isoformat()

    # 1. Fetch user profile (supports consolidated `_id` and legacy `id` / `ObjectId(_id)`)
    user = await db.users.find_one(_user_id_filter(user_id))
    if not user:
        return {"success": False, "message": "User not found."}

    raw_user_id = user["_id"]
    public_user_id = str(user.get(USER_ID) or raw_user_id)
    user_id_values = list(
        dict.fromkeys(v for v in (user_id, public_user_id, str(raw_user_id)) if v)
    )
    owner_filter = (
        {"user_id": user_id_values[0]}
        if len(user_id_values) == 1
        else {"user_id": {"$in": user_id_values}}
    )
    user_phone = user.get("phone")

    # 2. Fetch all contacts and card jobs
    contacts = await db.contacts.find(owner_filter).to_list(length=None)
    card_jobs = await db.card_jobs.find(owner_filter).to_list(length=None)

    # 3. Archive User Document to deleted MongoDB database
    archive_user_id, archived_user = _archive_payload(user, now_iso)
    archived_user["account_status"] = "deleted"
    archived_user["archived_from_db"] = db.name
    await deleted_db.users.update_one(
        {"_id": archive_user_id if archive_user_id is not None else public_user_id},
        {"$set": archived_user},
        upsert=True,
    )

    # 4. Archive Contacts and Card Jobs to deleted MongoDB database
    archived_contacts_count = await _archive_docs(contacts, deleted_db.contacts, now_iso)
    archived_jobs_count = await _archive_docs(card_jobs, deleted_db.card_jobs, now_iso)

    # 5. Archive OTP Challenges if phone exists
    if user_phone:
        otp_challenges = await db.otp_challenges.find({"phone": user_phone}).to_list(length=None)
        if otp_challenges:
            for otp_c in otp_challenges:
                cid, payload = _archive_payload(otp_c, now_iso)
                payload.pop("deleted_at", None)
                if cid is not None:
                    await deleted_db.otp_challenges.update_one(
                        {"_id": cid},
                        {"$set": payload},
                        upsert=True,
                    )
            await db.otp_challenges.delete_many({"phone": user_phone})

    # 6. Remove records from the primary active database
    await db.contacts.delete_many(owner_filter)
    await db.card_jobs.delete_many(owner_filter)
    await db.users.delete_one({"_id": raw_user_id})

    logger.info(
        "Successfully archived and deleted user %s into database %s (contacts: %d, jobs: %d)",
        public_user_id,
        deleted_db.name,
        archived_contacts_count,
        archived_jobs_count,
    )

    return {
        "success": True,
        "user_id": public_user_id,
        "archive_db": deleted_db.name,
        "archived_contacts": archived_contacts_count,
        "archived_jobs": archived_jobs_count,
        "deleted_at": now_iso,
    }
