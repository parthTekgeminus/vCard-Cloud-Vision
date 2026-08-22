import os
from typing import Optional
from pydantic import BaseModel


class Settings(BaseModel):
    # App
    PROJECT_NAME: str = "Visiting Card Extractor"

    # MongoDB
    MONGODB_URI: str = os.environ.get(
        "MONGODB_URI", "mongodb://localhost:27017")
    MONGODB_DB_NAME: str = os.environ.get(
        "MONGODB_DB_NAME", "visiting_card_extractor")

    # Security
    SECRET_KEY: str = os.environ.get(
        "SECRET_KEY", "09d25e094faa6ca2556c818166b7a9563b93f7099f6f0f4caa6cf63b88e8d3e7")
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24 * 7  # 7 days

    # Optional External APIs
    GROQ_API_KEY: Optional[str] = os.environ.get("GROQ_API_KEY")
    ROBOFLOW_API_KEY: Optional[str] = os.environ.get("ROBOFLOW_API_KEY")
    GOOGLE_APPLICATION_CREDENTIALS: Optional[str] = os.environ.get("GOOGLE_APPLICATION_CREDENTIALS")


settings = Settings()
