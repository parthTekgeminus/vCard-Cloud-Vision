from typing import Optional
from app.db.database import _get_db
from datetime import datetime, timezone


async def save_job(user_id: str, job_dict: dict) -> None:
    db = _get_db()
    job_dict["updated_at"] = datetime.now(timezone.utc).isoformat()
    job_dict["user_id"] = user_id
    await db.card_jobs.update_one(
        {"job_id": job_dict["job_id"], "user_id": user_id},
        {"$set": job_dict},
        upsert=True,
    )


async def get_job(user_id: str, job_id: str) -> Optional[dict]:
    db = _get_db()
    doc = await db.card_jobs.find_one({"job_id": job_id, "user_id": user_id}, {"_id": 0})
    return doc

async def delete_job(user_id: str, job_id: str) -> None:
    db = _get_db()
    await db.card_jobs.delete_one({"job_id": job_id, "user_id": user_id})

async def update_job_status(user_id: str, job_id: str, new_status: str, additional_data: dict = None) -> None:
    db = _get_db()
    now = datetime.now(timezone.utc).isoformat()
    
    set_fields = {
        "status": new_status,
        "updated_at": now
    }
    if additional_data:
        # Don't try to $set 'history' when we are also $push-ing to it
        data_to_set = additional_data.copy()
        if "history" in data_to_set:
            del data_to_set["history"]
        set_fields.update(data_to_set)
        
    await db.card_jobs.update_one(
        {"job_id": job_id, "user_id": user_id},
        {
            "$set": set_fields,
            "$push": {
                "history": {
                    "status": new_status,
                    "timestamp": now
                }
            }
        }
    )


async def get_jobs_by_user(
    user_id: str,
    status: Optional[str] = None,
    limit: int = 50,
) -> list[dict]:
    db = _get_db()
    query: dict = {"user_id": user_id}
    if status:
        if status == "pending":
            query["status"] = {"$in": ["quality_check", "cropping", "ocr_processing", "extracting", "review_required"]}
        else:
            query["status"] = status
    cursor = db.card_jobs.find(query, {"_id": 0}).sort("created_at", -1).limit(limit)
    return await cursor.to_list(length=limit)

