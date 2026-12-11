import asyncio
import re
from typing import Optional
from app.db.database import _get_db
from app.db.identity import CONTACT_ID, JOB_ID, from_mongo, from_mongo_many
from app.services.inngest_reconciler import IN_FLIGHT_STATUSES, reconcile_user_in_flight_jobs
from datetime import datetime, timezone, timedelta
from pymongo import ReturnDocument


async def save_contact(user_id: str, contact_id: str, contact: dict) -> dict:
    db = _get_db()
    now = datetime.now(timezone.utc).isoformat()
    contact["contact_id"] = contact_id
    contact["user_id"] = user_id
    contact.setdefault("created_at", now)
    contact["updated_at"] = now
    # _id carries the identifier and cannot appear in $set -- Mongo rejects an
    # update touching it even when the value is unchanged.
    payload = {k: v for k, v in contact.items() if k not in (CONTACT_ID, "_id")}
    await db.contacts.update_one(
        {"_id": contact_id, "user_id": user_id},
        {"$set": payload},
        upsert=True,
    )
    return contact


async def get_contact(user_id: str, contact_id: str) -> Optional[dict]:
    db = _get_db()
    doc = await db.contacts.find_one({"_id": contact_id, "user_id": user_id})
    return from_mongo(doc, CONTACT_ID)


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
        {"$sort": {"created_at": -1}},
        {"$skip": skip},
        {"$limit": limit},
    ]
    cursor = db.contacts.aggregate(pipeline, allowDiskUse=True)
    return from_mongo_many(await cursor.to_list(length=limit), CONTACT_ID)


async def count_contacts(user_id: str, search: Optional[str] = None) -> int:
    db = _get_db()
    query: dict = {"user_id": user_id}
    if search:
        query["$or"] = [
            {"person.display_name": {"$regex": search, "$options": "i"}},
            {"organization.name": {"$regex": search, "$options": "i"}},
            {"emails.value": {"$regex": search, "$options": "i"}},
            {"phones.raw": {"$regex": search, "$options": "i"}},
        ]
    return await db.contacts.count_documents(query)


async def get_starred_contacts(
    user_id: str,
    search: Optional[str] = None,
    skip: int = 0,
    limit: int = 50,
) -> list[dict]:
    db = _get_db()
    query: dict = {"user_id": user_id, "is_starred": True}
    if search:
        query["$or"] = [
            {"person.display_name": {"$regex": search, "$options": "i"}},
            {"organization.name": {"$regex": search, "$options": "i"}},
            {"emails.value": {"$regex": search, "$options": "i"}},
            {"phones.raw": {"$regex": search, "$options": "i"}},
        ]
    pipeline = [
        {"$match": query},
        {"$sort": {"starred_at": -1, "created_at": -1}},
        {"$skip": skip},
        {"$limit": limit},
    ]
    cursor = db.contacts.aggregate(pipeline, allowDiskUse=True)
    return from_mongo_many(await cursor.to_list(length=limit), CONTACT_ID)


async def count_starred_contacts(user_id: str, search: Optional[str] = None) -> int:
    db = _get_db()
    query: dict = {"user_id": user_id, "is_starred": True}
    if search:
        query["$or"] = [
            {"person.display_name": {"$regex": search, "$options": "i"}},
            {"organization.name": {"$regex": search, "$options": "i"}},
            {"emails.value": {"$regex": search, "$options": "i"}},
            {"phones.raw": {"$regex": search, "$options": "i"}},
        ]
    return await db.contacts.count_documents(query)


async def update_contact(user_id: str, contact_id: str, updates: dict) -> Optional[dict]:
    db = _get_db()
    now = datetime.now(timezone.utc).isoformat()
    updates["updated_at"] = now
    
    # Handle starred_at automatically
    if "is_starred" in updates:
        if updates["is_starred"]:
            updates["starred_at"] = now
        else:
            updates["starred_at"] = None
            
    doc = await db.contacts.find_one_and_update(
        {"_id": contact_id, "user_id": user_id},
        {"$set": {k: v for k, v in updates.items() if k not in (CONTACT_ID, "_id")}},
        return_document=ReturnDocument.AFTER,
    )
    return from_mongo(doc, CONTACT_ID)


