import asyncio
import logging
from typing import Optional
from app.repositories import job_repo
from app.services.parsers import run_deterministic_parsers
from app.services.extraction import extract_ambiguous_fields
from app.services.validation import validate_is_card

logger = logging.getLogger(__name__)


class JobQueueService:
    """
    Sequential FIFO Background Worker Queue.
    Processes business card jobs strictly one by one (Card 1 -> Card 2 -> Card 3 ...)
    to guarantee zero rate-limiting, memory safety, and complete error isolation across 100+ cards.
    """

    def __init__(self):
        self._queue: asyncio.Queue = asyncio.Queue()
        self._worker_task: Optional[asyncio.Task] = None
        self._running: bool = False
        self._currently_processing_id: Optional[str] = None

    def start(self):
        if self._running:
            return
        self._running = True
        self._worker_task = asyncio.create_task(self._worker_loop())
        logger.info("Sequential Card Processing Queue Worker started.")

    async def stop(self):
        self._running = False
        if self._worker_task:
            self._worker_task.cancel()
            try:
                await self._worker_task
            except asyncio.CancelledError:
                pass
        logger.info("Sequential Card Processing Queue Worker stopped.")

    async def enqueue(self, user_id: str, job_dict: dict, images: list[bytes]):
        """Add a card scan job to the sequential processing queue."""
        job_id = job_dict["job_id"]
        # Update status in DB to queued
        await job_repo.update_job_status(user_id, job_id, "queued")
        job_dict["status"] = "queued"

        # Put in internal in-memory queue
        await self._queue.put((user_id, job_dict, images))
        logger.info("Enqueued job %s for sequential processing. (Queue depth: %d)", job_id, self._queue.qsize())

    def get_status(self) -> dict:
        return {
            "queue_depth": self._queue.qsize(),
            "currently_processing": self._currently_processing_id,
            "running": self._running,
        }

    async def _worker_loop(self):
        # Avoid circular import with routes.jobs.process_job
        from app.api.routes.jobs import process_job

        while self._running:
            try:
                # Wait for next item in the queue
                user_id, job_dict, images = await self._queue.get()
                job_id = job_dict.get("job_id", "unknown")
                self._currently_processing_id = job_id
                logger.info("▶ Starting sequential processing for job %s (Remaining in queue: %d)", job_id, self._queue.qsize())

                try:
                    # Run full extraction pipeline for this card
                    await process_job(
                        user_id=user_id,
                        job_dict=job_dict,
                        images=images,
                        deterministic_parser=run_deterministic_parsers,
                        extract_ambiguous=extract_ambiguous_fields,
                        validate_card=validate_is_card,
                    )
                    logger.info("✓ Finished processing job %s.", job_id)
                except Exception as e:
                    logger.error("✗ Error in sequential processing for job %s: %s", job_id, e)
                finally:
                    self._currently_processing_id = None
                    self._queue.task_done()
                    # Safe brief cooldown to prevent rate limit spikes on Groq / Cloud Vision
                    await asyncio.sleep(0.2)

            except asyncio.CancelledError:
                break
            except Exception as exc:
                logger.error("Unexpected exception in job queue worker loop: %s", exc)
                await asyncio.sleep(1)


# Global singleton queue service
job_queue_service = JobQueueService()
