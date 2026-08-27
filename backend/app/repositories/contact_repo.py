from typing import Optional
from app.db.database import _get_db
from datetime import datetime, timezone, timedelta
from pymongo import ReturnDocument


async def save_contact(user_id: str, contact_id: str, contact: dict) -> dict:
    db = _get_db()
    now = datetime.now(timezone.utc).isoformat()
    contact["contact_id"] = contact_id
    contact["user_id"] = user_id
    contact.setdefault("created_at", now)
    contact["updated_at"] = now
    await db.contacts.update_one(
        {"contact_id": contact_id, "user_id": user_id},
        {"$set": contact},
        upsert=True,
    )
    return contact


async def get_contact(user_id: str, contact_id: str) -> Optional[dict]:
    db = _get_db()
    return await db.contacts.find_one({"contact_id": contact_id, "user_id": user_id}, {"_id": 0})


async def get_all_contacts(
    user_id: str,
    search: Optional[str] = None,
    skip: int = 0,
    limit: int = 50,
) -> list[dict]:
    db = _get_db()
    query: dict = {"user_id": user_id}
    if search:
        query["$or"] = [
            {"person.display_name": {"$regex": search, "$options": "i"}},
            {"organization.name": {"$regex": search, "$options": "i"}},
            {"emails.value": {"$regex": search, "$options": "i"}},
            {"phones.raw": {"$regex": search, "$options": "i"}},
        ]
    pipeline = [
        {"$match": query},
        {"$sort": {"is_starred": -1, "updated_at": -1}},
        {"$skip": skip},
        {"$limit": limit},
        {"$project": {"_id": 0}}
    ]
    await db.contacts.create_index(
        [("user_id", 1), ("is_starred", -1), ("updated_at", -1)]
    )
    cursor = db.contacts.aggregate(pipeline, allowDiskUse=True)
    return await cursor.to_list(length=limit)


async def count_contacts(user_id: str, search: Optional[str] = None) -> int:
    db = _get_db()
    query: dict = {"user_id": user_id}
    if search:
        query["$or"] = [
            {"person.display_name": {"$regex": search, "$options": "i"}},
            {"organization.name": {"$regex": search, "$options": "i"}},
            {"emails.value": {"$regex": search, "$options": "i"}},
        ]
    return await db.contacts.count_documents(query)


async def update_contact(user_id: str, contact_id: str, updates: dict) -> Optional[dict]:
    db = _get_db()
    updates["updated_at"] = datetime.now(timezone.utc).isoformat()
    doc = await db.contacts.find_one_and_update(
        {"contact_id": contact_id, "user_id": user_id},
        {"$set": updates},
        return_document=ReturnDocument.AFTER,
        projection={"_id": 0},
    )
    return doc


async def delete_contact(user_id: str, contact_id: str) -> bool:
    db = _get_db()
    result = await db.contacts.delete_one({"contact_id": contact_id, "user_id": user_id})
    return result.deleted_count > 0


async def find_duplicate(
    user_id: str, emails: list[str], phones: list[str]
) -> Optional[str]:
    db = _get_db()
    if emails:
        lower_emails = [e.lower() for e in emails]
        doc = await db.contacts.find_one(
            {"user_id": user_id, "emails.value": {
                "$regex": f"^({'|'.join(lower_emails)})$", "$options": "i"}},
            {"contact_id": 1, "_id": 0},
        )
        if doc:
            return doc["contact_id"]
    if phones:
        doc = await db.contacts.find_one(
            {"user_id": user_id, "phones.normalized": {"$in": phones}},
            {"contact_id": 1, "_id": 0},
        )
        if doc:
            return doc["contact_id"]
    return None


async def get_dashboard_stats(user_id: str) -> dict:
    db = _get_db()
    total_contacts = await db.contacts.count_documents({"user_id": user_id})
    total_scans = await db.card_jobs.count_documents({"user_id": user_id})

    today_start = datetime.now(timezone.utc).replace(
        hour=0, minute=0, second=0, microsecond=0
    ).isoformat()
    scans_today = await db.card_jobs.count_documents(
        {"user_id": user_id, "created_at": {"$gte": today_start}}
    )

    recent_pipeline = [
        {"$match": {"user_id": user_id}},
        {"$sort": {"is_starred": -1, "created_at": -1}},
        {"$limit": 5},
        {"$project": {"_id": 0}}
    ]
    recent_cursor = db.contacts.aggregate(recent_pipeline, allowDiskUse=True)
    recent_contacts = await recent_cursor.to_list(length=5)

    return {
        "total_contacts": total_contacts,
        "total_scans": total_scans,
        "scans_today": scans_today,
        "recent_contacts": recent_contacts,
    }
