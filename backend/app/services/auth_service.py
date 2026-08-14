from typing import Optional
from fastapi import HTTPException, status
from app.schemas.user import UserCreate
from app.repositories import user_repo
from app.core.security import get_password_hash, verify_password, create_access_token
from app.services.email_service import send_verification_email


async def register_user(user_data: UserCreate) -> dict:
    existing = await user_repo.get_user_by_email(user_data.email)
    if existing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="Email already registered")

    hashed_password = get_password_hash(user_data.password)
    user_doc = await user_repo.create_user({
        "email": user_data.email,
        "full_name": user_data.full_name,
        "hashed_password": hashed_password
    })

    # Generate verification token (can just be a JWT with a special subject)
    verification_token = create_access_token(
        subject=f"verify:{user_doc['id']}")
    await send_verification_email(user_doc["email"], verification_token)

    return user_doc


async def authenticate_user(email: str, password: str) -> dict:
    import logging
    logger = logging.getLogger(__name__)
    user = await user_repo.get_user_by_email(email)
    if not user:
        logger.error(f"authenticate_user: User not found for email: {email}")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid credentials")
    if not verify_password(password, user["hashed_password"]):
        logger.error(
            f"authenticate_user: Password verification failed for email: {email}")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid credentials")
    return user
