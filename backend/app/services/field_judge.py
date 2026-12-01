"""
Tier-1 Hybrid Field Validation & Semantic Anomaly Judge (< 1 ms, offline).

Replaces rigid character-whitelist regexes with:
1. Open-source standard validators (`phonenumbers`, `email-validator`, `python-stdnum`).
2. Cross-field misplacement detection (email/phone/URL/company keywords in Name/Role/etc.).
3. Multilingual Unicode symbol-density OCR noise detector (script-agnostic).
4. Dynamic key + value-shape validation for arbitrary `extra_fields`.
"""
from __future__ import annotations

import re
import unicodedata
from typing import Any, Optional

from email_validator import EmailNotValidError, validate_email as _ev_validate_email
import phonenumbers
from stdnum import iban as stdnum_iban
from stdnum.eu import vat as stdnum_eu_vat
from stdnum.in_ import gstin as stdnum_gstin, pan as stdnum_pan

from app.schemas.contact import (
    DraftContact,
    Warning,
    WarningSuggestion,
    validate_email_address,
    validate_phone_number,
    validate_website_url,
)
from app.services.extraction import _is_company_name

_UPI_HANDLE_RE = re.compile(r"^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9]{2,32}$")
_GSTIN_SHAPE_RE = re.compile(r"^[0-9]{2}[A-Za-z]{5}[0-9]{4}[A-Za-z0-9]{4}$")
_PAN_SHAPE_RE = re.compile(r"^[A-Za-z]{5}[0-9]{4}[A-Za-z]$")
_GENERIC_HANDLE_RE = re.compile(r"^@[A-Za-z0-9._-]{2,64}$")


def _looks_like_email(text: str) -> bool:
    if "@" not in text or any(c.isspace() for c in text):
        return False
    try:
        _ev_validate_email(text.strip(), check_deliverability=False, allow_smtputf8=True)
        return True
    except EmailNotValidError:
        return False


def _looks_like_website(text: str) -> bool:
    if "@" in text or "." not in text or any(c.isspace() for c in text):
        return False
    try:
        validate_website_url(text)
        return True
    except ValueError:
        return False


def _looks_like_phone(text: str) -> bool:
    cleaned = text.strip()
    if not cleaned or any(unicodedata.category(c)[0] == "L" for c in cleaned):
        return False
    digits = re.sub(r"\D", "", cleaned)
    return 7 <= len(digits) <= 15


def _text_noise_warning(
    field_path: str,
    value: Optional[str],
    label: str,
    *,
    require_letter: bool = False,
) -> Optional[Warning]:
    """Score Unicode symbol density & structural sanity without blocking regional scripts."""
    if not value:
        return None
    trimmed = value.strip()
    if not trimmed:
        return None

    has_letter = any(unicodedata.category(c)[0] == "L" for c in trimmed)
    has_alnum = has_letter or any(unicodedata.category(c)[0] == "N" for c in trimmed)

    if not has_alnum:
        return Warning(
            code="NO_LETTERS_OR_DIGITS",
            field=field_path,
            message=f"{label} contains only punctuation — verify against the card.",
            severity="warning",
        )
    if require_letter and not has_letter:
        return Warning(
            code="NUMERIC_ONLY_TEXT",
            field=field_path,
            message=f"{label} appears to be numbers only — verify against the card.",
            severity="warning",
        )

    non_space = [c for c in trimmed if not c.isspace()]
    if len(non_space) >= 4:
        symbol_count = sum(
            1
            for c in non_space
            if unicodedata.category(c)[0] in ("P", "S")
        )
        # Allow normal abbreviations like "Pvt. Ltd.", "R&D", "C/O" (< 45% symbols)
        if symbol_count / len(non_space) > 0.45:
            return Warning(
                code="SUSPECT_OCR_NOISE",
                field=field_path,
                message=f"{label} contains unusual symbol density — check for OCR artifacts.",
                severity="warning",
            )
    return None


def _check_scalar_misplacement(
    field_path: str,
    value: Optional[str],
    label: str,
    *,
    check_company: bool = False,
    org_name: Optional[str] = None,
) -> Optional[Warning]:
    if not value or not value.strip():
        return None
    trimmed = value.strip()

    if _looks_like_email(trimmed):
        return Warning(
            code="EMAIL_IN_TEXT_FIELD",
            field=field_path,
            message=f"{label} looks like an email address rather than text.",
            severity="warning",
            suggestion=WarningSuggestion(
                action="move_to_extra",
                label="Move to Emails",
                target_field="emails",
                value=trimmed,
            ),
        )
    if _looks_like_phone(trimmed):
        return Warning(
            code="PHONE_IN_TEXT_FIELD",
            field=field_path,
            message=f"{label} looks like a phone number rather than text.",
            severity="warning",
            suggestion=WarningSuggestion(
                action="move_to_extra",
                label="Move to Phones",
                target_field="phones",
                value=trimmed,
            ),
        )
    if _looks_like_website(trimmed):
        return Warning(
            code="URL_IN_TEXT_FIELD",
            field=field_path,
            message=f"{label} looks like a website URL rather than {label.lower()}.",
            severity="warning",
            suggestion=WarningSuggestion(
                action="move_to_extra",
                label="Move to Websites",
                target_field="websites",
                value=trimmed,
            ),
        )
    if check_company and _is_company_name(trimmed):
        if org_name and org_name.strip():
            return Warning(
                code="POSSIBLE_COMPANY_IN_NAME",
                field=field_path,
                message="Name contains business keywords — did Name and Company get swapped?",
                severity="warning",
                suggestion=WarningSuggestion(
                    action="swap_person_company",
                    label="Swap Name & Company",
                ),
            )
        return Warning(
            code="POSSIBLE_COMPANY_IN_NAME",
            field=field_path,
            message="Name looks like a business/shop name.",
            severity="warning",
            suggestion=WarningSuggestion(
                action="move_to_extra",
                label="Move to Company",
                target_field="organization.name",
                value=trimmed,
            ),
        )
    return None


