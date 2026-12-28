"""Gemini image + OCR text extraction: one call does the card check, every field and the logo box.

The model reads the card image(s) directly and uses the Cloud Vision OCR text and layout as
supporting evidence. Groq (text extraction + vision card check) is the fallback.
"""
from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from io import BytesIO
from typing import Any, Callable, Optional

import PIL.Image
from google.genai import types
from pydantic import BaseModel, Field

from app.core.config import settings
from app.services.ai_usage import PROVIDER_GEMINI, read_token_usage, track_ai_call
from app.services.extraction import (
    EXTRACTION_RULES,
    _build_user_prompt,
    _sanitize_ocr_text,
    extract_ambiguous_fields,
    parse_extraction_json,
    validate_against_ocr,
)
from app.services.gemini_status import record_gemini_failure, record_gemini_success
from app.services.validation import (
    _validate_images_with_groq_sync,
    check_images_locally,
    get_genai_client,
    lenient_verdict,
    parse_card_check,
)

logger = logging.getLogger(__name__)


# Measured on 78 double-sided Arabic cards: image + OCR text scored 65.6% of fields vs 60.0%
# for OCR text only (emails 36% vs 26%, websites 55% vs 38%).
_IMAGE_RULES = """
- The card image(s) are attached. OCR_TEXT may misread characters, especially Arabic-Indic digits (٠ is a dot, ٥ is a circle) and small Latin text such as emails. When OCR_TEXT and the image disagree, copy the characters you see in the image, in the printed script."""

_CARD_CHECK_RULES = """

Card check (is_card, card_count, quality_ok, reason, logo_bbox):
- Image 1 is the front of ONE card; image 2, when present, is the back of the SAME card. A logo-only, QR-only or tagline-only back is valid.
- Cards in any language or script and any orientation (horizontal, vertical, rotated, minimalist, dark, stylized) are valid.
- is_card=false for general documents, receipts, invoices, IDs/passports, screens or unrelated objects.
- card_count >= 2 ONLY when several distinct cards appear inside the SAME image; otherwise 1.
- quality_ok=false only when the text is too blurry, dark or glare-washed to read.
- reason: when rejecting, one short polite English sentence (<= 12 words) for the user, without quoting card text; otherwise null.
- logo_bbox: 0-1000 normalized box (ymin, xmin, ymax, xmax) around the graphic logo mark on image 1, or null when there is no distinct graphic logo or the card is rejected.
- When rejecting, leave every contact field empty."""

SYSTEM_INSTRUCTION = EXTRACTION_RULES + _IMAGE_RULES + _CARD_CHECK_RULES


class _Person(BaseModel):
    display_name: Optional[str] = Field(
        default=None,
        description="Full printed name of the named human contact. Null if the card only names a business or brand.",
    )
    given_name: Optional[str] = None
    family_name: Optional[str] = None
    honorific: Optional[str] = None
    confidence: float = Field(
        default=0.0,
        description="Certainty score from {0.0, 0.5, 0.7, 0.85, 0.95}.",
    )


class _Org(BaseModel):
    name: Optional[str] = Field(
        default=None,
        description="Primary business, company, shop, brand, or institution name.",
    )
    department: Optional[str] = Field(
        default=None,
        description="Internal division, department, team, or practice area.",
    )
    job_title: Optional[str] = Field(
        default=None,
        description="The contact person's role, rank, title, or occupation.",
    )
    confidence: float = Field(
        default=0.0,
        description="Certainty score from {0.0, 0.5, 0.7, 0.85, 0.95}."
    )


class _Address(BaseModel):
    display_lines: list[str] = Field(
        default_factory=list,
        description="Physical street/mailing address lines only, excluding phones, emails, and URLs.",
    )
    locality: Optional[str] = None
    region: Optional[str] = None
    postal_code: Optional[str] = None
    country: Optional[str] = None
    confidence: float = Field(
        default=0.0,
        description="Certainty score from {0.0, 0.5, 0.7, 0.85, 0.95}.",
    )


class _Extra(BaseModel):
    key: str = Field(
        description="Concise snake_case attribute name for a distinct printed fact not covered by standard fields."
    )
    value: str = Field(description="Verbatim printed value.")
    confidence: float = 0.0


class _Phone(BaseModel):
    raw: str = Field(description="Phone/mobile/office/fax/WhatsApp number copied verbatim from OCR_TEXT.")
    label: Optional[str] = Field(default=None, description="Optional label such as mobile, office, fax, whatsapp, or null.")
    confidence: float = Field(
        default=0.0,
        description="Certainty score from {0.0, 0.5, 0.7, 0.85, 0.95}.",
    )


