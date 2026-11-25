from fastapi import APIRouter, Depends, HTTPException, status, Response, Request
from typing import Any
from datetime import datetime, timezone

from app.core.security import create_access_token
from app.repositories import user_repo
from app.schemas.user import (
    SendOtpRequest,
    VerifyOtpRequest,
    AuthResponse,
    UserResponse,
    UserUpdate,
    CommunityExchangeRequest,
    CommunityExchangeResponse,
)
from app.services.community_bridge import (
    CommunityBridgeAuthError,
    CommunityBridgeConfigError,
    CommunityBridgeInactiveUserError,
    exchange_community_assertion,
)
from app.services.otp_service import generate_and_send_otp, verify_user_otp
from app.api.dependencies import get_current_active_user
from app.core.config import settings

router = APIRouter()

# Cookie max age: 365 days (in seconds)
COOKIE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60


@router.post("/send-otp")
async def send_otp(body: SendOtpRequest) -> Any:
    """
    Initiates WhatsApp OTP delivery via MSG91.
    Creates a server-side hashed challenge and returns an opaque challenge_id.
    """
    phone_clean = "".join(filter(str.isdigit, body.phone))
    if not phone_clean or len(phone_clean) < 7:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please provide a valid mobile number.",
        )

    result = await generate_and_send_otp(body.phone, body.country_code)
    if not result.get("success", False):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=result.get("message", "Failed to send WhatsApp OTP."),
        )

    return {
        "success": True,
        "message": result.get("message", "OTP sent successfully via WhatsApp."),
        "data": result.get("data", {}),
    }


@router.post("/verify-otp", response_model=AuthResponse)
async def verify_otp(body: VerifyOtpRequest, response: Response, request: Request) -> Any:
    """
    Verifies the OTP against the stored challenge.
    Derives verified phone identity, creates or loads user, sets persistent 1-year cookies,
    and returns long-lived JWT access token.
    """
    if not body.challenge_id or not body.otp:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="OTP and challenge_id are required for verification.",
        )

    verification = await verify_user_otp(body.challenge_id, body.otp)
    if not verification.get("ok", False):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=verification.get("reason", "Invalid or expired OTP."),
        )

    verified_phone = verification["phone"]
    user, is_new_user = await user_repo.find_or_create_user_by_phone(
        phone=verified_phone,
        full_name=body.full_name,
    )

    # Create long-lived access token (365 days persistent login)
    access_token = create_access_token(subject=user["id"])

    # Set persistent 1-year cookies so user never has to log in again
    is_secure = (
        request.url.scheme == "https"
        or request.headers.get("x-forwarded-proto") == "https"
    )
    response.set_cookie(
        key="access_token",
        value=access_token,
        max_age=COOKIE_MAX_AGE_SECONDS,
        httponly=True,
        samesite="none" if is_secure else "lax",
        secure=is_secure,
    )
    response.set_cookie(
        key="user_phone",
        value=user.get("phone", ""),
        max_age=COOKIE_MAX_AGE_SECONDS,
        httponly=False,
        samesite="none" if is_secure else "lax",
        secure=is_secure,
    )

    # Format created_at if str
    created_at = user.get("created_at")
    if isinstance(created_at, str):
        try:
            created_at = datetime.fromisoformat(created_at)
        except Exception:
            created_at = datetime.now(timezone.utc)

    user_resp = UserResponse(
        id=user["id"],
        phone=user.get("phone"),
        full_name=user.get("full_name"),
        is_active=user.get("is_active", True),
        is_verified=user.get("is_verified", True),
        created_at=created_at,
    )

    return AuthResponse(
        success=True,
        message="Logged in successfully via WhatsApp OTP.",
        access_token=access_token,
        token_type="bearer",
        user=user_resp,
        is_new_user=is_new_user,
    )


@router.post("/community/exchange", response_model=CommunityExchangeResponse)
async def community_exchange(body: CommunityExchangeRequest) -> Any:
    """
    Exchanges a short-lived CommunityGenAI HS256 bridge assertion for a
    15-minute BizScan access token.
    """
    try:
        return await exchange_community_assertion(body.assertion)
    except CommunityBridgeConfigError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except CommunityBridgeInactiveUserError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        ) from exc
    except CommunityBridgeAuthError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
        ) from exc


@router.get("/me", response_model=UserResponse)
async def read_users_me(current_user: dict = Depends(get_current_active_user)) -> Any:
    """Returns profile for currently authenticated user."""
    created_at = current_user.get("created_at")
    if isinstance(created_at, str):
        try:
            created_at = datetime.fromisoformat(created_at)
        except Exception:
            created_at = datetime.now(timezone.utc)

    return UserResponse(
        id=current_user["id"],
        phone=current_user.get("phone"),
        full_name=current_user.get("full_name"),
        is_active=current_user.get("is_active", True),
        is_verified=current_user.get("is_verified", True),
        created_at=created_at,
    )


@router.patch("/me", response_model=UserResponse)
async def update_users_me(
    updates: UserUpdate,
    current_user: dict = Depends(get_current_active_user)
) -> Any:
    """Updates profile for currently authenticated user."""
    update_data = updates.model_dump(exclude_unset=True)
    if not update_data:
        raise HTTPException(status_code=400, detail="No updates provided.")
    
    if current_user["id"] == "local-dev-user":
        from app.api.dependencies import MOCK_DEV_USER
        if "full_name" in update_data:
            MOCK_DEV_USER["full_name"] = update_data["full_name"]
        updated_user = MOCK_DEV_USER
    else:
        updated_user = await user_repo.update_user_profile(current_user["id"], update_data)
        if not updated_user:
            raise HTTPException(status_code=404, detail="User not found.")
    
    created_at = updated_user.get("created_at")
    if isinstance(created_at, str):
        try:
            created_at = datetime.fromisoformat(created_at)
        except Exception:
            created_at = datetime.now(timezone.utc)

    return UserResponse(
        id=updated_user["id"],
        phone=updated_user.get("phone"),
        full_name=updated_user.get("full_name"),
        is_active=updated_user.get("is_active", True),
        is_verified=updated_user.get("is_verified", True),
        created_at=created_at,
    )


@router.post("/logout")
async def logout(response: Response) -> Any:
    """Clears authentication cookies on logout."""
    response.delete_cookie("access_token")
    response.delete_cookie("user_phone")
    return {"success": True, "message": "Logged out successfully."}


@router.delete("/delete-account")
async def delete_account(
    response: Response,
    current_user: dict = Depends(get_current_active_user),
) -> Any:
    """
    Deletes the current user's active account.
    Per data retention requirements, all user data (user document, contacts, and card jobs)
    is moved/archived to the separate deleted MongoDB database before being removed
    from the active database.
    """
    user_id = current_user.get("id")
    if not user_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="User ID is missing.",
        )

    # If dev bypass mock user
    if user_id == "local-dev-user":
        response.delete_cookie("access_token")
        response.delete_cookie("user_phone")
        return {
            "success": True,
            "message": "Dev mock user account reset successfully.",
            "data": {"archived": False, "is_dev": True},
        }

    result = await user_repo.archive_and_delete_user(user_id)
    if not result.get("success", False):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=result.get("message", "User account could not be found or deleted."),
        )

    # Clear authentication cookies so the session is terminated
    response.delete_cookie("access_token")
    response.delete_cookie("user_phone")

    return {
        "success": True,
        "message": "Account successfully deleted and safely archived.",
        "data": result,
    }
