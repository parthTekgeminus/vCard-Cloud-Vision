import os
import logging
from contextlib import asynccontextmanager
from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

# Must load environment variables BEFORE importing local app modules
load_dotenv(os.path.join(os.path.dirname(__file__), "..", ".env"))

from app.core.config import settings
from app.api.routes import auth, contacts, jobs
from app.db import database


logging.basicConfig(level=logging.INFO,
                    format="%(asctime)s - %(levelname)s - %(name)s - %(message)s")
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
    version="0.3.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router, prefix="/api/auth", tags=["auth"])
app.include_router(jobs.router, prefix="/api/v1/card-jobs", tags=["card-jobs"])
app.include_router(
    contacts.router, prefix="/api/v1/contacts", tags=["contacts"])

import inngest.fast_api
from app.services.inngest_client import inngest_client
from app.services.inngest_functions import process_card_job
inngest.fast_api.serve(app, inngest_client, [process_card_job])