class _Email(BaseModel):
    value: str = Field(description="Email address copied verbatim from OCR_TEXT.")
    confidence: float = Field(
        default=0.0,
        description="Certainty score from {0.0, 0.5, 0.7, 0.85, 0.95}.",
    )


class _Website(BaseModel):
    raw: str = Field(description="Web URL or domain copied verbatim from OCR_TEXT (never domains taken only from emails).")
    confidence: float = Field(
        default=0.0,
        description="Certainty score from {0.0, 0.5, 0.7, 0.85, 0.95}.",
    )


class _Warn(BaseModel):
    field: str = Field(
        description="Exact dot/bracket path (e.g. person.display_name, organization.name, phones[0], addresses[0], extra_fields.<key>)."
    )
    code: str = "SEMANTIC_WARNING"
    message: str


class _LogoBox(BaseModel):
    ymin: int
    xmin: int
    ymax: int
    xmax: int


class GeminiCardResult(BaseModel):
    # Card check first, so the model decides validity before reading fields.
    is_card: bool = Field(
        default=True,
        description="True if the image(s) show a business, visiting, or contact card.",
    )
    card_count: int = Field(
        default=1,
        description="Distinct cards inside a SINGLE image (front + back of one card = 1).",
    )
    quality_ok: bool = Field(
        default=True,
        description="False only if card text is too blurry, dark, or glare-washed to read.",
    )
    reason: Optional[str] = Field(
        default=None,
        description="Short user-facing rejection reason in English, or null when valid.",
    )
    logo_bbox: Optional[_LogoBox] = Field(
        default=None,
        description="0-1000 normalized box around the graphic logo mark on image 1, or null.",
    )
    person: _Person = Field(default_factory=_Person)
    organization: _Org = Field(default_factory=_Org)
    phones: list[_Phone] = Field(
        default_factory=list,
        description="Every printed phone, mobile, office, fax, or WhatsApp number copied verbatim from OCR_TEXT.",
    )
    emails: list[_Email] = Field(
        default_factory=list,
        description="Every printed email address copied verbatim from OCR_TEXT.",
    )
    websites: list[_Website] = Field(
        default_factory=list,
        description="Every printed web URL or domain copied verbatim from OCR_TEXT (never domains taken only from emails).",
    )
    addresses: list[_Address] = Field(default_factory=list)
    extra_fields: list[_Extra] = Field(
        default_factory=list,
        description="Other distinct printed card details not belonging in person, organization, phones, emails, websites, or addresses.",
    )
    warnings: list[_Warn] = Field(
        default_factory=list,
        description="Up to 3 warnings only for genuine OCR illegibility or ambiguity.",
    )


@dataclass
class CardExtraction:
    """Result of one card read: contact fields, card-check verdict, and which provider produced it.

    `verdict` follows validation._parse_validation_response (valid, error_code, message,
    validation_status, logo_bbox, ...). When `verdict["valid"]` is False, `fields` is empty.
    """
    fields: dict[str, Any]
    verdict: dict[str, Any]
    provider: str


def _to_payload(r: GeminiCardResult) -> dict:
    return {
        "person": r.person.model_dump(),
        "organization": r.organization.model_dump(),
        "phones": [p.model_dump() for p in r.phones],
        "emails": [e.model_dump() for e in r.emails],
        "websites": [w.model_dump() for w in r.websites],
        "addresses": [a.model_dump() for a in r.addresses],
        "extra_fields": {
            e.key: {"value": e.value, "confidence": e.confidence}
            for e in r.extra_fields if e.key and e.value
        },
        "warnings": [w.model_dump() for w in r.warnings],
    }


def _check_payload(r: GeminiCardResult) -> dict:
    return {
        "is_card": r.is_card,
        "card_count": r.card_count,
        "quality_ok": r.quality_ok,
        "reason": r.reason,
        "logo_bbox": r.logo_bbox.model_dump() if r.logo_bbox else None,
    }


def _image_parts(images: list[bytes]) -> list[types.Part]:
    """Downscale each side to GEMINI_EXTRACT_IMAGE_MAX_SIDE and send as JPEG (CPU work: run off-loop)."""
    max_side = settings.GEMINI_EXTRACT_IMAGE_MAX_SIDE
    parts = []
    for image_bytes in images:
        with PIL.Image.open(BytesIO(image_bytes)) as img:
            rgb = img.convert("RGB")
        rgb.thumbnail((max_side, max_side), PIL.Image.Resampling.LANCZOS)
        buf = BytesIO()
        rgb.save(buf, format="JPEG", quality=90)
        parts.append(types.Part.from_bytes(data=buf.getvalue(), mime_type="image/jpeg"))
    return parts


