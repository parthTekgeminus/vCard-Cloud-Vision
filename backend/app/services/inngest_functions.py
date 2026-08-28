import httpx
import logging
import inngest
from app.services.inngest_client import inngest_client
from app.repositories import job_repo
from app.api.routes.jobs import process_job
from app.services.parsers import run_deterministic_parsers
from app.services.extraction import extract_ambiguous_fields
from app.services.validation import validate_is_card

logger = logging.getLogger(__name__)

async def fetch_image(url):
    async with httpx.AsyncClient() as client:
        resp = await client.get(url)
        if resp.status_code == 200:
            return resp.content
    return None

@inngest_client.create_function(
    fn_id="process-card-job",
    trigger=inngest.TriggerEvent(event="card/process"),
    retries=0,  # We handle failures manually in process_job for now
)
async def process_card_job(ctx: inngest.Context, step: inngest.Step) -> dict:
    event = ctx.event
    data = event.data
    user_id = data.get("user_id")
    job_id = data.get("job_id")

    if not user_id or not job_id:
        return {"error": "Missing user_id or job_id"}

    job = await step.run("fetch_job", lambda: job_repo.get_job(user_id, job_id))
    
    if not job:
        return {"error": "Job not found"}

    source = job.get("draft_contact", {}).get("source", {})
    images = []

    def download_images():
        import asyncio
        async def fetch_all():
            imgs = []
            if source.get("front_image_url"):
                img = await fetch_image(source["front_image_url"])
                if img: imgs.append(img)
            if source.get("back_image_url"):
                img = await fetch_image(source["back_image_url"])
                if img: imgs.append(img)
            return imgs
        return asyncio.run(fetch_all())

    images = await step.run("download_images", download_images)

    if not images:
        await step.run("mark_failed", lambda: job_repo.update_job_status(user_id, job_id, "failed", {"error": "Could not fetch images from storage"}))
        return {"error": "No images found"}

    await step.run("update_status", lambda: job_repo.update_job_status(user_id, job_id, "quality_check"))
    job["status"] = "quality_check"

    def run_pipeline():
        import asyncio
        return asyncio.run(process_job(user_id, job, images, run_deterministic_parsers, extract_ambiguous_fields, validate_is_card))

    await step.run("run_pipeline", run_pipeline)

    return {"status": "success", "job_id": job_id}
