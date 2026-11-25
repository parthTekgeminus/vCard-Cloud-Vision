"""
Pydantic models mirroring the contact schema in PRD Section 11.
This is the single source of truth for the shape of a "draft contact".
Keep the frontend TypeScript types (frontend/src/types.ts) in sync with this file.
"""
from __future__ import annotations
from typing import List, Optional, Literal
from pydantic import BaseModel, Field, ConfigDict, field_validator
import uuid
import re
from datetime import datetime, timezone

ConfidenceLevel = Literal["high", "medium", "low"]


def confidence_level(score: float) -> ConfidenceLevel:
    """Maps a numeric confidence score to a review-state bucket (PRD 14.1)."""
    if score >= 0.85:
        return "high"
    if score >= 0.55:
        return "medium"
    return "low"


class FieldMeta(BaseModel):
    """Common confidence + provenance wrapper reused by most fields."""
    confidence: float = 0.0
    level: ConfidenceLevel = "low"
    source: Literal["deterministic", "llm", "user"] = "deterministic"


class Person(FieldMeta):
    display_name: Optional[str] = None
    given_name: Optional[str] = None
    middle_name: Optional[str] = None
    family_name: Optional[str] = None
    honorific: Optional[str] = None
    suffix: Optional[str] = None


class Organization(FieldMeta):
    name: Optional[str] = None
    department: Optional[str] = None
    job_title: Optional[str] = None
    category: Optional[str] = None
    sub_category: Optional[str] = None


class Phone(FieldMeta):
    raw: Optional[str] = None
    normalized: Optional[str] = None
    label: Optional[str] = None  # mobile / office / fax


class Email(FieldMeta):
    value: Optional[str] = None
    label: Optional[str] = None


class Website(FieldMeta):
    raw: Optional[str] = None
    normalized: Optional[str] = None


class Address(FieldMeta):
    label: Optional[str] = None
    display_lines: List[str] = Field(default_factory=list)
    street: Optional[str] = None
    street2: Optional[str] = None
    locality: Optional[str] = None
    region: Optional[str] = None
    postal_code: Optional[str] = None
    country: Optional[str] = None


class ExtraField(FieldMeta):
    """A dynamically-detected non-standard field (blood group, tagline, etc.)."""
    value: str


class Source(BaseModel):
    raw_ocr_text: Optional[str] = None
    front_image_url: Optional[str] = None
    front_image_storage_key: Optional[str] = None
    back_image_url: Optional[str] = None
    back_image_storage_key: Optional[str] = None
    bounding_boxes: List[dict] = Field(default_factory=list)
    back_bounding_boxes: List[dict] = Field(default_factory=list)


class ProcessingMeta(BaseModel):
    ocr_provider: str = "cloud_vision"
    extractor_provider: str = "groq"
    pipeline_version: str = "0.1.0"


JobStatus = Literal[
    "draft",
    "queued",
    "uploaded",
    "quality_check",
    "cropping",
    "ocr_processing",
    "extracting",
    "review_required",
    "approved",
    "completed",
    "failed",
]


class DraftContact(BaseModel):
    """The structured, editable draft shown in the review form (PRD 11)."""
    person: Person = Field(
        default_factory=lambda: Person(source="deterministic"))
    organization: Organization = Field(
        default_factory=lambda: Organization(source="deterministic"))
    phones: List[Phone] = Field(default_factory=list)
    emails: List[Email] = Field(default_factory=list)
    websites: List[Website] = Field(default_factory=list)
    addresses: List[Address] = Field(default_factory=list)
    extra_fields: dict[str, ExtraField] = Field(default_factory=dict)
    logo_url: Optional[str] = None
    logo_storage_key: Optional[str] = None  # e.g. "logos/<contact_id>/logo_8f32a1.png"
    is_starred: bool = False
    source: Source = Field(default_factory=Source)
    processing: ProcessingMeta = Field(default_factory=ProcessingMeta)


class Warning(BaseModel):
    code: str
    field: str
    message: str = ""


class CardJob(BaseModel):
    job_id: str = Field(default_factory=lambda: f"job_{uuid.uuid4().hex}")
    status: JobStatus = "draft"
    batch_id: Optional[str] = None
    history: List[dict] = Field(default_factory=list)
    draft_contact: Optional[DraftContact] = None
    intermediate_data: dict = Field(default_factory=dict)
    warnings: List[Warning] = Field(default_factory=list)
    error: Optional[str] = None
    created_at: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat())
    updated_at: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat())


# ---------------------------------------------------------------------------
# Contact Field Validation Helpers
# ---------------------------------------------------------------------------

