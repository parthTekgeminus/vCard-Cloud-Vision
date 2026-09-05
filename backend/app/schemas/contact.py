"""
Pydantic models mirroring the contact schema in PRD Section 11.
This is the single source of truth for the shape of a "draft contact".
Keep the frontend TypeScript types (frontend/src/types.ts) in sync with this file.
"""
from __future__ import annotations
from typing import List, Optional, Literal
from pydantic import BaseModel, Field, ConfigDict
import uuid
from datetime import datetime, timezone

ConfidenceLevel = Literal["high", "medium", "low"]


def confidence_level(score: float) -> ConfidenceLevel:
    """Maps a numeric confidence score to a review-state bucket (PRD 14.1)."""
    if score >= 0.85:
        return "high"
    if score >= 0.55:
        return "medium"
    return "low"


class Evidence(BaseModel):
    """A pointer back to the OCR text/region that produced a field (PRD 11.1)."""
    evidence_id: str
    text: str
    bounding_box: Optional[List[int]] = None  # [x1, y1, x2, y2]


class FieldMeta(BaseModel):
    """Common confidence + provenance wrapper reused by most fields."""
    confidence: float = 0.0
    level: ConfidenceLevel = "low"
    evidence_ids: List[str] = Field(default_factory=list)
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


class Phone(FieldMeta):
    raw: str
    normalized: Optional[str] = None
    label: Optional[str] = None  # mobile / office / fax


class Email(FieldMeta):
    value: str
    label: Optional[str] = None


class Website(FieldMeta):
    raw: str
    normalized: Optional[str] = None


class Address(FieldMeta):
    label: Optional[str] = None
    display_lines: List[str] = Field(default_factory=list)
    premises: Optional[str] = None
    street: Optional[str] = None
    locality: Optional[str] = None
    region: Optional[str] = None
    postal_code: Optional[str] = None
    country: Optional[str] = None


class ExtraField(FieldMeta):
    """A dynamically-detected non-standard field (blood group, tagline, etc.)."""
    value: str


class Source(BaseModel):
    original_image_uri: Optional[str] = None
    processed_image_uri: Optional[str] = None
    raw_ocr_text: Optional[str] = None
    front_image_url: Optional[str] = None
    front_image_storage_key: Optional[str] = None
    back_image_url: Optional[str] = None
    back_image_storage_key: Optional[str] = None
    bounding_boxes: List[dict] = Field(default_factory=list)
    back_bounding_boxes: List[dict] = Field(default_factory=list)


class ProcessingMeta(BaseModel):
    # Allow "model_id" without Pydantic warning about protected namespace
    model_config = ConfigDict(protected_namespaces=())

    ocr_provider: str = "cloud_vision"
    extractor_provider: str = "groq"
    model_id: Optional[str] = None
    pipeline_version: str = "0.1.0"
    duration_ms: Optional[int] = None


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
    job_id: str = Field(default_factory=lambda: f"job_{uuid.uuid4().hex[:12]}")
    status: JobStatus = "draft"
    batch_id: Optional[str] = None
    history: List[dict] = Field(default_factory=list)
    draft_contact: Optional[DraftContact] = None
    intermediate_data: dict = Field(default_factory=dict)
    warnings: List[Warning] = Field(default_factory=list)
    evidence: List[Evidence] = Field(default_factory=list)
    error: Optional[str] = None
    created_at: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat())
    updated_at: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat())


class ApproveRequest(BaseModel):
    contact: DraftContact
    duplicate_action: Literal["create_new",
                              "update_existing", "cancel"] = "create_new"
    existing_contact_id: Optional[str] = None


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


class DashboardStats(BaseModel):
    review_required_count: int = 0
    failed_count: int = 0
    queued_count: int = 0
    pending_count: int = 0
    pending_jobs: List[dict] = Field(default_factory=list)
