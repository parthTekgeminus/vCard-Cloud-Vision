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
import unicodedata
from datetime import datetime, timezone
from urllib.parse import urlsplit
from email_validator import EmailNotValidError, validate_email as _ev_validate_email
import phonenumbers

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


class WarningSuggestion(BaseModel):
    action: Literal[
        "swap_person_company",
        "move_to_extra",
        "replace_value",
        "remove_field",
    ]
    label: str
    target_field: Optional[str] = None
    value: Optional[str] = None


class Warning(BaseModel):
    code: str
    field: str
    message: str = ""
    severity: Literal["error", "warning"] = "warning"
    suggestion: Optional[WarningSuggestion] = None


class CardJob(BaseModel):
    job_id: str = Field(default_factory=lambda: f"job_{uuid.uuid4().hex}")
    status: JobStatus = "draft"
    batch_id: Optional[str] = None
    inngest_event_id: Optional[str] = None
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

_ALLOWED_COMPANY_PUNCTUATION = set(".,&'-’‘–—/()+#|।॥:_\u200c\u200d")


def _is_allowed_company_char(ch: str) -> bool:
    if ch.isspace() or ch in _ALLOWED_COMPANY_PUNCTUATION:
        return True
    # Allow all Unicode letters (L), combining marks (M: Indic matras, halant,
    # nukta, anusvara, visarga, diacritics), and numbers (N).
    return unicodedata.category(ch)[0] in ("L", "M", "N")


