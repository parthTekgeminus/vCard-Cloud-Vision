from typing import Optional
from app.db.mongodb import _get_db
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