def validate_company_name(name: Optional[str]) -> Optional[str]:
    """
    Validates company name:
    - Must contain at least one letter or number.
    - Only allows letters, numbers, spaces, and . , & - ' / ( ) + #
    - Length between 2 and 100 characters.
    """
    if not name:
        return name
    trimmed = name.strip()
    if not trimmed:
        return None
    if len(trimmed) < 2:
        raise ValueError("Company name must be at least 2 characters.")
    if len(trimmed) > 100:
        raise ValueError("Company name cannot exceed 100 characters.")
    
    if not any(c.isalnum() for c in trimmed):
        raise ValueError("Company name must contain at least one letter or number.")
        
    allowed_pattern = r"^[\w\s.,&'\-/()+#]+$"
    if not re.match(allowed_pattern, trimmed, re.UNICODE):
        raise ValueError("Company name contains invalid special characters.")
        
    return trimmed


def validate_phone_number(phone_raw: Optional[str]) -> Optional[str]:
    """
    Validates phone number:
    - Rejects letters and alphanumeric text.
    - Allows only digits, optional leading +, spaces, -, (, ), .
    - Requires between 7 and 15 digits.
    """
    if not phone_raw:
        return phone_raw
    trimmed = phone_raw.strip()
    if not trimmed:
        return None
        
    if re.search(r"[a-zA-Z]", trimmed):
        has_digits = bool(re.search(r"\d", trimmed))
        if has_digits:
            raise ValueError("Phone number cannot contain letters or alphanumeric text.")
        raise ValueError("Phone number cannot contain letters.")
        
    if not re.match(r"^\+?[0-9\s\-\(\)\.]+$", trimmed):
        raise ValueError("Phone number contains invalid characters. Use digits, spaces, hyphens, and optional '+'.")
        
    digits_only = re.sub(r"\D", "", trimmed)
    if len(digits_only) < 7:
        raise ValueError("Phone number must contain at least 7 digits.")
    if len(digits_only) > 15:
        raise ValueError("Phone number cannot exceed 15 digits.")
        
    return trimmed


def validate_email_address(email_value: Optional[str]) -> Optional[str]:
    """
    Validates email address:
    - Rejects spaces.
    - Requires @ symbol and username before @.
    - Requires valid domain and at least 2-letter TLD.
    - Rejects random text and numeric-only values.
    """
    if not email_value:
        return email_value
    if re.search(r"\s", email_value):
        raise ValueError("Email address cannot contain spaces.")
        
    trimmed = email_value.strip()
    if not trimmed:
        return None
        
    if "@" not in trimmed:
        raise ValueError("Email address must include an '@' symbol.")
    if trimmed.count("@") > 1:
        raise ValueError("Email address cannot contain multiple '@' symbols.")
        
    local_part, domain_part = trimmed.split("@", 1)
    if not local_part:
        raise ValueError("Email address must include a username before '@'.")
    if not domain_part:
        raise ValueError("Email address must include a domain after '@'.")
    if "." not in domain_part:
        raise ValueError("Email domain must include a valid extension (e.g. .com).")
        
    domain_segments = domain_part.split(".")
    tld = domain_segments[-1]
    if not tld or len(tld) < 2 or not tld.isalpha():
        raise ValueError("Email domain extension must be at least 2 letters (e.g. .com).")
    if any(not seg for seg in domain_segments):
        raise ValueError("Email address contains invalid consecutive dots.")
        
    email_regex = r"^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$"
    if not re.match(email_regex, trimmed):
        raise ValueError("Please enter a valid email address (e.g. name@company.com).")
        
    return trimmed
        
def validate_website_url(website_raw: Optional[str]) -> Optional[str]:
    """
    Validates website URL:
    - Rejects URLs containing spaces.
    - Requires valid domain and at least 2-letter TLD.
    - Allows optional http:// or https:// prefix.
    """
    if not website_raw:
        return website_raw
    if re.search(r"\s", website_raw):
        raise ValueError("Website URL cannot contain spaces.")
        
    trimmed = website_raw.strip()
    if not trimmed:
        return None
        
    domain_with_path = re.sub(r"^https?://", "", trimmed, flags=re.IGNORECASE)
    if not domain_with_path:
        raise ValueError("Please enter a valid website URL (e.g. https://company.com or company.com).")
        
    domain = re.split(r"[/\\?#]", domain_with_path)[0]
    if "." not in domain:
        raise ValueError("Website domain must include a valid extension (e.g. .com).")
        
    domain_segments = domain.split(".")
    tld = domain_segments[-1]
    if not tld or len(tld) < 2 or not tld.isalpha():
        raise ValueError("Website domain extension must be at least 2 letters (e.g. .com).")
    if any(not seg for seg in domain_segments):
        raise ValueError("Website URL contains invalid consecutive dots.")
        
    url_regex = r"^(https?://)?([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}(/.*)?$"
    if not re.match(url_regex, trimmed):
        raise ValueError("Please enter a valid website URL (e.g. https://company.com or company.com).")
        
    return trimmed


