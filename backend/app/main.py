import os
import asyncio
import logging
from dotenv import load_dotenv
import inngest.fast_api
from contextlib import asynccontextmanager
from app.db import database
from app.inngest_client import inngest_client
from app.inngest_functions import process_business_card
from app.core.config import cors_allowed_origins, settings
from app.services.msg91 import close_msg91_client
from app.services.gemini_status import get_gemini_health_details
from app.services.ai_usage import start_usage_flusher, stop_usage_flusher
from app.api.routes import ai_usage as ai_usage_routes, auth, contacts, jobs
from fastapi import FastAPI, Response, status
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

# Must load environment variables BEFORE importing local app modules
_env_path = os.path.abspath(os.path.join(
    os.path.dirname(__file__), "..", ".env"))
if os.path.exists(_env_path):
    load_dotenv(_env_path, override=True)
else:
    load_dotenv(override=True)


logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(levelname)s - %(name)s - %(message)s"
)
logger = logging.getLogger(__name__)

# Silence noisy SDK logs (e.g. AFC info messages)
logging.getLogger("google_genai").setLevel(logging.WARNING)
logging.getLogger("google_genai.models").setLevel(logging.WARNING)


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Initializing Database...")
    await database.init_db()
    logger.info("Database initialized.")
    await start_usage_flusher()

    from app.services.cloud_clock import ensure_cloud_clock_synced
    await asyncio.to_thread(ensure_cloud_clock_synced, force=True)

    logger.info("Validating Gemini API key...")
    from app.services.logo_extractor import validate_gemini_key
    app.state.gemini_healthy = await validate_gemini_key()
    if not app.state.gemini_healthy:
        logger.critical(
            "GEMINI_API_KEY validation failed at startup — logo extraction will be degraded.")

    yield
    # Drain buffered AI usage before the connection goes away, or a restart
    # quietly loses the last few seconds of records.
    await stop_usage_flusher()
    logger.info("Closing Database...")
    await database.close_db()
    logger.info("Closing HTTP Clients...")
    await close_msg91_client()

app = FastAPI(
    title=settings.PROJECT_NAME,
    version="0.4.0",
    lifespan=lifespan,
    # Not served anywhere: the schema maps every endpoint, parameter and PII
    # field name. Routes are readable from the codebase instead. All three
    # must be None - /redoc and /openapi.json are separate routes.
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)

# Enable GZip compression for responses > 1KB (drastically reduces JSON payload size)
app.add_middleware(GZipMiddleware, minimum_size=1000)

app.add_middleware(
    CORSMiddleware,
    # Use exact origins in every environment: staging also uses credentialed
    # cookies. Localhost defaults and explicit LAN origins are supported by
    # cors_allowed_origins() / CORS_ALLOWED_ORIGINS without a catch-all regex.
    allow_origins=cors_allowed_origins(),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Idempotency-Key"],
)

# Static local uploads directory for local development image fallback
uploads_dir = os.path.join(os.path.dirname(__file__), "..", "uploads")
os.makedirs(uploads_dir, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=uploads_dir), name="uploads")


@app.get("/api/health")
async def general_health(response: Response):
    """
    Comprehensive system health check.
    Returns HTTP 200 if healthy, HTTP 503 if any critical or visual service is degraded.
    """
    gemini_details = get_gemini_health_details()
    degraded = gemini_details["degraded"]

    db_status = "connected" if database.is_db_connected() else "uninitialized"

    if degraded or db_status != "connected":
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE

    return {
        "status": "degraded" if degraded else "healthy",
        "database": db_status,
        "gemini": gemini_details,
    }


@app.get("/api/health/gemini")
async def gemini_health(response: Response):
    """
    Dedicated Gemini health endpoint for uptime and synthetic monitoring.
    Returns HTTP 200 when operational, HTTP 503 when degraded/failing.
    """
    details = get_gemini_health_details()
    if details["degraded"]:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    return details


# Canonical Application Routers (Single source of truth under /api/v1/*)
app.include_router(auth.router, prefix="/api/auth", tags=["auth"])
app.include_router(jobs.router, prefix="/api/v1/card-jobs", tags=["card-jobs"])
app.include_router(
    contacts.router, prefix="/api/v1/contacts", tags=["contacts"])
app.include_router(contacts.router, prefix="/api/contacts",
                   tags=["contacts-alias"])
app.include_router(ai_usage_routes.router,
                   prefix="/api/v1/ai-usage", tags=["ai-usage"])

# Serve Inngest Functions via FastAPI Endpoint (/api/inngest)
inngest.fast_api.serve(
    app,
    inngest_client,
    [process_business_card],
    serve_path="/api/inngest",
)