async def delete_contact(user_id: str, contact_id: str) -> bool:
    db = _get_db()
    query = {
        "$or": [{"_id": contact_id}, {"contact_id": contact_id}],
        "user_id": user_id,
    }
    result = await db.contacts.delete_one(query)
    return result.deleted_count > 0


async def find_duplicate(
    user_id: str, emails: list[str], phones: list[str]
) -> Optional[str]:
    db = _get_db()
    if emails:
        escaped_emails = [re.escape(e.strip().lower()) for e in emails if e and e.strip()]
        if escaped_emails:
            doc = await db.contacts.find_one(
                {"user_id": user_id, "emails.value": {
                    "$regex": f"^({'|'.join(escaped_emails)})$", "$options": "i"}},
                {"_id": 1},
            )
            if doc:
                return doc["_id"]
    if phones:
        doc = await db.contacts.find_one(
            {"user_id": user_id, "phones.normalized": {"$in": phones}},
            {"_id": 1},
        )
        if doc:
            return doc["_id"]
    return None


async def get_dashboard_stats(user_id: str) -> dict:
    # Transition dead or unlisted Inngest runs before counting queued items
    await reconcile_user_in_flight_jobs(user_id)
    db = _get_db()

    # Projection omitting intermediate_data and heavy OCR word bounding box polygons
    dashboard_job_projection = {
        "_id": 1,
        "status": 1,
        "created_at": 1,
        "updated_at": 1,
        "error": 1,
        "warnings": 1,
        "draft_contact.person.display_name": 1,
        "draft_contact.organization.name": 1,
        "draft_contact.source.front_image_url": 1,
        "draft_contact.source.back_image_url": 1,
        "source_info.front_image_url": 1,
        "source_info.back_image_url": 1,
    }

    pending_jobs_cursor = db.card_jobs.find(
        {
            "user_id": user_id,
            "status": {
                "$in": [
                    "review_required",
                    "failed",
                    *IN_FLIGHT_STATUSES,
                ]
            },
        },
        dashboard_job_projection,
    ).sort("created_at", -1).limit(100)

    today_prefix = datetime.now(timezone.utc).date().isoformat()
    recent_contacts_cursor = (
        db.contacts.find({"user_id": user_id})
        .sort("created_at", -1)
        .limit(5)
    )

    # Execute active pipeline count queries and pending/recent lookups concurrently
    (
        total_contacts,
        total_scans,
        scans_today,
        review_required_count,
        failed_count,
        queued_count,
        pending_jobs,
        recent_contacts,
    ) = await asyncio.gather(
        db.contacts.count_documents({"user_id": user_id}),
        db.card_jobs.count_documents({"user_id": user_id}),
        db.card_jobs.count_documents(
            {"user_id": user_id, "created_at": {"$gte": today_prefix}}
        ),
        db.card_jobs.count_documents(
            {"user_id": user_id, "status": "review_required"}
        ),
        db.card_jobs.count_documents({"user_id": user_id, "status": "failed"}),
        db.card_jobs.count_documents(
            {
                "user_id": user_id,
                "status": {"$in": list(IN_FLIGHT_STATUSES)},
            }
        ),
        pending_jobs_cursor.to_list(length=100),
        recent_contacts_cursor.to_list(length=5),
    )

    return {
        "total_contacts": total_contacts,
        "total_scans": total_scans,
        "scans_today": scans_today,
        "review_required_count": review_required_count,
        "failed_count": failed_count,
        "queued_count": queued_count,
        "pending_count": len(pending_jobs),
        "pending_jobs": from_mongo_many(pending_jobs, JOB_ID),
        "recent_contacts": from_mongo_many(recent_contacts, CONTACT_ID),
    }
