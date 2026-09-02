from pydantic import BaseModel, EmailStr
from typing import Optional
from datetime import datetime


class UserBase(BaseModel):
    phone: Optional[str] = None
    email: Optional[str] = None
    full_name: Optional[str] = None


class UserUpdate(BaseModel):
    full_name: Optional[str] = None
    email: Optional[str] = None



class UserResponse(UserBase):
    id: str
    is_active: bool = True
    is_verified: bool = True
    created_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class SendOtpRequest(BaseModel):
    phone: str
    country_code: str = "+91"


class VerifyOtpRequest(BaseModel):
    challenge_id: str
    otp: str
    full_name: Optional[str] = None


class Token(BaseModel):
    access_token: str
    token_type: str = "bearer"


class AuthResponse(BaseModel):
    success: bool = True
    message: str = "Authenticated successfully"
    access_token: str
    token_type: str = "bearer"
    user: UserResponse
    is_new_user: bool = False


class TokenPayload(BaseModel):
    sub: Optional[str] = None
