"""
Inngest Client Configuration for BizScan.
Provides durable, retryable background execution and workflow orchestration.
"""

import logging
import inngest
from app.core.config import settings

logger = logging.getLogger(__name__)

# Initialize Inngest Client
inngest_client = inngest.Inngest(
    app_id=settings.INNGEST_APP_ID,
    event_key=settings.INNGEST_EVENT_KEY,
    signing_key=settings.INNGEST_SIGNING_KEY,
    is_production=settings.INNGEST_IS_PRODUCTION,
)
