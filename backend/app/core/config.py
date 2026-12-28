import os
from typing import Optional
from dotenv import load_dotenv
from pydantic import BaseModel, Field

# Automatically load environment variables from backend/.env with override=True
_env_path = os.path.abspath(os.path.join(
    os.path.dirname(__file__), "..", "..", ".env"))
if os.path.exists(_env_path):
    load_dotenv(_env_path, override=True)
else:
    load_dotenv(override=True)


def _parse_optional_float(raw: Optional[str]) -> Optional[float]:
    if not raw:
        return None
    cleaned = raw.strip()
    if not cleaned or cleaned.startswith("#"):
        return None
    return float(cleaned)


class Settings(BaseModel):
    # App
    PROJECT_NAME: str = "BizScan - Visiting Card Extractor"

    # Which deployment this process is. Drives the AI credential set that gets
    # picked below and is stamped onto every ai_usage record, so usage from
    # staging never gets read as production spend.
    ENVIRONMENT: str = os.environ.get(
        "ENVIRONMENT", "development").strip().lower()

    # MongoDB
    MONGODB_URI: str = os.environ.get(
        "MONGODB_URI", "mongodb://localhost:27017")
    MONGODB_DB_NAME: str = os.environ.get(
        "MONGODB_DB_NAME", "visiting_card_extractor")
    MONGODB_DELETED_URI: Optional[str] = os.environ.get(
        "MONGODB_DELETED_URI")
    MONGODB_DELETED_DB_NAME: str = os.environ.get(
        "MONGODB_DELETED_DB_NAME", "visiting_card_extractor_deleted")

    # Wrong-environment database guard. When set, the name of the database the
    # driver actually connected to must equal this or the process refuses to
    # start. A mis-set MONGODB_URI is otherwise silent: staging happily writes
    # real customer records and nothing in the logs says so.
    # Unset is a deliberate no-op for local dev; set it in every DEPLOYED env.
    EXPECTED_DB_NAME: Optional[str] = os.environ.get(
        "EXPECTED_DB_NAME") or None
    EXPECTED_DELETED_DB_NAME: Optional[str] = os.environ.get(
        "EXPECTED_DELETED_DB_NAME") or None
    # Guards the *cluster* as well as the database name. During the move off the
    # old private Atlas account both clusters hold a database with the same
    # name, so a stale .env would connect cleanly and write to the abandoned
    # copy with nothing in the logs to say so. Substring match on the host
    # portion of the URI, e.g. "bizscan.xxxxx.mongodb.net".
    EXPECTED_DB_HOST: Optional[str] = os.environ.get(
        "EXPECTED_DB_HOST") or None

    ENVIRONMENT: str = os.environ.get("ENVIRONMENT", "development")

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
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24 * \
        365  # 365 days (1 year persistent session)

    # MSG91 WhatsApp OTP Configuration
    MSG91_AUTHKEY: Optional[str] = None
    MSG91_BULK_ENDPOINT: str = "https://api.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/bulk/"
    MSG91_INTEGRATED_NUMBER: Optional[str] = None
    MSG91_OTP_NAMESPACE: Optional[str] = None
    MSG91_TEMPLATE_NAME: str = "otp"
    DEV_FIXED_OTP: Optional[str] = None
    SKIP_WHATSAPP_OTP: bool = False

    def __init__(self, **values):
        env = values.get("ENVIRONMENT", os.environ.get(
            "ENVIRONMENT", "development")).lower()
        is_prod = (env == "production")

        raw_dev_bypass = values.get(
            "DEV_AUTH_BYPASS",
            os.environ.get("DEV_AUTH_BYPASS", os.environ.get(
                "TEST_AUTH_BYPASS", "false"))
        )
        dev_bypass = (
            raw_dev_bypass.lower() in ("true", "1", "yes")
            if isinstance(raw_dev_bypass, str)
            else bool(raw_dev_bypass)
        )

        raw_test_bypass = values.get(
            "TEST_AUTH_BYPASS", os.environ.get("TEST_AUTH_BYPASS", "false"))
        test_bypass = (
            raw_test_bypass.lower() in ("true", "1", "yes") or dev_bypass
            if isinstance(raw_test_bypass, str)
            else bool(raw_test_bypass)
        )

        raw_skip_otp = values.get(
            "SKIP_WHATSAPP_OTP", os.environ.get("SKIP_WHATSAPP_OTP", "false"))
        skip_otp = (
            raw_skip_otp.lower() in ("true", "1", "yes")
            if isinstance(raw_skip_otp, str)
            else bool(raw_skip_otp)
        )

        raw_fixed_otp = values.get(
            "DEV_FIXED_OTP",
            os.environ.get("DEV_FIXED_OTP") or os.environ.get("TEST_FIXED_OTP")
        )

        data = {
            "ENVIRONMENT": env,
            "DEV_AUTH_BYPASS": False if is_prod else dev_bypass,
            "TEST_AUTH_BYPASS": False if is_prod else test_bypass,
            "SKIP_WHATSAPP_OTP": False if is_prod else skip_otp,
            "DEV_FIXED_OTP": None if is_prod else raw_fixed_otp,
            "SECRET_KEY": values.get("SECRET_KEY", os.environ.get("SECRET_KEY", "09d25e094faa6ca2556c818166b7a9563b93f7099f6f0f4caa6cf63b88e8d3e7")),
            "MSG91_AUTHKEY": values.get("MSG91_AUTHKEY", os.environ.get("MSG91_AUTHKEY")),
            "MSG91_BULK_ENDPOINT": values.get("MSG91_BULK_ENDPOINT", os.environ.get("MSG91_BULK_ENDPOINT", "https://api.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/bulk/")),
            "MSG91_INTEGRATED_NUMBER": values.get("MSG91_INTEGRATED_NUMBER", os.environ.get("MSG91_INTEGRATED_NUMBER")),
            "MSG91_OTP_NAMESPACE": values.get("MSG91_OTP_NAMESPACE", os.environ.get("MSG91_OTP_NAMESPACE")),
            "MSG91_TEMPLATE_NAME": values.get("MSG91_TEMPLATE_NAME", os.environ.get("MSG91_TEMPLATE_NAME", "otp")),
            "MONGODB_URI": values.get("MONGODB_URI", os.environ.get("MONGODB_URI", "mongodb://localhost:27017")),
            "MONGODB_DB_NAME": values.get("MONGODB_DB_NAME", os.environ.get("MONGODB_DB_NAME", "visiting_card_extractor")),
            "MONGODB_DELETED_URI": values.get("MONGODB_DELETED_URI", os.environ.get("MONGODB_DELETED_URI")),
            "MONGODB_DELETED_DB_NAME": values.get("MONGODB_DELETED_DB_NAME", os.environ.get("MONGODB_DELETED_DB_NAME", "visiting_card_extractor_deleted")),
            "GROQ_API_KEY": values.get("GROQ_API_KEY", os.environ.get("GROQ_API_KEY")),
            "GROQ_BASE_URL": values.get("GROQ_BASE_URL", os.environ.get("GROQ_BASE_URL", "https://api.groq.com/openai/v1")),
            "GROQ_MODEL_ID": values.get("GROQ_MODEL_ID", os.environ.get("GROQ_MODEL_ID", "openai/gpt-oss-120b")),
            "GROQ_VISION_MODEL": str(values.get("GROQ_VISION_MODEL", os.environ.get("GROQ_VISION_MODEL", "qwen/qwen3.8-27b"))).strip(),
            "GROQ_TIMEOUT_SECONDS": float(values.get("GROQ_TIMEOUT_SECONDS", os.environ.get("GROQ_TIMEOUT_SECONDS", "20"))),
            "MAX_OCR_CHARS": int(values.get("MAX_OCR_CHARS", os.environ.get("MAX_OCR_CHARS", "12000"))),
            "GEMINI_API_KEY": values.get("GEMINI_API_KEY", os.environ.get("GEMINI_API_KEY")),
            "GEMINI_LOGO_MODEL": values.get("GEMINI_LOGO_MODEL", os.environ.get("GEMINI_LOGO_MODEL", "gemini-3.5-flash-lite")),
            "EXTRACTOR_MODE": str(values.get("EXTRACTOR_MODE", os.environ.get("EXTRACTOR_MODE", "gemini"))).strip().lower(),
            "GEMINI_EXTRACT_MODEL": values.get("GEMINI_EXTRACT_MODEL", os.environ.get("GEMINI_EXTRACT_MODEL", "")),
            "GEMINI_EXTRACT_TIMEOUT_SECONDS": float(values.get("GEMINI_EXTRACT_TIMEOUT_SECONDS", os.environ.get("GEMINI_EXTRACT_TIMEOUT_SECONDS", "15"))),
            "GEMINI_VALIDATE_TIMEOUT_SECONDS": float(values.get("GEMINI_VALIDATE_TIMEOUT_SECONDS", os.environ.get("GEMINI_VALIDATE_TIMEOUT_SECONDS", "8"))),
            "GEMINI_TIMEOUT_SECONDS": float(values.get("GEMINI_TIMEOUT_SECONDS", os.environ.get("GEMINI_TIMEOUT_SECONDS", "20"))),
            "VISION_TIMEOUT_SECONDS": float(values.get("VISION_TIMEOUT_SECONDS", os.environ.get("VISION_TIMEOUT_SECONDS", "20"))),
            "GOOGLE_APPLICATION_CREDENTIALS": values.get("GOOGLE_APPLICATION_CREDENTIALS", os.environ.get("GOOGLE_APPLICATION_CREDENTIALS")),
            "AWS_REGION": values.get("AWS_REGION", os.environ.get("AWS_REGION", "ap-south-1")),
            "LOGO_BUCKET_NAME": values.get("LOGO_BUCKET_NAME", os.environ.get("LOGO_BUCKET_NAME", "")),
            "LOGO_CDN_DOMAIN": values.get("LOGO_CDN_DOMAIN", os.environ.get("LOGO_CDN_DOMAIN", "")),
            "AWS_ACCESS_KEY_ID": values.get("AWS_ACCESS_KEY_ID", os.environ.get("AWS_ACCESS_KEY_ID")),
            "AWS_SECRET_ACCESS_KEY": values.get("AWS_SECRET_ACCESS_KEY", os.environ.get("AWS_SECRET_ACCESS_KEY")),
            "INNGEST_APP_ID": values.get("INNGEST_APP_ID", os.environ.get("INNGEST_APP_ID", "bizscan")),
            "INNGEST_IS_PRODUCTION": bool(values.get("INNGEST_IS_PRODUCTION", os.environ.get("INNGEST_IS_PRODUCTION", "false").lower() == "true")),
            "INNGEST_CONCURRENCY_LIMIT": int(values.get("INNGEST_CONCURRENCY_LIMIT", os.environ.get("INNGEST_CONCURRENCY_LIMIT", "2"))),
            "CORS_ALLOWED_ORIGINS": values.get("CORS_ALLOWED_ORIGINS", os.environ.get("CORS_ALLOWED_ORIGINS", "")),
        }
        event_key = values.get("INNGEST_EVENT_KEY",
                               os.environ.get("INNGEST_EVENT_KEY"))
        data["INNGEST_EVENT_KEY"] = event_key.strip(
        ) if event_key and not event_key.strip().startswith("#") else None
        signing_key = values.get(
            "INNGEST_SIGNING_KEY", os.environ.get("INNGEST_SIGNING_KEY"))
        data["INNGEST_SIGNING_KEY"] = signing_key.strip(
        ) if signing_key and not signing_key.strip().startswith("#") else None
        for bridge_key in (
            "COMMUNITY_BRIDGE_ISSUER",
            "COMMUNITY_BRIDGE_AUDIENCE",
            "COMMUNITY_BRIDGE_SECRET",
        ):
            raw_val = values.get(bridge_key, os.environ.get(bridge_key))
            data[bridge_key] = raw_val.strip() if isinstance(
                raw_val, str) and raw_val.strip() else None

        super().__init__(**data)

    # Groq (extraction.py — ambiguous field resolution)
    GROQ_API_KEY: Optional[str] = os.environ.get("GROQ_API_KEY")
    GROQ_BASE_URL: str = os.environ.get(
        "GROQ_BASE_URL", "https://api.groq.com/openai/v1")
    GROQ_MODEL_ID: str = os.environ.get(
        "GROQ_MODEL_ID", "openai/gpt-oss-120b")
    GROQ_VISION_MODEL: str = os.environ.get(
        "GROQ_VISION_MODEL", "qwen/qwen3.8-27b"
    ).strip()
    GROQ_TIMEOUT_SECONDS: float = float(
        os.environ.get("GROQ_TIMEOUT_SECONDS", "20"))
    # gpt-oss reasoning budget sent to Groq: "low" | "medium" | "high".
    # Empty = parameter not sent (Groq's default behaviour).
    GROQ_REASONING_EFFORT: str = os.environ.get(
        "GROQ_REASONING_EFFORT", "").strip().lower()
    MAX_OCR_CHARS: int = int(os.environ.get("MAX_OCR_CHARS", "12000"))

    GEMINI_API_KEY: Optional[str] = os.environ.get("GEMINI_API_KEY")
    GEMINI_LOGO_MODEL: str = os.environ.get(
        "GEMINI_LOGO_MODEL", "gemini-3.5-flash-lite")

    # "gemini" (default): one image + OCR text call does the card check, field extraction
    # and logo box; Groq (text extraction + vision check) is the fallback. "groq": Groq only.
    EXTRACTOR_MODE: str = os.environ.get(
        "EXTRACTOR_MODE", "gemini").strip().lower()

    # Empty = resuse GEMINI_LOGO_MODEL
    GEMINI_EXTRACT_MODEL: str = os.environ.get("GEMINI_EXTRACT_MODEL", "")
    GEMINI_EXTRACT_TIMEOUT_SECONDS: float = float(
        os.environ.get("GEMINI_EXTRACT_TIMEOUT_SECONDS", "15"))
    GEMINI_VALIDATE_TIMEOUT_SECONDS: float = float(
        os.environ.get("GEMINI_VALIDATE_TIMEOUT_SECONDS", "8"))
    # Longest side of each card image sent to the image + OCR text extraction call.
    # 1536 px keeps small print (phones, emails) legible to the model; larger adds tokens.
    GEMINI_EXTRACT_IMAGE_MAX_SIDE: int = int(
        os.environ.get("GEMINI_EXTRACT_IMAGE_MAX_SIDE", "1536"))

    # Bound model/RPC calls so a stalled provider cannot hold a scan indefinitely.
    GEMINI_TIMEOUT_SECONDS: float = Field(default=20.0, gt=0)
    VISION_TIMEOUT_SECONDS: float = Field(default=20.0, gt=0)

    # Google Cloud Vision (vision_ocr.py — OCR + logo_detection)
    GOOGLE_APPLICATION_CREDENTIALS: Optional[str] = os.environ.get(
        "GOOGLE_APPLICATION_CREDENTIALS")

    # AWS S3 / CloudFront (storage_service.py — logo object storage)
    AWS_REGION: str = os.environ.get("AWS_REGION", "ap-south-1")
    LOGO_BUCKET_NAME: str = os.environ.get("LOGO_BUCKET_NAME", "")
    LOGO_CDN_DOMAIN: str = os.environ.get("LOGO_CDN_DOMAIN", "")

    # Leave unset on EC2 if an IAM role is attached to the instance (recommended)
    AWS_ACCESS_KEY_ID: Optional[str] = os.environ.get("AWS_ACCESS_KEY_ID")
    AWS_SECRET_ACCESS_KEY: Optional[str] = os.environ.get(
        "AWS_SECRET_ACCESS_KEY")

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
    INNGEST_IS_PRODUCTION: bool = os.environ.get(
        "INNGEST_IS_PRODUCTION", "false").lower() == "true"
    INNGEST_CONCURRENCY_LIMIT: int = int(
        os.environ.get("INNGEST_CONCURRENCY_LIMIT", "2"))

    # AI usage logging (app/services/ai_usage.py -> the `ai_usage` collection).
    # Answers "who is using the AI, on which model, and how much".
    AI_USAGE_LOGGING_ENABLED: bool = os.environ.get(
        "AI_USAGE_LOGGING_ENABLED", "true").lower() in ("true", "1", "yes")
    # Records are buffered in memory and flushed by a background task so a Mongo
    # hiccup slows nothing down and never fails a scan.
    AI_USAGE_FLUSH_SECONDS: float = float(
        os.environ.get("AI_USAGE_FLUSH_SECONDS", "5"))
    AI_USAGE_BUFFER_MAX: int = int(
        os.environ.get("AI_USAGE_BUFFER_MAX", "5000"))
    # TTL on the collection. 0 disables expiry (keep forever).
    AI_USAGE_RETENTION_DAYS: int = int(
        os.environ.get("AI_USAGE_RETENTION_DAYS", "90"))
    # JSON overriding the built-in per-model rates in app/services/ai_pricing.py.
    # Shape: {"groq":{"openai/gpt-oss-120b":{"input_per_million":0.15,...}}}
    AI_PRICING_JSON: Optional[str] = os.environ.get("AI_PRICING_JSON")

    # Comma-separated phone numbers (as stored on the user: digits, country code
    # first, no "+") allowed to read /api/v1/ai-usage. Empty means nobody can,
    # which is the correct default for a route that exposes every user's activity.
    ADMIN_PHONES: str = os.environ.get("ADMIN_PHONES", "")

    # Browser origins allowed to make credentialed requests. Comma-separated;
    # empty falls back to the defaults resolved in cors_allowed_origins().
    CORS_ALLOWED_ORIGINS: str = os.environ.get("CORS_ALLOWED_ORIGINS", "")

    # CommunityGenAI -> BizScan short-lived JWT assertion exchange
    COMMUNITY_BRIDGE_ISSUER: Optional[str] = os.environ.get(
        "COMMUNITY_BRIDGE_ISSUER") or None
    COMMUNITY_BRIDGE_AUDIENCE: Optional[str] = os.environ.get(
        "COMMUNITY_BRIDGE_AUDIENCE") or None
    COMMUNITY_BRIDGE_SECRET: Optional[str] = os.environ.get(
        "COMMUNITY_BRIDGE_SECRET") or None

    # External cloud clock-skew compensation (for hosts without NTP where OS
    # time cannot be stepped backward). Adjusts google-auth & botocore UTC
    # signing timestamps in-process when host drift >= 60s vs HTTPS Date headers.
    CLOUD_CLOCK_SYNC_ENABLED: bool = os.environ.get(
        "CLOUD_CLOCK_SYNC_ENABLED", "true"
    ).lower() in ("true", "1", "yes")
    CLOUD_CLOCK_OFFSET_SECONDS: Optional[float] = _parse_optional_float(
        os.environ.get("CLOUD_CLOCK_OFFSET_SECONDS")
    )


