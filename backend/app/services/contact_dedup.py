"""
Shared contact deduplication and cross-field cleanup utilities.

Prevents the same email address, phone number, or website from appearing
multiple times inside list fields or leaking into extra_fields / addresses /
organization / person fields.
"""
from __future__ import annotations

import re
import unicodedata
from typing import Any, Iterable, Optional

from app.schemas.contact import (
    Address,
    Email,
    ExtraField,
    Organization,
    Person,
    Phone,
    Website,
    _clean_email_str,
    _deduplicate_emails_list,
    _deduplicate_phones_list,
    _deduplicate_websites_list,
    _is_duplicate_phone,
    _record_phone,
    _resolve_e164,
    canonical_website_key,
    confidence_level,
)

EMAIL_EXACT_RE = re.compile(
    r"^(?:mailto:)?[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$",
    re.IGNORECASE,
)

_FIELD_LABEL_PREFIX_RE = re.compile(
    r"^(?:whats\s*app|wa|mob(?:ile)?|ph(?:one)?|tel(?:ephone)?|cell|fax|"
    r"g\s*pay|google\s*pay|phone\s*pe|paytm|bhim|"
    r"office|home|landline|direct|primary|secondary|"
    r"alt(?:ernate)?(?:\s*contact|\s*no|\s*number)?|helpline|toll[\s-]*free|"
    r"contact(?:\s*no|\s*number)?|e-?mail|mail|web(?:site)?|url|call)\s*[:.\-]?\s*",
    re.IGNORECASE,
)

_EMAIL_KEY_NAMES = {
    "email",
    "e_mail",
    "mail",
    "alternate_email",
    "secondary_email",
    "office_email",
    "personal_email",
    "work_email",
    "support_email",
    "sales_email",
    "contact_email",
}

_JOB_TITLE_KEY_NAMES = {
    "role",
    "job_title",
    "person_job_title",
    "person_role",
    "job_role",
    "designation",
    "position",
    "occupation",
    "title",
}


def normalize_unicode_digits(text: str) -> str:
    """Convert non-ASCII Unicode decimal digits (e.g. Devanagari, Arabic-Indic) to ASCII digits."""
    if not text:
        return text
    out = []
    for ch in text:
        if ch.isascii() or not ch.isdigit():
            out.append(ch)
        else:
            try:
                out.append(str(unicodedata.digit(ch)))
            except ValueError:
                out.append(ch)
    return "".join(out)


def _strip_label_prefixes(text: str) -> str:
    cleaned = (text or "").strip()
    while True:
        updated = _FIELD_LABEL_PREFIX_RE.sub("", cleaned).strip()
        if updated == cleaned:
            return updated
        cleaned = updated


def _build_phone_lookup(
    phones: Iterable[Phone],
) -> tuple[set[str], set[str], dict[str, set[Optional[str]]]]:
    seen_e164: set[str] = set()
    seen_digits: set[str] = set()
    seen_last10: dict[str, set[Optional[str]]] = {}
    for p in phones:
        raw_val = (getattr(p, "raw", None) or "").strip()
        if not raw_val:
            continue
        raw_ascii = normalize_unicode_digits(raw_val)
        e164 = _resolve_e164(raw_ascii, getattr(p, "normalized", None))
        digits = re.sub(r"\D", "", raw_ascii)
        norm_digits = re.sub(r"\D", "", e164) if e164 else digits
        last10 = (
            norm_digits[-10:]
            if len(norm_digits) >= 10
            else (digits[-10:] if len(digits) >= 10 else digits)
        )
        _record_phone(e164, digits, last10, seen_e164,
                      seen_digits, seen_last10)
    return seen_e164, seen_digits, seen_last10


