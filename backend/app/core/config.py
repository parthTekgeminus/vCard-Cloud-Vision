import os
from typing import Optional
from dotenv import load_dotenv
from pydantic import BaseModel

# Automatically load environment variables from backend/.env with override=True
_env_path = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".env"))
if os.path.exists(_env_path):
    load_dotenv(_env_path, override=True)
else:
    load_dotenv(override=True)


class Settings(BaseModel):
    # App
    PROJECT_NAME: str = "BizScan - Visiting Card Extractor"

    # MongoDB
    MONGODB_URI: str = os.environ.get(
        "MONGODB_URI", "mongodb://localhost:27017")
    MONGODB_DB_NAME: str = os.environ.get(
        "MONGODB_DB_NAME", "visiting_card_extractor")
    MONGODB_DELETED_URI: Optional[str] = os.environ.get(
        "MONGODB_DELETED_URI")
    MONGODB_DELETED_DB_NAME: str = os.environ.get(
        "MONGODB_DELETED_DB_NAME", "visiting_card_extractor_deleted")

    # Security & Long-Lived Auth (One-Time Login)
    DEV_AUTH_BYPASS: bool = os.environ.get(
        "DEV_AUTH_BYPASS", os.environ.get("TEST_AUTH_BYPASS", "false")
    ).lower() in ("true", "1", "yes")
    TEST_AUTH_BYPASS: bool = os.environ.get(
        "TEST_AUTH_BYPASS", "false"
    ).lower() in ("true", "1", "yes") or DEV_AUTH_BYPASS
    SECRET_KEY: str = os.environ.get(
        "SECRET_KEY", "09d25e094faa6ca2556c818166b7a9563b93f7099f6f0f4caa6cf63b88e8d3e7")
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24 * 365  # 365 days (1 year persistent session)

    # MSG91 WhatsApp OTP Configuration
    MSG91_AUTHKEY: Optional[str] = os.environ.get("MSG91_AUTHKEY")
    MSG91_BULK_ENDPOINT: str = os.environ.get(
        "MSG91_BULK_ENDPOINT", "https://api.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/bulk/")
    MSG91_INTEGRATED_NUMBER: Optional[str] = os.environ.get("MSG91_INTEGRATED_NUMBER")
    MSG91_OTP_NAMESPACE: Optional[str] = os.environ.get("MSG91_OTP_NAMESPACE")
    MSG91_TEMPLATE_NAME: str = os.environ.get("MSG91_TEMPLATE_NAME", "otp")
    DEV_FIXED_OTP: Optional[str] = os.environ.get(
        "DEV_FIXED_OTP", os.environ.get("TEST_FIXED_OTP", "123456")
    )
    SKIP_WHATSAPP_OTP: bool = os.environ.get(
        "SKIP_WHATSAPP_OTP", "false"
    ).lower() in ("true", "1", "yes")

    # Groq (extraction.py — ambiguous field resolution)
    GROQ_API_KEY: Optional[str] = os.environ.get("GROQ_API_KEY")
    GROQ_BASE_URL: str = os.environ.get(
        "GROQ_BASE_URL", "https://api.groq.com/openai/v1")
    GROQ_MODEL_ID: str = os.environ.get(
        "GROQ_MODEL_ID", "openai/gpt-oss-120b")
    GROQ_TIMEOUT_SECONDS: float = float(
        os.environ.get("GROQ_TIMEOUT_SECONDS", "20"))
    MAX_OCR_CHARS: int = int(os.environ.get("MAX_OCR_CHARS", "12000"))

    # Gemini (logo_extractor.py — logo bounding-box detection)
    GEMINI_API_KEY: Optional[str] = os.environ.get("GEMINI_API_KEY")
    GEMINI_LOGO_MODEL: str = os.environ.get(
        "GEMINI_LOGO_MODEL", "gemini-3.5-flash-lite")

    # Google Cloud Vision (vision_ocr.py — OCR + logo_detection)
    GOOGLE_APPLICATION_CREDENTIALS: Optional[str] = os.environ.get(
        "GOOGLE_APPLICATION_CREDENTIALS")

    # AWS S3 / CloudFront (storage_service.py — logo object storage)
    AWS_REGION: str = os.environ.get("AWS_REGION", "ap-south-1")
    LOGO_BUCKET_NAME: str = os.environ.get("LOGO_BUCKET_NAME", "")
    LOGO_CDN_DOMAIN: str = os.environ.get("LOGO_CDN_DOMAIN", "")
    
    # Leave unset on EC2 if an IAM role is attached to the instance (recommended)
    AWS_ACCESS_KEY_ID: Optional[str] = os.environ.get("AWS_ACCESS_KEY_ID")
    AWS_SECRET_ACCESS_KEY: Optional[str] = os.environ.get("AWS_SECRET_ACCESS_KEY")

    # Inngest Background Job Orchestration
    INNGEST_APP_ID: str = os.environ.get("INNGEST_APP_ID", "bizscan")
    INNGEST_EVENT_KEY: Optional[str] = (
        os.environ.get("INNGEST_EVENT_KEY").strip()
        if os.environ.get("INNGEST_EVENT_KEY") and not os.environ.get("INNGEST_EVENT_KEY").strip().startswith("#")
        else None
    )
    INNGEST_SIGNING_KEY: Optional[str] = (
        os.environ.get("INNGEST_SIGNING_KEY").strip()
        if os.environ.get("INNGEST_SIGNING_KEY") and not os.environ.get("INNGEST_SIGNING_KEY").strip().startswith("#")
        else None
    )
    INNGEST_IS_PRODUCTION: bool = os.environ.get("INNGEST_IS_PRODUCTION", "false").lower() == "true"
    INNGEST_CONCURRENCY_LIMIT: int = int(os.environ.get("INNGEST_CONCURRENCY_LIMIT", "2"))


settings = Settings()

