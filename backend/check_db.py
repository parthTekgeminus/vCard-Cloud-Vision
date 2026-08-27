import asyncio
from app.db.database import init_db
from app.repositories import job_repo

async def main():
    await init_db()
    jobs = await job_repo.db['card_jobs'].find().sort('created_at', -1).limit(1).to_list(1)
    if not jobs:
        print('No jobs found')
        return
    job = jobs[0]
    print(f'Latest job ID: {job.get("job_id")}, status: {job.get("status")}')
    if "error" in job:
        print(f'Error: {job.get("error")}')
    print(f'Logo field: {job.get("draft_contact", {}).get("logo")}')

asyncio.run(main())
