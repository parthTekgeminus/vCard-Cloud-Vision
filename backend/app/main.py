import os
import logging
from contextlib import asynccontextmanager
from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

# Must load environment variables BEFORE importing local app modules
_env_path = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".env"))
if os.path.exists(_env_path):
    load_dotenv(_env_path, override=True)
else:
    load_dotenv(override=True)

from app.core.config import settings
from app.api.routes import auth, contacts, jobs
from app.db import database
from app.inngest_client import inngest_client
from app.inngest_functions import process_business_card
import inngest.fast_api

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(levelname)s - %(name)s - %(message)s"
)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Initializing Database...")
    await database.init_db()
    logger.info("Database initialized.")
    yield
    logger.info("Closing Database...")
    await database.close_db()


app = FastAPI(
    title=settings.PROJECT_NAME,
    version="0.4.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "https://bizscan.jsgbiznetwork.com",
        "https://bizscan-api.jsgbiznetwork.com",
        "https://vcard.jsgbiznetwork.com",
        "https://vcard-api.jsgbiznetwork.com",
        "https://test.jsgbiznetwork.com",
        "https://api-test.jsgbiznetwork.com",
        "http://localhost:5173",
        "http://localhost:3000",
        "http://127.0.0.1:5173",
        "http://127.0.0.1:3000",
    ],
    allow_origin_regex=r"^https?://.*",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Static local uploads directory for local development image fallback
uploads_dir = os.path.join(os.path.dirname(__file__), "..", "uploads")
os.makedirs(uploads_dir, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=uploads_dir), name="uploads")

# Application Routers
app.include_router(auth.router, prefix="/api/auth", tags=["auth"])
app.include_router(jobs.router, prefix="/api/v1/card-jobs", tags=["card-jobs"])
app.include_router(contacts.router, prefix="/api/v1/contacts", tags=["contacts"])

# Serve Inngest Functions via FastAPI Endpoint (/api/inngest)
inngest.fast_api.serve(
    app,
    inngest_client,
    [process_business_card],
    serve_path="/api/inngest",
)
