"""
Deprecated: The in-process FIFO JobQueueService has been replaced by Inngest
for durable, retryable, and observable background card processing.
See app/inngest_functions.py and app/inngest_client.py.
"""

import logging

logger = logging.getLogger(__name__)


class DeprecatedJobQueueService:
    """Stub for backward compatibility if imported."""

    def start(self):
        pass

    async def stop(self):
        pass

    async def enqueue(self, user_id: str, job_dict: dict, images: list[bytes]):
        logger.warning("JobQueueService.enqueue is deprecated. Use Inngest events instead.")

    def get_status(self) -> dict:
        return {"queue_depth": 0, "currently_processing": None, "running": True}


job_queue_service = DeprecatedJobQueueService()