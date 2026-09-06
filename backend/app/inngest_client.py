"""
Inngest Client Configuration for BizScan.
Provides durable, retryable background execution and workflow orchestration.
"""

import logging
import inngest
from app.core.config import settings

logger = logging.getLogger(__name__)

is_prod = bool(settings.INNGEST_IS_PRODUCTION and settings.INNGEST_SIGNING_KEY)

# Initialize Inngest Client
inngest_client = inngest.Inngest(
    app_id=settings.INNGEST_APP_ID,
    event_key=settings.INNGEST_EVENT_KEY if is_prod else (settings.INNGEST_EVENT_KEY or "local-dev-key"),
    signing_key=settings.INNGEST_SIGNING_KEY if is_prod else None,
    is_production=is_prod,
)
logger.info("Inngest Client initialized in %s mode", "Cloud/Production" if is_prod else "Local/Dev")