def _judge_extra_field(key: str, value: str) -> Optional[Warning]:
    """Dynamically validate newly detected extra_fields via key & value-shape inference."""
    trimmed = (value or "").strip()
    if not trimmed:
        return None
    field_path = f"extra_fields.{key}"
    key_lower = key.lower()
    compact = re.sub(r"\s+", "", trimmed)

    # 1. Standard business/tax identifiers checked via python-stdnum checksums
    if re.search(r"(?:^|_)gst(?:in)?(?:$|_|no|number|id)", key_lower) or _GSTIN_SHAPE_RE.match(compact):
        if not stdnum_gstin.is_valid(compact.upper()):
            return Warning(
                code="INVALID_GSTIN",
                field=field_path,
                message="GSTIN format or checksum did not pass verification — please double-check.",
                severity="warning",
            )
        return None

    if re.search(r"(?:^|_)pan(?:$|_|no|number|card)", key_lower) or (
        "tax" in key_lower and _PAN_SHAPE_RE.match(compact)
    ):
        if not stdnum_pan.is_valid(compact.upper()):
            return Warning(
                code="INVALID_PAN",
                field=field_path,
                message="PAN format or entity code looks invalid — please verify.",
                severity="warning",
            )
        return None

    if re.search(r"(?:^|_)iban(?:$|_|no|number)", key_lower):
        if not stdnum_iban.is_valid(compact):
            return Warning(
                code="INVALID_IBAN",
                field=field_path,
                message="IBAN checksum failed — please verify the account number.",
                severity="warning",
            )
        return None

    if re.search(r"(?:^|_)vat(?:$|_|no|number|id)", key_lower) and len(compact) >= 4 and compact[:2].isalpha():
        if not stdnum_eu_vat.is_valid(compact):
            return Warning(
                code="INVALID_VAT",
                field=field_path,
                message="VAT number checksum or format did not verify.",
                severity="warning",
            )
        return None

    # 2. Payment / UPI handles
    if any(tok in key_lower for tok in ("upi", "vpa")) or (
        "payment" in key_lower and "@" in trimmed and "." not in trimmed.split("@", 1)[-1]
    ):
        handle_match = re.search(r"[a-zA-Z0-9._-]+@[a-zA-Z0-9]+", trimmed)
        if not handle_match or not _UPI_HANDLE_RE.match(handle_match.group(0)):
            return Warning(
                code="SUSPECT_UPI",
                field=field_path,
                message="Payment handle does not look like a standard UPI ID (name@bank).",
                severity="warning",
            )
        return None

    # 3. Contact-typed dynamic keys
    if any(tok in key_lower for tok in ("email", "e_mail", "mail")):
        try:
            validate_email_address(trimmed)
        except ValueError as exc:
            return Warning(
                code="INVALID_EXTRA_EMAIL",
                field=field_path,
                message=str(exc),
                severity="warning",
            )
        return None

    if any(tok in key_lower for tok in ("phone", "mob", "tel", "whatsapp", "fax", "helpline")):
        # Allow short toll-free numbers or multi-number text if parseable cleanly
        if _looks_like_phone(trimmed):
            try:
                validate_phone_number(trimmed)
            except ValueError as exc:
                return Warning(
                    code="INVALID_EXTRA_PHONE",
                    field=field_path,
                    message=str(exc),
                    severity="warning",
                )
        return None

    if any(tok in key_lower for tok in ("web", "url", "site", "linkedin", "insta", "facebook", "twitter", "social")):
        if not _GENERIC_HANDLE_RE.match(trimmed) and ("." in trimmed or trimmed.lower().startswith("http")):
            try:
                validate_website_url(trimmed)
            except ValueError:
                return Warning(
                    code="SUSPECT_EXTRA_URL",
                    field=field_path,
                    message="Social or web link format looks incomplete — verify URL or handle.",
                    severity="warning",
                )
        return None

    # 4. Generic fallback for any unknown newly discovered key
    return _text_noise_warning(field_path, trimmed, key.replace("_", " ").title())


def merge_warnings(*warning_lists: list[Warning]) -> list[Warning]:
    seen: set[tuple[str, str]] = set()
    merged: list[Warning] = []
    for lst in warning_lists:
        for w in lst or []:
            key = (w.field, w.code)
            if key in seen:
                continue
            seen.add(key)
            merged.append(w)
    return merged


