import logging

logger = logging.getLogger(__name__)


async def send_verification_email(email: str, token: str) -> None:
    # In a real app, integrate SendGrid, SES, SMTP, etc.
    verification_link = f"http://localhost:5173/verify-email?token={token}"
    logger.info("=" * 40)
    logger.info(f"MOCK EMAIL SENT TO: {email}")
    logger.info(f"Subject: Verify your Visiting Card Extractor Account")
    logger.info(
        f"Body: Please verify your email by clicking: {verification_link}")
    logger.info("=" * 40)
