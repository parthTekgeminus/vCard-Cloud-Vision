"""
Deterministic extraction: runs BEFORE the LLM (PRD 2.2, FR-EXT-003).
Email, phone, URL are parsed with high-accuracy regex/validators and libphonenumber.
"""
from __future__ import annotations

import re
import unicodedata
from typing import List
import phonenumbers

from app.schemas.contact import (
    Email,
    Phone,
    Website,
    _clean_email_str,
    _is_duplicate_phone,
    _record_phone,
    canonical_website_key,
    confidence_level,
)
from app.services.contact_dedup import normalize_unicode_digits

_URL_MASK_RE = re.compile(
    r"(?:https?://|www\.|wa\.me/|t\.me/)[^\s,;]+",
    re.IGNORECASE,
)

# Matches standard emails as well as OCR-spaced patterns (e.g. "john @ company.com")
EMAIL_RE = re.compile(
    r"[a-zA-Z0-9._%+-]+(?:\s*@\s*|\s*\[at\]\s*|\s*\(at\)\s*)[a-zA-Z0-9._-]+\.[a-zA-Z]{2,}",
    re.IGNORECASE,
)

# Comprehensive URL & domain matcher supporting:
# - Standard prefixes (https://, http://, www.)
# - Underscores in domain names (e.g. local_business_domain.com)
# - Subdomains (e.g. careers.amazon.com, portal.oracle.com)
# - Multi-part country domains (e.g. .co.in, .org.in, .co.uk, .com.au, .gov.in)
# - 1000+ modern generic TLDs (.tech, .solutions, .global, .app, .cloud, .digital, .design, etc.)
# - Common business domains (oracle.com, amazon.com, apple.com)
COMMON_TLDS = (
    r"com|org|net|co|in|io|ai|biz|info|edu|gov|me|us|uk|ca|au|de|fr|jp|cn|sg|ae|sa|ru|br|mx|nz|za|"
    r"tech|solutions|global|app|cloud|digital|design|agency|store|site|dev|pro|online|company|services|"
    r"consulting|group|media|space|live|center|academy|world|network|studio|club|xyz|cc|tv|link|ltd|"
    r"co\.in|org\.in|net\.in|gen\.in|ac\.in|gov\.in|co\.uk|org\.uk|com\.au|com\.sg|co\.nz|co\.za|com\.br"
)

URL_RE = re.compile(
    rf"(?:https?://|www\.)[a-zA-Z0-9_.-]+\.[a-zA-Z]{{2,}}(?:/[^\s,;]*)?|"
    rf"\b[a-zA-Z0-9_.-]+\.(?:{COMMON_TLDS})(?:/[^\s,;]*)?\b",
    re.IGNORECASE,
)

# Loose candidate matcher for phone-like sequences; libphonenumber validates afterwards.
PHONE_CANDIDATE_RE = re.compile(r"[+#()\d][\d \t().-]{6,}\d")


def extract_emails(text: str) -> List[Email]:
    if not text:
        return []
    text = unicodedata.normalize("NFC", text)
    found, seen = [], set()
    for m in EMAIL_RE.finditer(text):
        raw = m.group(0).strip().rstrip(".,;:")
        # Normalize any OCR-inserted spaces or [at] / (at)
        cleaned = re.sub(r"\s*\[at\]\s*|\s*\(at\)\s*", "@", raw, flags=re.IGNORECASE)
        cleaned = re.sub(r"\s*@\s*", "@", cleaned)
        cleaned = _clean_email_str(cleaned)
        key = cleaned.lower()
        if key in seen or "@" not in cleaned:
            continue
        # Ensure valid domain part after @
        parts = cleaned.split("@")
        if len(parts) == 2 and "." in parts[1]:
            seen.add(key)
            found.append(
                Email(
                    value=cleaned,
                    confidence=0.99,
                    level=confidence_level(0.99),
                    source="deterministic",
                )
            )
    return found


def extract_websites(text: str, known_emails: List[str] | None = None) -> List[Website]:
    """Extract valid website URLs and domains while ignoring standalone email fragments."""
    if not text:
        return []
    text = unicodedata.normalize("NFC", text)
    found, seen = [], set()
    known_emails = known_emails or []
    email_domains = {e.split("@")[-1].lower() for e in known_emails if "@" in e}

    for m in URL_RE.finditer(text):
        raw = m.group(0).strip().rstrip(".,;:)(")
        if "@" in raw:
            continue

        # Extract clean domain name and canonical dedup key (strips http(s)://, www., trailing /)
        bare = (
            raw.lower()
            .replace("https://", "")
            .replace("http://", "")
            .split("/")[0]
            .strip()
        )
        bare_domain = bare.replace("www.", "")
        canonical_key = canonical_website_key(raw)

        # Skip standalone email domain if it's not explicitly formatted with www or http
        if (
            bare_domain in email_domains
            and not (raw.lower().startswith("www.") or raw.lower().startswith("http"))
        ):
            continue

        if not canonical_key or canonical_key in seen or len(bare_domain) < 4 or "." not in bare_domain:
            continue

        seen.add(canonical_key)
        normalized = raw if raw.lower().startswith("http") else f"https://{raw}"
        found.append(
            Website(
                raw=raw,
                normalized=normalized,
                confidence=0.95,
                level=confidence_level(0.95),
                source="deterministic",
            )
        )
    return found