def judge_contact_fields(
    contact: DraftContact,
    llm_warnings: Optional[list[dict[str, Any]]] = None,
) -> list[Warning]:
    """
    Run instant Tier-1 checks across all 9 contact field groups and merge
    with any grounded Tier-2 LLM judge warnings emitted during extraction.
    """
    findings: list[Warning] = []

    person = contact.person
    org = contact.organization
    org_name = org.name if org else None

    if person and person.display_name:
        w = _check_scalar_misplacement(
            "person.display_name",
            person.display_name,
            "Name",
            check_company=True,
            org_name=org_name,
        ) or _text_noise_warning(
            "person.display_name", person.display_name, "Name", require_letter=True
        )
        if w:
            findings.append(w)

    if org:
        if org.name:
            w = _check_scalar_misplacement("organization.name", org.name, "Company") or _text_noise_warning(
                "organization.name", org.name, "Company"
            )
            if w:
                findings.append(w)
        if org.job_title:
            w = _check_scalar_misplacement(
                "organization.job_title", org.job_title, "Job title"
            ) or _text_noise_warning(
                "organization.job_title", org.job_title, "Job title", require_letter=True
            )
            if w:
                findings.append(w)
        if org.department:
            w = _check_scalar_misplacement(
                "organization.department", org.department, "Department"
            ) or _text_noise_warning(
                "organization.department", org.department, "Department", require_letter=True
            )
            if w:
                findings.append(w)

    # Check phone regional plausibility (soft warning on numbers like +1 555 123 4567)
    for idx, phone in enumerate(contact.phones or []):
        raw = (getattr(phone, "raw", None) or "").strip()
        if not raw:
            continue
        try:
            validate_phone_number(raw)
        except ValueError as exc:
            findings.append(
                Warning(
                    code="INVALID_PHONE",
                    field=f"phones[{idx}]",
                    message=str(exc),
                    severity="error",
                )
            )
            continue

        cleaned = re.sub(r"[()]", "", raw)
        is_valid_region = False
        for region in (None, "IN", "US", "GB", "AE", "SG"):
            try:
                parsed = phonenumbers.parse(cleaned, region)
                if phonenumbers.is_valid_number(parsed):
                    is_valid_region = True
                    break
            except phonenumbers.NumberParseException:
                continue
        if not is_valid_region:
            findings.append(
                Warning(
                    code="UNVERIFIED_PHONE_PATTERN",
                    field=f"phones[{idx}]",
                    message="Phone format looks unusual for standard regional patterns — verify digits.",
                    severity="warning",
                )
            )

    for idx, email in enumerate(contact.emails or []):
        val = (getattr(email, "value", None) or "").strip()
        if val:
            try:
                validate_email_address(val)
            except ValueError as exc:
                findings.append(
                    Warning(
                        code="INVALID_EMAIL",
                        field=f"emails[{idx}]",
                        message=str(exc),
                        severity="error",
                    )
                )

    for idx, site in enumerate(contact.websites or []):
        raw = (getattr(site, "raw", None) or "").strip()
        if raw:
            try:
                validate_website_url(raw)
            except ValueError as exc:
                findings.append(
                    Warning(
                        code="INVALID_WEBSITE",
                        field=f"websites[{idx}]",
                        message=str(exc),
                        severity="error",
                    )
                )

    for idx, addr in enumerate(contact.addresses or []):
        joined = " ".join(line.strip() for line in (addr.display_lines or []) if line and line.strip())
        if joined:
            if len(joined) < 4:
                findings.append(
                    Warning(
                        code="SHORT_ADDRESS",
                        field=f"addresses[{idx}]",
                        message="Address looks very short — verify against the card.",
                        severity="warning",
                    )
                )
            else:
                w = _text_noise_warning(
                    f"addresses[{idx}]", joined, "Address", require_letter=True
                )
                if w:
                    findings.append(w)

    for key, ef in (contact.extra_fields or {}).items():
        val = (getattr(ef, "value", None) or "").strip()
        if val:
            w = _judge_extra_field(key, val)
            if w:
                findings.append(w)

    # Convert grounded Tier-2 LLM judge warnings
    parsed_llm: list[Warning] = []
    for item in llm_warnings or []:
        if isinstance(item, Warning):
            parsed_llm.append(item)
        elif isinstance(item, dict) and item.get("field") and item.get("message"):
            suggestion = None
            action = item.get("suggested_action")
            if action:
                suggestion = WarningSuggestion(
                    action=action,
                    label=item.get("label") or (
                        "Swap Name & Company"
                        if action == "swap_person_company"
                        else "Apply Suggestion"
                    ),
                    target_field=item.get("target_field"),
                    value=item.get("suggested_value"),
                )
            parsed_llm.append(
                Warning(
                    code=str(item.get("code") or "LLM_JUDGE_WARNING"),
                    field=str(item["field"]),
                    message=str(item["message"]),
                    severity="warning",
                    suggestion=suggestion,
                )
            )

    return merge_warnings(findings, parsed_llm)