async def extract_with_gemini(
    images: list[bytes],
    layout_text: str,
    ocr_text: str,
    *,
    detected_languages: Optional[list[str]] = None,
    job_id: str = "",
) -> Optional[CardExtraction]:
    """One Gemini call over the card image(s) + OCR text. Returns None on any failure."""
    clean_ocr = _sanitize_ocr_text(ocr_text)
    if not clean_ocr or not images:
        return None
    clean_layout = _sanitize_ocr_text(layout_text)
    model = settings.GEMINI_EXTRACT_MODEL or settings.GEMINI_LOGO_MODEL
    prompt = _build_user_prompt(clean_ocr, clean_layout, detected_languages)

    try:
        parts = await asyncio.to_thread(_image_parts, images)
        config = types.GenerateContentConfig(
            temperature=0,
            system_instruction=SYSTEM_INSTRUCTION,
            response_mime_type="application/json",
            response_schema=GeminiCardResult,
            automatic_function_calling=types.AutomaticFunctionCallingConfig(
                disable=True),
        )
        with track_ai_call(PROVIDER_GEMINI, "card_extraction", model=model) as call:
            resp = await asyncio.wait_for(
                get_genai_client().aio.models.generate_content(
                    model=model, contents=[*parts, prompt], config=config),
                timeout=settings.GEMINI_EXTRACT_TIMEOUT_SECONDS,
            )
            record_gemini_success()
            call.set_tokens(*read_token_usage(resp))
            try:
                parsed = GeminiCardResult.model_validate_json(resp.text)
            except Exception:
                call.mark_invalid("extraction response did not match schema")
                raise

        verdict = parse_card_check(_check_payload(parsed))
        if not verdict["valid"]:
            logger.warning(
                "Gemini card check rejected job %s: code=%s status=%s reason=%r",
                job_id, verdict["error_code"], verdict["validation_status"], verdict.get("reason"),
            )
            return CardExtraction(parse_extraction_json(None), verdict, "gemini")

        grounded = await asyncio.to_thread(validate_against_ocr, _to_payload(parsed), ocr_text)
        return CardExtraction(parse_extraction_json(grounded), verdict, "gemini")

    except Exception as exc:
        logger.warning(
            "Gemini extraction failed for job %s, falling back: %s", job_id, exc)
        record_gemini_failure(f"card_extraction: {exc}")
        return None


async def _groq_card_check(
    images: list[bytes],
    groq_validate: Optional[Callable[[list], dict]] = None,
) -> dict[str, Any]:
    """Groq Vision card check for the fallback path; lenient pass if it cannot run."""
    prepared, early_err = await asyncio.to_thread(check_images_locally, images)
    if early_err is not None:
        return early_err
    validate_fn = groq_validate or _validate_images_with_groq_sync
    try:
        return await asyncio.wait_for(
            asyncio.to_thread(validate_fn, prepared),
            timeout=min(settings.GROQ_TIMEOUT_SECONDS,
                        settings.GEMINI_VALIDATE_TIMEOUT_SECONDS),
        )
    except Exception as exc:
        logger.warning("Groq vision card check failed (lenient pass): %r", exc)
        return lenient_verdict()


async def extract_with_fallback(
    images: list[bytes],
    layout_text: str,
    ocr_text: str,
    *,
    detected_languages: Optional[list[str]] = None,
    job_id: str = "",
    groq_extract: Optional[Callable[[str, dict], dict]] = None,
    groq_validate: Optional[Callable[[list], dict]] = None,
) -> CardExtraction:
    """Gemini image + OCR text when EXTRACTOR_MODE=='gemini'; otherwise (or on failure) Groq.

    The Groq path runs text extraction and the Groq Vision card check in parallel.
    """
    if settings.EXTRACTOR_MODE == "gemini":
        gem_res = await extract_with_gemini(
            images,
            layout_text,
            ocr_text,
            detected_languages=detected_languages,
            job_id=job_id,
        )
        if gem_res is not None:
            return gem_res

    groq_fn = groq_extract or extract_ambiguous_fields
    context = {
        "layout_region_text": layout_text,
        "detected_languages": detected_languages or [],
    }
    llm_fields, verdict = await asyncio.gather(
        asyncio.to_thread(groq_fn, ocr_text, context),
        _groq_card_check(images, groq_validate),
    )
    if not verdict["valid"]:
        llm_fields = parse_extraction_json(None)
    return CardExtraction(llm_fields, verdict, "groq")