settings = Settings()


# Origins of the deployed frontends. The API hostnames are deliberately
# absent: an origin here is a page making requests, and nothing is served from
# the API hosts.
_FRONTEND_ORIGINS = (
    "https://bizscan.com",
    "https://bizscan-test.com",
)

_LOCAL_DEV_ORIGINS = (
    "http://localhost:5173",
    "http://localhost:3000",
    "http://127.0.0.1:5173",
    "http://127.0.0.1:3000",
)


def cors_allowed_origins() -> list[str]:
    """
    The exact list of origins allowed to send credentialed requests.

    There is no wildcard and no regex. Until 2026-09-07 this API set
    `allow_origin_regex=r"^https?://.*"` alongside `allow_credentials=True`,
    which made the explicit list dead code and let *any* website read a logged
    in user's contacts: the auth cookie is SameSite=None with a 365-day
    lifetime, so a browser sends it cross-site, and the response was readable
    because the origin was reflected back.

    Localhost is excluded in production on purpose. A page served from
    127.0.0.1 is not part of the deployed product, and allowing it there means
    any locally-running process can reach production with a user's cookies.
    """
    configured = [o.strip()
                  for o in settings.CORS_ALLOWED_ORIGINS.split(",") if o.strip()]
    if configured:
        return configured

    origins = list(_FRONTEND_ORIGINS)
    if settings.ENVIRONMENT != "production":
        origins.extend(_LOCAL_DEV_ORIGINS)
    return origins
