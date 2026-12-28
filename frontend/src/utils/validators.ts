/**
 * Open-source library-backed validation utilities for Contact forms (Review and Edit).
 * Uses `validator` (MIT) and Unicode character categories instead of hardcoded ASCII regexes.
 */
import validator from "validator";

const ALLOWED_COMPANY_NAME_REGEX =
  /^[\p{L}\p{M}\p{N}\s.,&'\-’‘–—/()+#|।॥:_\u200C\u200D]+$/u;

const CONTROL_CHAR_REGEX = /[\p{Cc}\p{Cf}]/u;
const HTML_SCRIPT_TAG_REGEX =
  /<\s*\/?\s*(?:script|iframe|object|embed|svg|img|style|link)\b/i;

/**
 * Validates multilingual text fields (`Name`, `Job title`, `Department`, `Addresses`, `extra_fields`)
 * without script whitelists: rejects invisible control characters, raw HTML/script tags, and length overflows.
 */
export function validateSafeText(
  value?: string | null,
  fieldLabel = "Field",
  { minLen = 1, maxLen = 200 }: { minLen?: number; maxLen?: number } = {}
): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  if (trimmed.length < minLen) {
    return `${fieldLabel} must be at least ${minLen} characters.`;
  }
  if (trimmed.length > maxLen) {
    return `${fieldLabel} cannot exceed ${maxLen} characters.`;
  }
  for (const ch of trimmed) {
    if (
      ch !== "\n" &&
      ch !== "\t" &&
      ch !== "\u200C" &&
      ch !== "\u200D" &&
      CONTROL_CHAR_REGEX.test(ch)
    ) {
      return `${fieldLabel} contains invalid control characters.`;
    }
  }
  if (HTML_SCRIPT_TAG_REGEX.test(trimmed)) {
    return `${fieldLabel} cannot contain HTML or script tags.`;
  }
  return null;
}

/**
 * Validates a Company name across all Unicode scripts (including Indic combining marks and joiners).
 */
export function validateCompanyName(company?: string | null): string | null {
  if (!company) return null;
  const trimmed = company.trim();
  if (!trimmed) return null;

  if (trimmed.length < 2) {
    return "Company name must be at least 2 characters.";
  }
  if (trimmed.length > 100) {
    return "Company name cannot exceed 100 characters.";
  }
  if (!/[\p{L}\p{N}]/u.test(trimmed)) {
    return "Company name must contain at least one letter or number.";
  }
  if (!ALLOWED_COMPANY_NAME_REGEX.test(trimmed)) {
    return "Company name contains invalid special characters.";
  }
  return null;
}

/**
 * Validates a Phone number:
 * - Rejects letters in any Unicode script.
 * - Restricts formatting characters to digits 0-9, optional leading +, spaces, -, (, ), .
 * - Requires 7 to 15 digits (E.164 bounds); regional plausibility warnings live in fieldJudge.ts.
 */
export function validatePhoneNumber(phone?: string | null): string | null {
  if (!phone) return null;
  const trimmed = phone.trim();
  if (!trimmed) return null;

  if (/\p{L}/u.test(trimmed)) {
    return /\d/.test(trimmed)
      ? "Phone number cannot contain letters or alphanumeric text."
      : "Phone number cannot contain letters.";
  }

  const validPhoneFormat = /^\+?[\p{Nd}\s\-\(\)\.]+$/u;
  if (!validPhoneFormat.test(trimmed)) {
    return "Phone number contains invalid characters. Use digits, spaces, hyphens, and optional '+'.";
  }

  const digitsOnly = trimmed.replace(/[^\p{Nd}]/gu, "");
  if (digitsOnly.length < 7) {
    return "Phone number must contain at least 7 digits.";
  }
  if (digitsOnly.length > 15) {
    return "Phone number cannot exceed 15 digits.";
  }
  return null;
}

/**
 * Validates an Email address using `validator.isEmail` (MIT) with clear contextual errors.
 */
export function validateEmail(email?: string | null): string | null {
  if (!email) return null;
  if (/\s/.test(email)) {
    return "Email address cannot contain spaces.";
  }

  const trimmed = email.trim().replace(/^mailto:/i, "").trim();
  if (!trimmed) return null;

  if (!trimmed.includes("@")) {
    return "Email address must include an '@' symbol.";
  }
  if ((trimmed.match(/@/g) || []).length > 1) {
    return "Email address cannot contain multiple '@' symbols.";
  }

  const [localPart, domainPart] = trimmed.split("@");
  if (!localPart) {
    return "Email address must include a username before '@'.";
  }
  if (!domainPart) {
    return "Email address must include a domain after '@'.";
  }
  if (!domainPart.includes(".")) {
    return "Email domain must include a valid extension (e.g. .com).";
  }

  if (!validator.isEmail(trimmed, { allow_utf8_local_part: true })) {
    return "Please enter a valid email address (e.g. name@company.com).";
  }
  return null;
}

/**
 * Validates a Website URL using `validator.isURL` (MIT) and native `URL` parsing
 * (handles paths, query params, ports, and Unicode/IDN domains).
 */
export function validateWebsite(website?: string | null): string | null {
  if (!website) return null;
  if (/\s/.test(website)) {
    return "Website URL cannot contain spaces.";
  }

  const trimmed = website.trim();
  if (!trimmed) return null;
  if (trimmed.includes("@")) {
    return "Website URL cannot be an email address.";
  }

  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (!parsed.hostname || !parsed.hostname.includes(".")) {
      return "Website domain must include a valid extension (e.g. .com).";
    }
  } catch {
    return "Please enter a valid website URL (e.g. https://company.com or company.com).";
  }

  const ok = validator.isURL(trimmed, {
    protocols: ["http", "https"],
    require_protocol: false,
    require_tld: true,
    allow_underscores: true,
    allow_query_components: true,
    allow_fragments: true,
  });
  if (!ok) {
    return "Please enter a valid website URL (e.g. https://company.com or company.com).";
  }
  return null;
}