def validate_company_name(name: Optional[str]) -> Optional[str]:
    """
    Validates company name:
    - Must contain at least one Unicode letter or number.
    - Supports all Unicode scripts (including combining marks/matras and joiners)
      plus standard business and Indic punctuation.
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

    if not any(unicodedata.category(c)[0] in ("L", "N") for c in trimmed):
        raise ValueError("Company name must contain at least one letter or number.")

    if not all(_is_allowed_company_char(c) for c in trimmed):
        raise ValueError("Company name contains invalid special characters.")

    return trimmed


def validate_phone_number(phone_raw: Optional[str]) -> Optional[str]:
    """
    Validates phone number:
    - Rejects letters and alphanumeric text in any script.
    - Allows only digits, optional leading +, spaces, -, (, ), .
    - Requires between 7 and 15 digits.
    """
    if not phone_raw:
        return phone_raw
    trimmed = phone_raw.strip()
    if not trimmed:
        return None

    if any(unicodedata.category(c)[0] == "L" for c in trimmed):
        has_digits = bool(re.search(r"\d", trimmed))
        if has_digits:
            raise ValueError("Phone number cannot contain letters or alphanumeric text.")
        raise ValueError("Phone number cannot contain letters.")

    # Check a 0-9 copy so Arabic-Indic, Persian and Devanagari digits pass;
    # the value is still returned exactly as printed on the card.
    ascii_copy = "".join(
        str(unicodedata.digit(c)) if c.isdigit() and not c.isascii() else c
        for c in trimmed
    )
    if not re.match(r"^\+?[0-9\s\-\(\)\.]+$", ascii_copy):
        raise ValueError("Phone number contains invalid characters. Use digits, spaces, hyphens, and optional '+'.")

    digits_only = re.sub(r"\D", "", trimmed)
    if len(digits_only) < 7:
        raise ValueError("Phone number must contain at least 7 digits.")
    if len(digits_only) > 15:
        raise ValueError("Phone number cannot exceed 15 digits.")

    return trimmed


_HTML_TAG_RE = re.compile(r"<\s*/?\s*(?:script|iframe|object|embed|svg|img|style|link)\b", re.IGNORECASE)


def validate_safe_text(
    value: Optional[str], field_label: str = "Field", *, min_len: int = 1, max_len: int = 200
) -> Optional[str]:
    """
    Multilingual-safe validator for Name, Job Title, Department, Addresses, and Extra Fields.
    Never uses a script whitelist; rejects invisible control characters, raw script/HTML
    tags, and oversized payloads.
    """
    if not value:
        return value
    trimmed = value.strip()
    if not trimmed:
        return None
    if len(trimmed) < min_len:
        raise ValueError(f"{field_label} must be at least {min_len} characters.")
    if len(trimmed) > max_len:
        raise ValueError(f"{field_label} cannot exceed {max_len} characters.")
    if any(ch not in ("\n", "\t", "\u200c", "\u200d") and unicodedata.category(ch)[0] == "C" for ch in trimmed):
        raise ValueError(f"{field_label} contains invalid control characters.")
    if _HTML_TAG_RE.search(trimmed):
        raise ValueError(f"{field_label} cannot contain HTML or script tags.")
    return trimmed


def validate_email_address(email_value: Optional[str]) -> Optional[str]:
    """
    Validates email address using open-source `email-validator` (RFC + UTF-8/EAI syntax)
    with friendly error messages and zero custom email regexes.
    """
    if not email_value:
        return email_value
    if re.search(r"\s", email_value):
        raise ValueError("Email address cannot contain spaces.")

    trimmed = _clean_email_str(email_value)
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

    try:
        _ev_validate_email(
            trimmed,
            check_deliverability=False,
            allow_smtputf8=True,
        )
        return trimmed
    except EmailNotValidError:
        raise ValueError("Please enter a valid email address (e.g. name@company.com).")


def validate_website_url(website_raw: Optional[str]) -> Optional[str]:
    """
    Validates website URL using Python stdlib `urllib.parse` + `idna` encoding
    (supports paths, query params, ports, and Unicode/IDN domains).
    """
    if not website_raw:
        return website_raw
    if re.search(r"\s", website_raw):
        raise ValueError("Website URL cannot contain spaces.")

    trimmed = website_raw.strip()
    if not trimmed:
        return None
    if "@" in trimmed:
        raise ValueError("Website URL cannot be an email address.")

    candidate = (
        trimmed
        if trimmed.lower().startswith(("http://", "https://"))
        else f"https://{trimmed}"
    )
    try:
        parsed = urlsplit(candidate)
    except ValueError:
        raise ValueError("Please enter a valid website URL (e.g. https://company.com or company.com).")

    host = (parsed.hostname or "").strip(".")
    if not host or "." not in host:
        raise ValueError("Website domain must include a valid extension (e.g. .com).")

    try:
        ascii_host = host.encode("idna").decode("ascii")
    except UnicodeError:
        raise ValueError("Please enter a valid website URL (e.g. https://company.com or company.com).")

    labels = ascii_host.split(".")
    if any(not lbl or len(lbl) > 63 for lbl in labels):
        raise ValueError("Website URL contains invalid domain segments.")
    tld = labels[-1]
    if len(tld) < 2 or not (tld.isalpha() or tld.startswith("xn--")):
        raise ValueError("Website domain extension must be at least 2 letters (e.g. .com).")

    return trimmed


def _resolve_e164(raw: str, normalized: Optional[str] = None) -> Optional[str]:
    if normalized and normalized.startswith("+"):
        return normalized
    cleaned = re.sub(r"[()]", "", (raw or "").strip())
    cleaned = re.sub(r"\+\s+", "+", cleaned)
    if not cleaned:
        return normalized
    try:
        parsed = phonenumbers.parse(cleaned, "IN")
        if phonenumbers.is_valid_number(parsed):
            return phonenumbers.format_number(
                parsed, phonenumbers.PhoneNumberFormat.E164
            )
    except phonenumbers.NumberParseException:
        pass
    digits = re.sub(r"\D", "", cleaned)
    if cleaned.startswith("+") and len(digits) >= 7:
        return f"+{digits}"
    return normalized


def _is_duplicate_phone(
    e164: Optional[str],
    digits: str,
    last10: str,
    seen_e164: set[str],
    seen_digits: set[str],
    seen_last10: dict[str, set[Optional[str]]],
) -> bool:
    if e164 and e164 in seen_e164:
        return True
    if digits and digits in seen_digits:
        return True
    if last10 and last10 in seen_last10:
        prev_e164s = seen_last10[last10]
        # Only reject as duplicate when we don't have two provably distinct E.164 country numbers.
        if not e164 or None in prev_e164s or e164 in prev_e164s:
            return True
    return False


def _record_phone(
    e164: Optional[str],
    digits: str,
    last10: str,
    seen_e164: set[str],
    seen_digits: set[str],
    seen_last10: dict[str, set[Optional[str]]],
) -> None:
    if e164:
        seen_e164.add(e164)
        norm_digits = re.sub(r"\D", "", e164)
        if norm_digits:
            seen_digits.add(norm_digits)
    if digits:
        seen_digits.add(digits)
    if last10:
        seen_last10.setdefault(last10, set()).add(e164)


def _deduplicate_phones_list(
    phones: Optional[List[Phone]], *, validate: bool = True
) -> Optional[List[Phone]]:
    if not phones:
        return phones
    deduped: List[Phone] = []
    seen_e164: set[str] = set()
    seen_digits: set[str] = set()
    seen_last10: dict[str, set[Optional[str]]] = {}
    for p in phones:
        if not p or not getattr(p, "raw", None):
            continue
        raw_val = p.raw.strip()
        if not raw_val:
            continue
        if validate:
            raw_val = validate_phone_number(raw_val)
        p.raw = raw_val
        e164 = _resolve_e164(raw_val, getattr(p, "normalized", None))
        if e164 and not getattr(p, "normalized", None):
            p.normalized = e164
        digits = re.sub(r"\D", "", raw_val)
        norm_digits = re.sub(r"\D", "", e164) if e164 else digits
        last10 = (
            norm_digits[-10:]
            if len(norm_digits) >= 10
            else (digits[-10:] if len(digits) >= 10 else digits)
        )
        if _is_duplicate_phone(e164, digits, last10, seen_e164, seen_digits, seen_last10):
            continue
        _record_phone(e164, digits, last10, seen_e164, seen_digits, seen_last10)
        deduped.append(p)
    return deduped


def _clean_email_str(value: str) -> str:
    return re.sub(r"^mailto:", "", value.strip(), flags=re.IGNORECASE).strip()


def _deduplicate_emails_list(
    emails: Optional[List[Email]], *, validate: bool = True
) -> Optional[List[Email]]:
    if not emails:
        return emails
    deduped: List[Email] = []
    seen: set[str] = set()
    for e in emails:
        if not e or not getattr(e, "value", None):
            continue
        cleaned = _clean_email_str(e.value)
        if not cleaned:
            continue
        if validate:
            cleaned = validate_email_address(cleaned)
        key = cleaned.lower()
        if key in seen:
            continue
        seen.add(key)
        e.value = cleaned
        deduped.append(e)
    return deduped


def canonical_website_key(raw: Optional[str]) -> str:
    if not raw:
        return ""
    val = raw.strip().lower()
    val = re.sub(r"^https?://", "", val)
    if val.startswith("www."):
        val = val[4:]
    return val.rstrip("/")


def _deduplicate_websites_list(
    websites: Optional[List[Website]], *, validate: bool = True
) -> Optional[List[Website]]:
    if not websites:
        return websites
    deduped: List[Website] = []
    seen: set[str] = set()
    for w in websites:
        if not w or not getattr(w, "raw", None):
            continue
        raw_val = w.raw.strip()
        if not raw_val or "@" in raw_val:
            continue
        if validate:
            raw_val = validate_website_url(raw_val)
        key = canonical_website_key(getattr(w, "normalized", None) or raw_val)
        if not key or key in seen:
            continue
        seen.add(key)
        w.raw = raw_val
        if not getattr(w, "normalized", None):
            w.normalized = (
                raw_val
                if raw_val.lower().startswith(("http://", "https://"))
                else f"https://{raw_val}"
            )
        deduped.append(w)
    return deduped


def _validate_contact_text_fields(
    person: Optional[Person],
    organization: Optional[Organization],
    addresses: Optional[List[Address]],
    extra_fields: Optional[dict[str, ExtraField]],
) -> None:
    if person:
        if person.display_name:
            person.display_name = validate_safe_text(person.display_name, "Name", min_len=1, max_len=120)
        if person.honorific:
            person.honorific = validate_safe_text(person.honorific, "Honorific", min_len=1, max_len=40)
    if organization:
        if organization.name:
            organization.name = validate_company_name(organization.name)
        if organization.job_title:
            organization.job_title = validate_safe_text(organization.job_title, "Job title", min_len=1, max_len=120)
        if organization.department:
            organization.department = validate_safe_text(organization.department, "Department", min_len=1, max_len=120)
    if addresses:
        for addr in addresses:
            if addr and addr.display_lines:
                cleaned_lines = []
                for line in addr.display_lines:
                    safe = validate_safe_text(line, "Address", min_len=1, max_len=250)
                    if safe:
                        cleaned_lines.append(safe)
                addr.display_lines = cleaned_lines
    if extra_fields:
        for key, ef in extra_fields.items():
            if ef and ef.value:
                safe = validate_safe_text(ef.value, key, min_len=1, max_len=500)
                if safe is not None:
                    ef.value = safe


def validate_draft_contact_fields(v: DraftContact) -> DraftContact:
    """Validate and deduplicate all fields of a DraftContact."""
    _validate_contact_text_fields(v.person, v.organization, v.addresses, v.extra_fields)
    if v.phones:
        v.phones = _deduplicate_phones_list(v.phones, validate=True) or []
    if v.emails:
        v.emails = _deduplicate_emails_list(v.emails, validate=True) or []
    if v.websites:
        v.websites = _deduplicate_websites_list(v.websites, validate=True) or []
    return v


class ApproveRequest(BaseModel):
    contact: DraftContact
    duplicate_action: Literal["check", "create_new",
                              "update_existing", "cancel"] = "create_new"
    existing_contact_id: Optional[str] = None

    @field_validator("contact")
    @classmethod
    def validate_contact(cls, v: DraftContact) -> DraftContact:
        return validate_draft_contact_fields(v)


class ContactCreate(BaseModel):
    """Payload for manually creating a contact without a scan job."""
    contact: DraftContact

    @field_validator("contact")
    @classmethod
    def validate_contact(cls, v: DraftContact) -> DraftContact:
        return validate_draft_contact_fields(v)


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
        return _deduplicate_phones_list(v, validate=False) or []

    @field_validator("emails")
    @classmethod
    def validate_contact_emails(cls, v: List[Email]) -> List[Email]:
        return _deduplicate_emails_list(v, validate=False) or []

    @field_validator("websites")
    @classmethod
    def validate_contact_websites(cls, v: List[Website]) -> List[Website]:
        return _deduplicate_websites_list(v, validate=False) or []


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

    @field_validator("person")
    @classmethod
    def validate_person_fields(cls, v: Optional[Person]) -> Optional[Person]:
        _validate_contact_text_fields(v, None, None, None)
        return v

    @field_validator("organization")
    @classmethod
    def validate_org(cls, v: Optional[Organization]) -> Optional[Organization]:
        _validate_contact_text_fields(None, v, None, None)
        return v

    @field_validator("addresses")
    @classmethod
    def validate_addresses_list(cls, v: Optional[List[Address]]) -> Optional[List[Address]]:
        _validate_contact_text_fields(None, None, v, None)
        return v

    @field_validator("extra_fields")
    @classmethod
    def validate_extra_fields_map(cls, v: Optional[dict[str, ExtraField]]) -> Optional[dict[str, ExtraField]]:
        _validate_contact_text_fields(None, None, None, v)
        return v

    @field_validator("phones")
    @classmethod
    def validate_phones_list(cls, v: Optional[List[Phone]]) -> Optional[List[Phone]]:
        return _deduplicate_phones_list(v, validate=True)

    @field_validator("emails")
    @classmethod
    def validate_emails_list(cls, v: Optional[List[Email]]) -> Optional[List[Email]]:
        return _deduplicate_emails_list(v, validate=True)

    @field_validator("websites")
    @classmethod
    def validate_websites_list(cls, v: Optional[List[Website]]) -> Optional[List[Website]]:
        return _deduplicate_websites_list(v, validate=True)


class DashboardStats(BaseModel):
    total_contacts: int = 0
    total_scans: int = 0
    scans_today: int = 0
    review_required_count: int = 0
    failed_count: int = 0
    queued_count: int = 0
    pending_count: int = 0
    pending_jobs: List[dict] = Field(default_factory=list)
    recent_contacts: List[dict] = Field(default_factory=list)