def _matches_known_phone(
    text: str,
    seen_e164: set[str],
    seen_digits: set[str],
    seen_last10: dict[str, set[Optional[str]]],
) -> bool:
    """Return True if text is purely a phone number (or slash/comma list thereof) already in phones."""
    candidate = normalize_unicode_digits(_strip_label_prefixes(text))
    if not candidate or "@" in candidate:
        return False
    # Ignore URL strings so social handles/links aren't misclassified as bare phones
    if re.search(r"https?://|www\.|wa\.me/", candidate, re.IGNORECASE):
        return False
    # Reject strings containing words/letters (e.g. street addresses, UPI notes)
    if any(unicodedata.category(ch)[0] == "L" for ch in candidate):
        return False

    # Split slash/pipe/comma-separated segments, stripping per-segment labels like "Fax: ..."
    raw_parts = [p.strip() for p in re.split(
        r"[/|;,]+", candidate) if p.strip()]
    parts = [_strip_label_prefixes(p) for p in raw_parts]
    parts = [p for p in parts if p]
    if not parts:
        return False

    matched_any = False
    for part in parts:
        if any(unicodedata.category(ch)[0] == "L" for ch in part):
            return False
        digits = re.sub(r"\D", "", part)
        if len(digits) < 7:
            return False
        e164 = _resolve_e164(part, None)
        norm_digits = re.sub(r"\D", "", e164) if e164 else digits
        last10 = (
            norm_digits[-10:]
            if len(norm_digits) >= 10
            else (digits[-10:] if len(digits) >= 10 else digits)
        )
        if not _is_duplicate_phone(
            e164, digits, last10, seen_e164, seen_digits, seen_last10
        ):
            return False
        matched_any = True
    return matched_any


def _is_redundant_segment(
    segment: str,
    email_keys: set[str],
    website_keys: set[str],
    phone_lookup: tuple[set[str], set[str], dict[str, set[Optional[str]]]],
) -> bool:
    cleaned = _strip_label_prefixes(segment)
    if not cleaned:
        return True
    cleaned_email = _clean_email_str(cleaned)
    if EMAIL_EXACT_RE.match(cleaned) and cleaned_email.lower() in email_keys:
        return True
    site_key = canonical_website_key(cleaned)
    if site_key and "@" not in cleaned and site_key in website_keys:
        return True
    seen_e164, seen_digits, seen_last10 = phone_lookup
    if _matches_known_phone(segment, seen_e164, seen_digits, seen_last10):
        return True
    return False


def _scrub_extra_value(
    value: str,
    email_keys: set[str],
    website_keys: set[str],
    phone_lookup: tuple[set[str], set[str], dict[str, set[Optional[str]]]],
) -> Optional[str]:
    if _is_redundant_segment(value, email_keys, website_keys, phone_lookup):
        return None

    # Handle structured multi-part extra values delimited by pipes, semicolons, or newlines
    if any(sep in value for sep in ("|", ";", "\n")):
        sep = "\n" if "\n" in value else ("|" if "|" in value else ";")
        kept = [
            seg.strip()
            for seg in re.split(r"[|;\n]+", value)
            if seg.strip()
            and not _is_redundant_segment(seg, email_keys, website_keys, phone_lookup)
        ]
        if not kept:
            return None
        joiner = "\n" if sep == "\n" else " | "
        return joiner.join(kept)

    return value


