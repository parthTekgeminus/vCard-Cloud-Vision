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

import phonenumbers

from app.schemas.contact import (
    Address,
    Email,
    ExtraField,
    Organization,
    Person,
    Phone,
    Website,
    _clean_email_str,
    _is_duplicate_phone,
    _record_phone,
    _resolve_e164,
    canonical_website_key,
    confidence_level,
    validate_email_address,
    validate_website_url,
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

_COUNTRY_NAME_TO_REGION = {
    "india": "IN", "bharat": "IN",
    "united states": "US", "united states of america": "US", "usa": "US", "u.s.a": "US", "u.s": "US",
    "united kingdom": "GB", "uk": "GB", "u.k": "GB", "great britain": "GB", "england": "GB",
    "canada": "CA", "australia": "AU", "new zealand": "NZ",
    "singapore": "SG", "uae": "AE", "united arab emirates": "AE", "saudi arabia": "SA",
    "germany": "DE", "france": "FR", "japan": "JP", "china": "CN",
    "brazil": "BR", "mexico": "MX", "south africa": "ZA",
}

# Arabic country names as printed in addresses; matched as substrings so that
# "المملكة العربية السعودية" and "السعودية" both work. Plain "عمان" is left out:
# it is also Amman, the capital of Jordan.
_ARABIC_COUNTRY_TO_REGION = [
    ("السعودية", "SA"), ("الإمارات", "AE"), ("البحرين", "BH"), ("سلطنة عمان", "OM"), ("عُمان", "OM"),
    ("مصر", "EG"), ("الأردن", "JO"), ("تونس", "TN"), ("التونسية", "TN"), ("الكويت", "KW"),
    ("قطر", "QA"), ("العراق", "IQ"), ("المغرب", "MA"), ("لبنان", "LB"), ("اللبنانية", "LB"),
    ("سوريا", "SY"), ("السورية", "SY"), ("الجزائر", "DZ"), ("الجزائرية", "DZ"), ("ليبيا", "LY"),
    ("السودان", "SD"), ("اليمن", "YE"), ("اليمنية", "YE"), ("فلسطين", "PS"),
]


def _infer_region_from_addresses(addresses: list[Address]) -> Optional[str]:
    """Return an ISO-2 region only when an explicit country is printed in addresses."""
    for addr in addresses:
        raw_country = (getattr(addr, "country", None) or "").strip()
        if not raw_country:
            continue
        upper = raw_country.upper().rstrip(".")
        if len(upper) == 2 and upper in phonenumbers.SUPPORTED_REGIONS:
            return upper
        key = raw_country.casefold().rstrip(".")
        if key in _COUNTRY_NAME_TO_REGION:
            return _COUNTRY_NAME_TO_REGION[key]
        for name, region in _ARABIC_COUNTRY_TO_REGION:
            if name in raw_country:
                return region
    return None


def _address_dedup_key(addr: Address) -> str:
    parts = [
        *(getattr(addr, "display_lines", None) or []),
        getattr(addr, "locality", None) or "",
        getattr(addr, "region", None) or "",
        getattr(addr, "postal_code", None) or "",
        getattr(addr, "country", None) or "",
    ]
    return re.sub(r"\W+", " ", " ".join(parts).casefold()).strip()


def _make_warning(field: str, code: str, message: str) -> dict[str, Any]:
    return {
        "field": field,
        "code": code,
        "message": message,
        "suggested_action": None,
        "target_field": None,
        "suggested_value": None,
        "label": None,
    }


def _normalize_phone_entry(
    raw_val: str,
    default_region: Optional[str],
) -> tuple[Optional[str], Optional[str], Optional[str]]:
    """
    Validate and optionally normalize a phone string to E.164 without altering digits
    or guessing a country code when evidence is insufficient.
    Returns (normalized_e164, warning_code, warning_message).
    """
    ascii_val = normalize_unicode_digits(raw_val)
    cleaned = re.sub(r"[()]", "", ascii_val.strip())
    cleaned = re.sub(r"\+\s+", "+", cleaned)
    digits = re.sub(r"\D", "", cleaned)
    if len(digits) < 5:
        return None, "INVALID_PHONE", "Phone number appears incomplete or invalid — please verify."

    has_plus = cleaned.startswith("+")
    if not has_plus and not default_region:
        return (
            None,
            "AMBIGUOUS_PHONE_REGION",
            "Missing country code and no country detected on card — please verify.",
        )

    parse_region = None if has_plus else default_region
    try:
        parsed = phonenumbers.parse(cleaned, parse_region)
        if phonenumbers.is_valid_number(parsed):
            return (
                phonenumbers.format_number(parsed, phonenumbers.PhoneNumberFormat.E164),
                None,
                None,
            )
    except phonenumbers.NumberParseException:
        pass
    return None, "INVALID_PHONE", "Phone number format could not be validated — please verify."


def merge_and_deduplicate_contact_fields(
    llm_fields: dict[str, Any],
    *,
    default_region: Optional[str] = None,
) -> dict[str, Any]:
    """
    Validate, normalize, and deduplicate LLM-extracted contact fields without
    discarding uncertain values or inventing missing country codes.
    """
    person: Person = llm_fields.get("person") or Person(source="llm")
    organization: Organization = llm_fields.get("organization") or Organization(source="llm")
    addresses: list[Address] = list(llm_fields.get("addresses") or [])
    raw_extras: dict[str, ExtraField] = dict(llm_fields.get("extra_fields") or {})
    warnings: list[dict[str, Any]] = list(llm_fields.get("warnings") or [])

    region = (default_region or "").upper() or _infer_region_from_addresses(addresses)

    # 1. Emails: promote email-keyed extra_fields, validate, normalize whitespace/mailto, deduplicate
    candidate_emails: list[Email] = list(llm_fields.get("emails") or [])
    remaining_extras: dict[str, ExtraField] = {}
    for key, ef in raw_extras.items():
        val = (getattr(ef, "value", None) or "").strip()
        if not val:
            continue
        stripped = _strip_label_prefixes(val)
        if EMAIL_EXACT_RE.match(stripped) and key in _EMAIL_KEY_NAMES:
            conf = float(getattr(ef, "confidence", 0.85) or 0.85)
            candidate_emails.append(
                Email(
                    value=_clean_email_str(stripped),
                    confidence=conf,
                    level=confidence_level(conf),
                    source="llm",
                )
            )
            continue
        remaining_extras[key] = ef

    emails: list[Email] = []
    seen_emails: set[str] = set()
    for e in candidate_emails:
        raw_email = (getattr(e, "value", None) or "").strip()
        if not raw_email:
            continue
        cleaned = _clean_email_str(raw_email)
        try:
            validated = validate_email_address(cleaned) or cleaned
            e.value = validated
        except ValueError:
            # Keep raw value for human review instead of deleting
            e.value = cleaned
            conf = min(float(getattr(e, "confidence", 0.5) or 0.5), 0.5)
            e.confidence = conf
            e.level = confidence_level(conf)
            warnings.append(
                _make_warning(
                    f"emails[{len(emails)}]",
                    "INVALID_EMAIL",
                    f"Email '{cleaned}' may be malformed — please verify.",
                )
            )
        key = e.value.casefold()
        if key in seen_emails:
            continue
        seen_emails.add(key)
        emails.append(e)

    email_keys = {e.value.lower() for e in emails if getattr(e, "value", None)}
    email_domains = {
        e.value.split("@", 1)[1].lower()
        for e in emails
        if getattr(e, "value", None) and "@" in e.value
    }

    # 2. Websites: skip email domains unless explicit www/http, validate, normalize scheme, deduplicate
    websites: list[Website] = []
    seen_sites: set[str] = set()
    for w in llm_fields.get("websites") or []:
        raw_url = (getattr(w, "raw", None) or "").strip()
        if not raw_url or "@" in raw_url:
            continue
        bare_key = canonical_website_key(raw_url)
        if bare_key in email_domains and not raw_url.lower().startswith(("www.", "http://", "https://")):
            continue
        if not bare_key or bare_key in seen_sites:
            continue
        seen_sites.add(bare_key)
        w.raw = raw_url
        try:
            validated_url = validate_website_url(raw_url) or raw_url
            w.normalized = (
                validated_url
                if validated_url.lower().startswith(("http://", "https://"))
                else f"https://{validated_url}"
            )
        except ValueError:
            w.normalized = None
            conf = min(float(getattr(w, "confidence", 0.5) or 0.5), 0.5)
            w.confidence = conf
            w.level = confidence_level(conf)
            warnings.append(
                _make_warning(
                    f"websites[{len(websites)}]",
                    "INVALID_WEBSITE",
                    f"Website '{raw_url}' may be malformed — please verify.",
                )
            )
        websites.append(w)

    website_keys = {
        canonical_website_key(getattr(w, "normalized", None) or getattr(w, "raw", None))
        for w in websites
    }
    website_keys.discard("")

    # 3. Phones: preserve raw, normalize via libphonenumber only with country evidence, deduplicate
    phones: list[Phone] = []
    seen_e164: set[str] = set()
    seen_digits: set[str] = set()
    seen_last10: dict[str, set[Optional[str]]] = {}
    for p in llm_fields.get("phones") or []:
        raw_phone = (getattr(p, "raw", None) or "").strip()
        if not raw_phone:
            continue
        p.raw = raw_phone
        e164, warn_code, warn_msg = _normalize_phone_entry(raw_phone, region)
        p.normalized = e164
        ascii_digits = re.sub(r"\D", "", normalize_unicode_digits(raw_phone))
        norm_digits = re.sub(r"\D", "", e164) if e164 else ascii_digits
        last10 = (
            norm_digits[-10:]
            if len(norm_digits) >= 10
            else (ascii_digits[-10:] if len(ascii_digits) >= 10 else ascii_digits)
        )
        if _is_duplicate_phone(e164, ascii_digits, last10, seen_e164, seen_digits, seen_last10):
            continue
        _record_phone(e164, ascii_digits, last10, seen_e164, seen_digits, seen_last10)
        if warn_code and warn_msg:
            conf = min(float(getattr(p, "confidence", 0.5) or 0.5), 0.5)
            p.confidence = conf
            p.level = confidence_level(conf)
            warnings.append(_make_warning(f"phones[{len(phones)}]", warn_code, warn_msg))
        phones.append(p)

    phone_lookup = _build_phone_lookup(phones)

    # 4. Scrub redundant emails / phones / websites out of extra_fields,
    #    and promote job-title aliases into organization.job_title.
    cleaned_extras: dict[str, ExtraField] = {}
    for key, ef in remaining_extras.items():
        val = (getattr(ef, "value", None) or "").strip()
        scrubbed = _scrub_extra_value(val, email_keys, website_keys, phone_lookup)
        if not scrubbed:
            continue

        norm_key = re.sub(r"[^a-z0-9_]+", "_", key.casefold()).strip("_")
        if norm_key in _JOB_TITLE_KEY_NAMES:
            existing_title = (getattr(organization, "job_title", None) or "").strip()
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

    # 5. Scrub redundant standalone phone / email / website lines from addresses and deduplicate
    cleaned_addresses: list[Address] = []
    seen_addresses: set[str] = set()
    for addr in addresses:
        kept_lines = [
            line.strip()
            for line in (getattr(addr, "display_lines", None) or [])
            if line
            and line.strip()
            and not _is_redundant_segment(line, email_keys, website_keys, phone_lookup)
        ]
        addr.display_lines = kept_lines
        if not (
            kept_lines
            or any(
                getattr(addr, field, None)
                for field in ("locality", "region", "postal_code", "country")
            )
        ):
            continue
        addr_key = _address_dedup_key(addr)
        if addr_key and addr_key in seen_addresses:
            continue
        seen_addresses.add(addr_key)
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
        "warnings": warnings,
    }