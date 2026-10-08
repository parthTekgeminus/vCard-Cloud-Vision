/**
 * Validation utilities for Contact forms (Edit Contact and Review).
 * Provides clear, contextual error messages for invalid user input.
 */

/**
 * Validates a Company name:
 * - Must contain at least one alphanumeric character (letter or number).
 * - Cannot consist solely of punctuation or random special characters.
 * - Allowed characters: letters, numbers, spaces, and legitimate business punctuation: . , & - ' / ( ) + #
 * - Minimum 2 characters if provided.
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

  // Must contain at least one letter or digit
  const hasAlphanumeric = /[\p{L}\p{N}]/u.test(trimmed);
  if (!hasAlphanumeric) {
    return "Company name must contain at least one letter or number.";
  }

  // Check for allowed characters: letters, numbers, spaces, and business punctuation (. , & - ' / ( ) + #)
  const allowedRegex = /^[\p{L}\p{N}\s.,&'\-/()+#]+$/u;
  if (!allowedRegex.test(trimmed)) {
    return "Company name contains invalid special characters.";
  }

  return null;
}

/**
 * Validates a Phone number:
 * - Rejects pure alphabetic text.
 * - Rejects alphanumeric values (e.g. 123abc456).
 * - Restricts characters strictly to: digits 0-9, optional leading +, and formatting characters: spaces, hyphens -, parentheses ( ), dots .
 * - Requires between 7 and 15 digits (E.164 standard).
 */
export function validatePhoneNumber(phone?: string | null): string | null {
  if (!phone) return null;
  const trimmed = phone.trim();
  if (!trimmed) return null;

  // Check for alphabetic or alphanumeric characters
  if (/[a-zA-Z]/.test(trimmed)) {
    const hasDigits = /\d/.test(trimmed);
    if (hasDigits) {
      return "Phone number cannot contain letters or alphanumeric text.";
    }
    return "Phone number cannot contain letters.";
  }

  // Allowed characters: digits, optional leading +, spaces, -, (, ), .
  const validPhoneFormat = /^\+?[0-9\s\-\(\)\.]+$/;
  if (!validPhoneFormat.test(trimmed)) {
    return "Phone number contains invalid characters. Use digits, spaces, hyphens, and optional '+'.";
  }

  // Extract digits only and verify international digit count (7 to 15 digits)
  const digitsOnly = trimmed.replace(/\D/g, "");
  if (digitsOnly.length < 7) {
    return "Phone number must contain at least 7 digits.";
  }
  if (digitsOnly.length > 15) {
    return "Phone number cannot exceed 15 digits.";
  }

  return null;
}

/**
 * Validates an Email address:
 * - Rejects random text without @ symbol.
 * - Rejects email without username before @ symbol.
 * - Rejects email containing spaces anywhere.
 * - Rejects numeric-only values.
 * - Enforces valid domain with at least a 2-letter extension (e.g. .com, .in).
 */
export function validateEmail(email?: string | null): string | null {
  if (!email) return null;
  // If user entered spaces anywhere
  if (/\s/.test(email)) {
    return "Email address cannot contain spaces.";
  }

  const trimmed = email.trim();
  if (!trimmed) return null;

  if (!trimmed.includes("@")) {
    return "Email address must include an '@' symbol.";
  }

  const atCount = (trimmed.match(/@/g) || []).length;
  if (atCount > 1) {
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

  const domainSegments = domainPart.split(".");
  const tld = domainSegments[domainSegments.length - 1];

  if (!tld || tld.length < 2 || !/^[a-zA-Z]+$/.test(tld)) {
    return "Email domain extension must be at least 2 letters (e.g. .com).";
  }

  if (domainSegments.some((seg) => !seg)) {
    return "Email address contains invalid consecutive dots.";
  }

  // RFC 5322 standard pattern
  const emailRegex = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
  if (!emailRegex.test(trimmed)) {
    return "Please enter a valid email address (e.g. name@company.com).";
  }

  return null;
}

/**
 * Validates a Website URL:
 * - Rejects URLs containing spaces anywhere.
 * - Requires a valid domain with at least a 2-letter TLD (e.g. example.com, https://company.org).
 * - Allows optional http:// or https:// prefix.
 */
export function validateWebsite(website?: string | null): string | null {
  if (!website) return null;
  // If user entered spaces anywhere in the website
  if (/\s/.test(website)) {
    return "Website URL cannot contain spaces.";
  }

  const trimmed = website.trim();
  if (!trimmed) return null;

  // Strip protocol and path/query to check domain
  let domainWithMaybePath = trimmed;
  if (/^https?:\/\//i.test(domainWithMaybePath)) {
    domainWithMaybePath = domainWithMaybePath.replace(/^https?:\/\//i, "");
  }

  if (!domainWithMaybePath) {
    return "Please enter a valid website URL (e.g. https://company.com or company.com).";
  }

  const domain = domainWithMaybePath.split("/")[0].split("?")[0].split("#")[0];

  if (!domain.includes(".")) {
    return "Website domain must include a valid extension (e.g. .com).";
  }

  const domainSegments = domain.split(".");
  const tld = domainSegments[domainSegments.length - 1];

  if (!tld || tld.length < 2 || !/^[a-zA-Z]+$/.test(tld)) {
    return "Website domain extension must be at least 2 letters (e.g. .com).";
  }

  if (domainSegments.some((seg) => !seg)) {
    return "Website URL contains invalid consecutive dots.";
  }

  // General URL/domain regex
  const urlRegex = /^(https?:\/\/)?([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}(\/.*)?$/;
  if (!urlRegex.test(trimmed)) {
    return "Please enter a valid website URL (e.g. https://company.com or company.com).";
  }

  return null;
}

