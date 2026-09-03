from fastapi import Depends, HTTPException, status, Request
from fastapi.security import OAuth2PasswordBearer
from typing import Optional
from app.core.security import verify_token
from app.repositories import user_repo
from app.core.config import settings

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="api/auth/verify-otp", auto_error=False)


MOCK_DEV_USER = {
    "id": "local-dev-user",
    "phone": "919876543210",
    "email": "dev@bizscan.jsgbiznetwork.com",
    "full_name": "Local Dev User",
    "is_active": True,
    "is_verified": True,
}


async def get_current_user(
    request: Request,
    bearer_token: Optional[str] = Depends(oauth2_scheme),
) -> dict:
    # Check Bearer token first, then fallback to HTTP-only persistent cookie
    token = bearer_token or request.cookies.get("access_token")
    if not token:
        if settings.DEV_AUTH_BYPASS:
            return MOCK_DEV_USER
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Not authenticated",
            headers={"WWW-Authenticate": "Bearer"},
        )

    user_id = verify_token(token)
    if user_id is None:
        if settings.DEV_AUTH_BYPASS:
            return MOCK_DEV_USER
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token",
            headers={"WWW-Authenticate": "Bearer"},
        )

    user = await user_repo.get_user_by_id(user_id)
    if user is None:
        if settings.DEV_AUTH_BYPASS or user_id == "local-dev-user":
            return MOCK_DEV_USER
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User not found",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user


async def get_current_active_user(current_user: dict = Depends(get_current_user)) -> dict:
    if not current_user.get("is_active", True):
        raise HTTPException(status_code=400, detail="Inactive user")
    return current_user