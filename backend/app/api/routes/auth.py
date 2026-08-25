from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import OAuth2PasswordRequestForm
from typing import Any

from app.core.security import verify_password, get_password_hash, create_access_token, verify_token
from app.repositories import user_repo
from app.schemas.user import UserCreate, UserResponse, Token, ForgotPasswordRequest, ResetPasswordRequest
from app.api.dependencies import get_current_active_user
from app.services.email_service import send_verification_email, send_password_reset_email
from pydantic import BaseModel
import random
import string
from datetime import datetime, timezone, timedelta

router = APIRouter()


class PasswordUpdate(BaseModel):
    old_password: str
    new_password: str


class VerifyRequest(BaseModel):
    token: str


@router.post("/register", response_model=UserResponse, status_code=status.HTTP_201_CREATED)
async def register_user(user_in: UserCreate) -> Any:
    user = await user_repo.get_user_by_email(user_in.email)
    if user:
        raise HTTPException(
            status_code=400,
            detail="The user with this email already exists in the system.",
        )
    hashed_password = get_password_hash(user_in.password)
    user_data = {
        "email": user_in.email,
        "hashed_password": hashed_password,
        "full_name": user_in.full_name
    }
    user = await user_repo.create_user(user_data)

    # Send verification email
    verification_token = create_access_token(subject=f"verify:{user['id']}")
    await send_verification_email(user["email"], verification_token)

    return user


@router.post("/verify")
async def verify_email(body: VerifyRequest) -> Any:
    sub = verify_token(body.token)
    if not sub or not sub.startswith("verify:"):
        raise HTTPException(
            status_code=400, detail="Invalid or expired verification token."
        )
    
    user_id = sub.split("verify:")[1]
    user = await user_repo.get_user_by_id(user_id)
    if not user:
        raise HTTPException(status_code=400, detail="User not found.")
    
    if user.get("is_verified"):
        return {"message": "Email is already verified."}
        
    await user_repo.verify_user(user_id)
    return {"message": "Email successfully verified."}


@router.post("/login", response_model=Token)
async def login_access_token(form_data: OAuth2PasswordRequestForm = Depends()) -> Any:
    user = await user_repo.get_user_by_email(form_data.username)
    if not user:
        raise HTTPException(
            status_code=400, detail="Incorrect email or password")
    if not verify_password(form_data.password, user["hashed_password"]):
        raise HTTPException(
            status_code=400, detail="Incorrect email or password")
            
    if not user.get("is_verified", False):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, 
            detail="Please verify your email address before logging in."
        )

    access_token = create_access_token(subject=user["id"])
    return {"access_token": access_token, "token_type": "bearer"}


@router.get("/me", response_model=UserResponse)
async def read_users_me(current_user: dict = Depends(get_current_active_user)) -> Any:
    return current_user


@router.put("/update-password")
async def update_password(
    body: PasswordUpdate,
    current_user: dict = Depends(get_current_active_user)
) -> Any:
    if not verify_password(body.old_password, current_user["hashed_password"]):
        raise HTTPException(status_code=400, detail="Incorrect password")

    new_hashed_password = get_password_hash(body.new_password)
    await user_repo.update_user_password(current_user["id"], new_hashed_password)
    return {"message": "Password updated successfully"}


@router.delete("/delete-account")
async def delete_account(current_user: dict = Depends(get_current_active_user)) -> Any:
    await user_repo.delete_user(current_user["id"])
    return {"message": "User deleted successfully"}


@router.post("/forgot-password")
async def forgot_password(body: ForgotPasswordRequest) -> Any:
    user = await user_repo.get_user_by_email(body.email)
    if not user:
        # We don't want to leak if an email is registered or not, so just return success
        return {"message": "If that email is registered, you will receive an OTP shortly."}
    
    otp = ''.join(random.choices(string.digits, k=6))
    expires_at = datetime.now(timezone.utc) + timedelta(minutes=10)
    
    await user_repo.set_password_reset_otp(body.email, otp, expires_at)
    await send_password_reset_email(body.email, otp)
    
    return {"message": "If that email is registered, you will receive an OTP shortly."}


@router.post("/reset-password")
async def reset_password(body: ResetPasswordRequest) -> Any:
    user = await user_repo.get_user_by_email(body.email)
    if not user:
        raise HTTPException(status_code=400, detail="Invalid request")
    
    reset_otp = user.get("reset_otp")
    reset_otp_expires_at = user.get("reset_otp_expires_at")
    
    if not reset_otp or reset_otp != body.otp:
        raise HTTPException(status_code=400, detail="Invalid OTP")
        
    if not reset_otp_expires_at:
        raise HTTPException(status_code=400, detail="Invalid OTP")
        
    expires_at = datetime.fromisoformat(reset_otp_expires_at)
    if datetime.now(timezone.utc) > expires_at:
        raise HTTPException(status_code=400, detail="OTP has expired")
        
    new_hashed_password = get_password_hash(body.new_password)
    await user_repo.update_user_password(user["id"], new_hashed_password)
    await user_repo.clear_password_reset_otp(body.email)
    
    return {"message": "Password reset successfully"}