def _deduplicate_phones_list(phones: Optional[List[Phone]]) -> Optional[List[Phone]]:
    if not phones:
        return phones
    deduped = []
    seen = set()
    for p in phones:
        if not p or not getattr(p, "raw", None):
            continue
        valid_raw = validate_phone_number(p.raw)
        p.raw = valid_raw
        digits = re.sub(r"\D", "", valid_raw)
        norm = getattr(p, "normalized", None) or ""
        last10 = digits[-10:] if len(digits) >= 10 else digits
        keys = {k for k in (norm, digits, last10, valid_raw) if k}
        if any(k in seen for k in keys):
            continue
        seen.update(keys)
        deduped.append(p)
    return deduped


class ApproveRequest(BaseModel):
    contact: DraftContact
    duplicate_action: Literal["create_new",
                              "update_existing", "cancel"] = "create_new"
    existing_contact_id: Optional[str] = None

    @field_validator("contact")
    @classmethod
    def validate_contact(cls, v: DraftContact) -> DraftContact:
        if v.organization and v.organization.name:
            v.organization.name = validate_company_name(v.organization.name)
        if v.phones:
            v.phones = _deduplicate_phones_list(v.phones) or []
        if v.emails:
            cleaned_emails = []
            for e in v.emails:
                if e and e.value:
                    val = validate_email_address(e.value)
                    if val:
                        e.value = val
                        cleaned_emails.append(e)
            v.emails = cleaned_emails
        if v.websites:
            cleaned_websites = []
            for w in v.websites:
                if w and w.raw:
                    val = validate_website_url(w.raw)
                    if val:
                        w.raw = val
                        cleaned_websites.append(w)
            v.websites = cleaned_websites
        return v


# ---------------------------------------------------------------------------
# New models for contacts CRUD & dashboard
# ---------------------------------------------------------------------------

class Contact(BaseModel):
    """A saved, approved contact stored in MongoDB."""
    contact_id: str
    person: Person = Field(default_factory=lambda: Person(source="user"))
    organization: Organization = Field(
        default_factory=lambda: Organization(source="user"))
    phones: List[Phone] = Field(default_factory=list)
    emails: List[Email] = Field(default_factory=list)
    websites: List[Website] = Field(default_factory=list)
    addresses: List[Address] = Field(default_factory=list)
    extra_fields: dict[str, ExtraField] = Field(default_factory=dict)
    logo_url: Optional[str] = None
    logo_storage_key: Optional[str] = None
    is_starred: bool = False
    starred_at: Optional[str] = None
    source: Source = Field(default_factory=Source)
    processing: ProcessingMeta = Field(default_factory=ProcessingMeta)
    created_at: Optional[str] = None
    updated_at: Optional[str] = None

    @field_validator("phones")
    @classmethod
    def validate_contact_phones(cls, v: List[Phone]) -> List[Phone]:
        return _deduplicate_phones_list(v) or []


class ContactUpdate(BaseModel):
    """Partial update payload for editing a saved contact."""
    person: Optional[Person] = None
    organization: Optional[Organization] = None
    phones: Optional[List[Phone]] = None
    emails: Optional[List[Email]] = None
    websites: Optional[List[Website]] = None
    addresses: Optional[List[Address]] = None
    extra_fields: Optional[dict[str, ExtraField]] = None
    is_starred: Optional[bool] = None
    starred_at: Optional[str] = None

    @field_validator("organization")
    @classmethod
    def validate_org(cls, v: Optional[Organization]) -> Optional[Organization]:
        if v and v.name:
            v.name = validate_company_name(v.name)
        return v

    @field_validator("phones")
    @classmethod
    def validate_phones_list(cls, v: Optional[List[Phone]]) -> Optional[List[Phone]]:
        return _deduplicate_phones_list(v)

    @field_validator("emails")
    @classmethod
    def validate_emails_list(cls, v: Optional[List[Email]]) -> Optional[List[Email]]:
        if v:
            cleaned = []
            for e in v:
                if e and e.value:
                    val = validate_email_address(e.value)
                    if val:
                        e.value = val
                        cleaned.append(e)
            return cleaned
        return v

    @field_validator("websites")
    @classmethod
    def validate_websites_list(cls, v: Optional[List[Website]]) -> Optional[List[Website]]:
        if v:
            cleaned = []
            for w in v:
                if w and w.raw:
                    val = validate_website_url(w.raw)
                    if val:
                        w.raw = val
                        cleaned.append(w)
            return cleaned
        return v


class DashboardStats(BaseModel):
    review_required_count: int = 0
    failed_count: int = 0
    queued_count: int = 0
    pending_count: int = 0
    pending_jobs: List[dict] = Field(default_factory=list)