def merge_and_deduplicate_contact_fields(
    deterministic: dict[str, Any],
    llm_fields: dict[str, Any],
) -> dict[str, Any]:
    """
    Merge deterministic parser outputs with LLM semantic fields and remove
    duplicates within and across emails, phones, websites, extra_fields,
    addresses, person, and organization.
    """
    person: Person = llm_fields.get("person") or Person(source="llm")
    organization: Organization = llm_fields.get(
        "organization") or Organization(source="llm")
    addresses: list[Address] = list(llm_fields.get("addresses") or [])
    raw_extras: dict[str, ExtraField] = dict(
        llm_fields.get("extra_fields") or {})

    # 1. Merge & deduplicate emails (deterministic first, then LLM, then email extra_fields)
    merged_emails: list[Email] = list(deterministic.get("emails") or [])
    merged_emails.extend(llm_fields.get("emails") or [])

    remaining_extras: dict[str, ExtraField] = {}
    for key, ef in raw_extras.items():
        val = (getattr(ef, "value", None) or "").strip()
        if not val:
            continue
        cleaned_email = _clean_email_str(_strip_label_prefixes(val))
        if EMAIL_EXACT_RE.match(_strip_label_prefixes(val)) and key in _EMAIL_KEY_NAMES:
            conf = float(getattr(ef, "confidence", 0.85) or 0.85)
            merged_emails.append(
                Email(
                    value=cleaned_email,
                    confidence=conf,
                    level=confidence_level(conf),
                    source="llm",
                )
            )
            continue
        remaining_extras[key] = ef

    emails = _deduplicate_emails_list(merged_emails, validate=False) or []
    email_keys = {e.value.lower() for e in emails if getattr(e, "value", None)}
    email_domains = {
        e.value.split("@", 1)[1].lower()
        for e in emails
        if getattr(e, "value", None) and "@" in e.value
    }

    # 2. Merge & deduplicate websites (skip email domains unless www/http/path)
    merged_websites: list[Website] = list(deterministic.get("websites") or [])
    for w in llm_fields.get("websites") or []:
        raw_url = (getattr(w, "raw", None) or "").strip()
        if not raw_url or "@" in raw_url:
            continue
        bare_key = canonical_website_key(raw_url)
        if (
            bare_key in email_domains
            and not raw_url.lower().startswith(("www.", "http://", "https://"))
        ):
            continue
        merged_websites.append(w)
    websites = _deduplicate_websites_list(
        merged_websites, validate=False) or []
    website_keys = {
        canonical_website_key(getattr(w, "normalized", None)
                              or getattr(w, "raw", None))
        for w in websites
    }
    website_keys.discard("")

    # 3. Deduplicate phones
    raw_phones: list[Phone] = []
    for p in deterministic.get("phones") or []:
        if p and getattr(p, "raw", None):
            p.raw = normalize_unicode_digits(p.raw.strip())
            raw_phones.append(p)
    phones = _deduplicate_phones_list(raw_phones, validate=False) or []
    phone_lookup = _build_phone_lookup(phones)

    # 4. Scrub redundant emails / phones / websites out of extra_fields,
    #    and promote/deduplicate job-title aliases into organization.job_title.
    cleaned_extras: dict[str, ExtraField] = {}
    for key, ef in remaining_extras.items():
        val = (getattr(ef, "value", None) or "").strip()
        scrubbed = _scrub_extra_value(
            val, email_keys, website_keys, phone_lookup)
        if not scrubbed:
            continue

        norm_key = re.sub(r"[^a-z0-9_]+", "_", key.casefold()).strip("_")
        if norm_key in _JOB_TITLE_KEY_NAMES:
            existing_title = (
                getattr(organization, "job_title", None) or "").strip()
            if not existing_title:
                organization.job_title = scrubbed
                if not (getattr(organization, "confidence", 0.0) or 0.0):
                    conf = float(getattr(ef, "confidence", 0.85) or 0.85)
                    organization.confidence = conf
                    organization.level = confidence_level(conf)
                continue
            if scrubbed.casefold() == existing_title.casefold():
                continue

        ef.value = scrubbed
        cleaned_extras[key] = ef

    # 5. Scrub redundant standalone phone / email / website lines from addresses
    cleaned_addresses: list[Address] = []
    for addr in addresses:
        kept_lines = [
            line.strip()
            for line in (getattr(addr, "display_lines", None) or [])
            if line
            and line.strip()
            and not _is_redundant_segment(line, email_keys, website_keys, phone_lookup)
        ]
        addr.display_lines = kept_lines
        if kept_lines or any(
            getattr(addr, field, None)
            for field in ("locality", "region", "postal_code", "country")
        ):
            cleaned_addresses.append(addr)

    # 6. Guard against email/phone leaking into person or organization scalar fields
    for field_name in ("display_name", "given_name", "family_name"):
        val = getattr(person, field_name, None)
        if val and _is_redundant_segment(val, email_keys, set(), phone_lookup):
            setattr(person, field_name, None)

    for field_name in ("name", "department", "job_title"):
        val = getattr(organization, field_name, None)
        if val and _is_redundant_segment(val, email_keys, set(), phone_lookup):
            setattr(organization, field_name, None)

    return {
        "person": person,
        "organization": organization,
        "addresses": cleaned_addresses,
        "phones": phones,
        "emails": emails,
        "websites": websites,
        "extra_fields": cleaned_extras,
    }
