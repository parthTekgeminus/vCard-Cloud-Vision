"""
Deterministic extraction: runs BEFORE the LLM (PRD 2.2, FR-EXT-003).
Email, phone, URL are cheap and reliable to find with regex/validators,
so we grab them here and never ask the LLM to re-derive them.
"""
import re
from typing import List
import phonenumbers

from app.schemas.contact import Email, Phone, Website, confidence_level

EMAIL_RE = re.compile(r"[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}")

# Matches things like "www.abc.com", "abc.com", "https://abc.in/x"
# Explicitly uses a list of common TLDs to avoid false positives like "abctech.example"
URL_RE = re.compile(
    r"((?:https?://|www\.)?[a-zA-Z0-9-]+\.(?:com|org|net|co|in|io|ai|biz|info|edu|gov|me|us|uk|ca|au)(?:\.[a-zA-Z]{2,})?(?:/[^\s]*)?)"
)

# Loose candidate matcher for phone-like sequences; phonenumbers library
# does the real validation afterwards.
PHONE_CANDIDATE_RE = re.compile(r"[+()\d][\d\s().-]{6,}\d")


def extract_emails(text: str) -> List[Email]:
    found, seen = [], set()
    for m in EMAIL_RE.finditer(text):
        value = m.group(0).strip().rstrip(".,;")
        key = value.lower()
        if key in seen:
            continue
        seen.add(key)
        found.append(Email(value=value, confidence=0.99, level=confidence_level(0.99),
                           source="deterministic"))
    return found


def extract_websites(text: str, known_emails: List[str]) -> List[Website]:
    """Skip anything that's really an email address's domain fragment."""
    found, seen = [], set()
    email_domains = {e.split("@")[-1].lower() for e in known_emails}

    for m in URL_RE.finditer(text):
        raw = m.group(0).strip().rstrip(".,;")
        if "@" in raw:
            continue

        bare = raw.lower().replace(
            "https://", "").replace("http://", "").split("/")[0]
        bare_domain = bare.replace("www.", "")

        # Don't extract standalone email domains as websites unless they start with www. or http
        if bare_domain in email_domains and not (raw.lower().startswith("www.") or raw.lower().startswith("http")):
            continue

        if bare in seen:
            continue
        seen.add(bare)
        normalized = raw if raw.startswith("http") else f"https://{raw}"
        found.append(Website(raw=raw, normalized=normalized, confidence=0.9,
                             level=confidence_level(0.9), source="deterministic"))
    return found


def extract_phones(text: str, default_region: str = "IN") -> List[Phone]:
    """
    Uses Google's libphonenumber (via the `phonenumbers` package) to strictly validate
    and normalize candidates. Only valid numbers are extracted.
    """
    found, seen = [], set()
    for m in PHONE_CANDIDATE_RE.finditer(text):
        raw = m.group(0).strip()
        # Clean up OCR artifacts and special chars the user requested to remove
        raw = re.sub(r"[()]", "", raw)
        raw = re.sub(r"\+\s+", "+", raw)
        digits = re.sub(r"\D", "", raw)
        if len(digits) < 7:
            continue

        if len(digits) > 15:
            # Too long to be a single E.164 number. It's likely glued numbers.
            chunk_size = 10
            if len(digits) % 10 == 0:
                chunk_size = 10
            elif len(digits) % 11 == 0:
                chunk_size = 11
            elif len(digits) % 12 == 0:
                chunk_size = 12
            elif len(digits) % 13 == 0:
                chunk_size = 13
            else:
                chunk_size = 0

            if chunk_size > 0:
                chunks = [digits[i:i+chunk_size]
                          for i in range(0, len(digits), chunk_size)]
            else:
                chunks = re.findall(r"\d{10,12}", digits)

            valid_found = False
            for chunk in chunks:
                try:
                    parsed = phonenumbers.parse(chunk, default_region)
                    if phonenumbers.is_valid_number(parsed):
                        normalized = phonenumbers.format_number(
                            parsed, phonenumbers.PhoneNumberFormat.E164)
                        if normalized not in seen:
                            seen.add(normalized)
                            found.append(Phone(raw=chunk, normalized=normalized, confidence=0.85, level=confidence_level(
                                0.85), source="deterministic"))
                            valid_found = True
                except phonenumbers.NumberParseException:
                    pass

            if valid_found:
                continue
        try:
            parsed = phonenumbers.parse(raw, default_region)
            if phonenumbers.is_valid_number(parsed):
                normalized = phonenumbers.format_number(
                    parsed, phonenumbers.PhoneNumberFormat.E164
                )
                if normalized in seen:
                    continue
                seen.add(normalized)
                found.append(Phone(raw=raw, normalized=normalized, confidence=0.97,
                                   level=confidence_level(0.97), source="deterministic"))
        except phonenumbers.NumberParseException:
            pass

    return found


def run_deterministic_parsers(ocr_text: str, field_texts: "dict[str, str] | None" = None) -> dict:
    """
    field_texts, when provided, holds OCR text read from YOLO-detected field
    crops (detection.py): {"email": "...", "phone": "...", "website": "..."}.
    That text is far cleaner than the full-card OCR (no neighbouring fields
    to confuse the regex), so we run the same extractors on it first and
    only fall back to the whole-card text for anything it didn't find —
    this is what actually fixes low-accuracy email/phone extraction, since
    the regexes themselves haven't changed, only how clean their input is.
    """
    field_texts = field_texts or {}

    emails = extract_emails(field_texts.get(
        "email", "")) or extract_emails(ocr_text)
    phones = extract_phones(field_texts.get(
        "phone", "")) or extract_phones(ocr_text)

    website_text = field_texts.get(
        "website", "").replace("\n", "").replace(" ", "")
    website_source = website_text + "\n" + ocr_text
    websites = extract_websites(website_source, [e.value for e in emails])

    return {"emails": emails, "websites": websites, "phones": phones}