def _fix_ocr_digits(text: str) -> str:
    """Fix common OCR misreads in digit-like sequences (e.g. 'O'→'0', 'l'→'1')."""
    def _fix_chunk(m: re.Match) -> str:
        s = m.group(0)
        digit_count = sum(c.isdigit() or c in '+' for c in s)
        total_alnum = sum(c.isalnum() or c in '+' for c in s)
        if total_alnum > 0 and digit_count / total_alnum < 0.6:
            return s  # mostly letters — don't corrupt
        s = s.replace("O", "0").replace("o", "0")
        s = s.replace("l", "1").replace("I", "1")
        s = s.replace("S", "5").replace("B", "8")
        return s

    return re.sub(r"[\d+OoIlSB][\d \t().OoIlSB-]{5,}", _fix_chunk, text)


# Common phone-line label prefixes that OCR concatenates with the number.
_PHONE_LABEL_RE = re.compile(
    r"\b(?:Tel(?:ephone)?|Ph(?:one)?|Mobile|Mob|Cell|Fax|[TMFC])\s*[:.]?\s*",
    re.IGNORECASE,
)


def _try_parse_phone(
    raw: str,
    default_region: str,
    seen_e164: set,
    seen_digits: set,
    seen_last10: dict,
    found: list,
    confidence: float = 0.97,
) -> bool:
    """Attempt to parse a single raw phone string using libphonenumber."""
    ascii_raw = normalize_unicode_digits(raw.strip())
    cleaned = re.sub(r"[()]", "", ascii_raw)
    cleaned = re.sub(r"\+\s+", "+", cleaned)
    try:
        parsed = phonenumbers.parse(cleaned, default_region)
        if phonenumbers.is_valid_number(parsed):
            normalized = phonenumbers.format_number(
                parsed, phonenumbers.PhoneNumberFormat.E164
            )
            clean_digits = re.sub(r"\D", "", normalized)
            last10 = clean_digits[-10:] if len(clean_digits) >= 10 else clean_digits
            raw_digits = re.sub(r"\D", "", ascii_raw)

            if _is_duplicate_phone(
                normalized, raw_digits, last10, seen_e164, seen_digits, seen_last10
            ):
                return True  # Already captured without duplicating

            _record_phone(
                normalized, raw_digits, last10, seen_e164, seen_digits, seen_last10
            )
            found.append(
                Phone(
                    raw=ascii_raw,
                    normalized=normalized,
                    confidence=confidence,
                    level=confidence_level(confidence),
                    source="deterministic",
                )
            )
            return True
    except phonenumbers.NumberParseException:
        pass
    return False


def extract_phones(text: str, default_region: str = "IN") -> List[Phone]:
    """
    Strictly validates and normalizes phone numbers across international regions.
    """
    if not text:
        return []
    # Mask email addresses and URLs before matching phone candidates so numeric email
    # usernames (e.g. 9820123456@gmail.com) or URL paths don't leak into phones[].
    masked_text = EMAIL_RE.sub(" ", text)
    masked_text = _URL_MASK_RE.sub(" ", masked_text)
    cleaned_text = _PHONE_LABEL_RE.sub(" ", masked_text)
    cleaned_text = _fix_ocr_digits(cleaned_text)

    found: List[Phone] = []
    seen_e164: set[str] = set()
    seen_digits: set[str] = set()
    seen_last10: dict = {}
    regions_to_try = [default_region, "US", "GB", "AE", "SA", "CN", "SG", "DE", "FR"]

    for m in PHONE_CANDIDATE_RE.finditer(cleaned_text):
        raw = m.group(0).strip()
        raw = re.sub(r"^#", "+", raw)
        raw = re.sub(r"[()]", "", raw)
        raw = re.sub(r"\+\s+", "+", raw)
        digits = re.sub(r"\D", "", normalize_unicode_digits(raw))
        if len(digits) < 7:
            continue

        parsed_ok = False
        for region in regions_to_try:
            if _try_parse_phone(
                raw, region, seen_e164, seen_digits, seen_last10, found, 0.97
            ):
                parsed_ok = True
                break

        if not parsed_ok and len(digits) > 15:
            sub_parts = re.split(r"[/|]+|\s{2,}", raw)
            for part in sub_parts:
                part = part.strip()
                if len(re.sub(r"\D", "", normalize_unicode_digits(part))) >= 7:
                    for region in regions_to_try:
                        if _try_parse_phone(
                            part, region, seen_e164, seen_digits, seen_last10, found, 0.90
                        ):
                            break

    return found


def run_deterministic_parsers(ocr_text: str, field_texts: "dict[str, str] | None" = None) -> dict:
    """
    Runs deterministic email, phone, and website extraction on OCR text.
    """
    field_texts = field_texts or {}

    emails = extract_emails(field_texts.get("email", "")) or extract_emails(ocr_text)
    phones = extract_phones(field_texts.get("phone", "")) or extract_phones(ocr_text)

    website_text = field_texts.get("website", "").replace("\n", "").replace(" ", "")
    website_source = website_text + "\n" + ocr_text
    websites = extract_websites(website_source, [e.value for e in emails])

    return {"emails": emails, "websites": websites, "phones": phones}
