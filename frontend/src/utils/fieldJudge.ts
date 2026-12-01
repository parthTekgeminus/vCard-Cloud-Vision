import { parsePhoneNumberFromString } from "libphonenumber-js";
import validator from "validator";
import type { Contact, DraftContact, Warning, WarningSuggestion } from "../types";
import {
  validateCompanyName,
  validateEmail,
  validatePhoneNumber,
  validateSafeText,
  validateWebsite,
} from "./validators";
import { findDuplicateEmailIndices, findDuplicatePhoneIndices } from "./contactCleanup";

const COMPANY_INDICATOR_WORDS = new Set([
  "ltd", "limited", "pvt", "private", "inc", "incorporated", "corp", "corporation",
  "llp", "llc", "co", "company", "enterprises", "enterprise", "traders", "trading",
  "solutions", "technologies", "technology", "services", "service", "agency",
  "consultancy", "consulting", "industries", "industry", "works", "associates",
  "firm", "jewellers", "jewelers", "furniture", "furnishers", "motors", "automobiles",
  "stores", "store", "shop", "supermarket", "bazaar", "bazar", "mart", "group",
  "फर्निचर", "एंटरप्रायजेस", "एन्टरप्रायजेस", "एंटरप्राइजेस", "ट्रेडर्स", "इंडस्ट्रीज",
  "सर्व्हिसेस", "सर्विस", "सोल्युशन्स", "सोल्यूशन्स", "प्रायव्हेट", "प्राइवेट",
  "लिमिटेड", "कंपनी", "असोसिएट्स", "ज्वेलर्स", "स्टुडिओ", "हॉटेल", "दुकान",
  "हॉस्पिटल", "क्लिनिक", "एजन्सी", "एजंसी", "मोटर्स", "ट्रांसपोर्ट", "लॉजिस्टिक्स",
  "गारमेंट्स", "कलेक्शन", "डेव्हलपर्स", "बिल्डर्स", "इलेक्ट्रिकल्स", "इलेक्ट्रॉनिक्स",
  "हार्डवेअर", "हार्डवेयर", "मार्ट", "बाजार", "बाज़ार", "डेअरी", "डेयरी", "स्वीट्स", "ग्रुप",
]);

const UPI_RE = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9]{2,32}$/;
const HANDLE_RE = /^@[A-Za-z0-9._-]{2,64}$/;
const GSTIN_SHAPE_RE = /^[0-9]{2}[A-Za-z]{5}[0-9]{4}[A-Za-z0-9]{4}$/;
const PAN_SHAPE_RE = /^[A-Za-z]{5}[0-9]{4}[A-Za-z]$/;
const VAT_COUNTRY_CODES = new Set<validator.VATCountryCode>([
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "EL", "HU",
  "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES",
  "SE", "AL", "MK", "AU", "BY", "CA", "IS", "ID", "IL", "KZ", "NZ", "NG", "NO",
  "PH", "RU", "SM", "SA", "RS", "CH", "TR", "UA", "GB", "UZ", "AR", "BO", "BR",
  "CL", "CO", "CR", "EC", "SV", "GT", "HN", "MX", "NI", "PA", "PY", "PE", "DO",
  "UY", "VE",
]);

function looksLikeCompany(name: string): boolean {
  const normalized = name.normalize("NFC").toLowerCase();
  const tokens = normalized.split(/[^\p{L}\p{M}\p{N}\u200C\u200D']+/u).filter(Boolean);
  if (tokens.some((t) => COMPANY_INDICATOR_WORDS.has(t))) {
    return true;
  }
  for (const word of COMPANY_INDICATOR_WORDS) {
    if (!/^[a-z]+$/.test(word) && normalized.includes(word)) {
      return true;
    }
  }
  return false;
}

function checkTextNoise(
  fieldPath: string,
  value: string | null | undefined,
  label: string,
  requireLetter = false
): Warning | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const hasLetter = /\p{L}/u.test(trimmed);
  const hasAlnum = /[\p{L}\p{N}]/u.test(trimmed);

  if (!hasAlnum) {
    return {
      code: "NO_LETTERS_OR_DIGITS",
      field: fieldPath,
      message: `${label} contains only punctuation — verify against the card.`,
      severity: "warning",
    };
  }
  if (requireLetter && !hasLetter) {
    return {
      code: "NUMERIC_ONLY_TEXT",
      field: fieldPath,
      message: `${label} appears to be numbers only — verify against the card.`,
      severity: "warning",
    };
  }

  const nonSpace = Array.from(trimmed).filter((ch) => !/\s/.test(ch));
  if (nonSpace.length >= 4) {
    const symbolCount = nonSpace.filter((ch) => /[\p{P}\p{S}]/u.test(ch)).length;
    if (symbolCount / nonSpace.length > 0.45) {
      return {
        code: "SUSPECT_OCR_NOISE",
        field: fieldPath,
        message: `${label} contains unusual symbol density — check for OCR artifacts.`,
        severity: "warning",
      };
    }
  }
  return null;
}

function checkScalarMisplacement(
  fieldPath: string,
  value: string | null | undefined,
  label: string,
  options?: { checkCompany?: boolean; orgName?: string | null }
): Warning | null {
  if (!value?.trim()) return null;
  const trimmed = value.trim();

  if (validateEmail(trimmed) === null) {
    return {
      code: "EMAIL_IN_TEXT_FIELD",
      field: fieldPath,
      message: `${label} looks like an email address rather than text.`,
      severity: "warning",
      suggestion: {
        action: "move_to_extra",
        label: "Move to Emails",
        target_field: "emails",
        value: trimmed,
      },
    };
  }

  if (!/\p{L}/u.test(trimmed) && validatePhoneNumber(trimmed) === null) {
    return {
      code: "PHONE_IN_TEXT_FIELD",
      field: fieldPath,
      message: `${label} looks like a phone number rather than text.`,
      severity: "warning",
      suggestion: {
        action: "move_to_extra",
        label: "Move to Phones",
        target_field: "phones",
        value: trimmed,
      },
    };
  }

  if (validateWebsite(trimmed) === null) {
    return {
      code: "URL_IN_TEXT_FIELD",
      field: fieldPath,
      message: `${label} looks like a website URL rather than ${label.toLowerCase()}.`,
      severity: "warning",
      suggestion: {
        action: "move_to_extra",
        label: "Move to Websites",
        target_field: "websites",
        value: trimmed,
      },
    };
  }

  if (options?.checkCompany && looksLikeCompany(trimmed)) {
    if (options.orgName?.trim()) {
      return {
        code: "POSSIBLE_COMPANY_IN_NAME",
        field: fieldPath,
        message: "Name contains business keywords — did Name and Company get swapped?",
        severity: "warning",
        suggestion: {
          action: "swap_person_company",
          label: "Swap Name & Company",
        },
      };
    }
    return {
      code: "POSSIBLE_COMPANY_IN_NAME",
      field: fieldPath,
      message: "Name looks like a business/shop name.",
      severity: "warning",
      suggestion: {
        action: "move_to_extra",
        label: "Move to Company",
        target_field: "organization.name",
        value: trimmed,
      },
    };
  }

  return null;
}

function judgeExtraField(key: string, value: string): Warning | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const fieldPath = `extra_fields.${key}`;
  const keyLower = key.toLowerCase();
  const compact = trimmed.replace(/\s+/g, "");

  if (/(?:^|_)gst(?:in)?(?:$|_|no|number|id)/.test(keyLower) || GSTIN_SHAPE_RE.test(compact)) {
    if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(compact.toUpperCase())) {
      return {
        code: "INVALID_GSTIN",
        field: fieldPath,
        message: "GSTIN format looks incomplete — verify 15-character code.",
        severity: "warning",
      };
    }
    return null;
  }

  if (/(?:^|_)pan(?:$|_|no|number|card)/.test(keyLower) || (keyLower.includes("tax") && PAN_SHAPE_RE.test(compact))) {
    if (!/^[A-Z]{3}[PCHFATBLJG][A-Z][0-9]{4}[A-Z]$/.test(compact.toUpperCase())) {
      return {
        code: "INVALID_PAN",
        field: fieldPath,
        message: "PAN format or entity character looks invalid — please verify.",
        severity: "warning",
      };
    }
    return null;
  }

  if (/(?:^|_)iban(?:$|_|no|number)/.test(keyLower)) {
    if (!validator.isIBAN(compact)) {
      return {
        code: "INVALID_IBAN",
        field: fieldPath,
        message: "IBAN checksum failed — please verify the account number.",
        severity: "warning",
      };
    }
    return null;
  }

  if (/(?:^|_)vat(?:$|_|no|number|id)/.test(keyLower) && compact.length >= 4) {
    const cc = compact.slice(0, 2).toUpperCase() as validator.VATCountryCode;
    if (VAT_COUNTRY_CODES.has(cc) && !validator.isVAT(compact.toUpperCase(), cc)) {
      return {
        code: "INVALID_VAT",
        field: fieldPath,
        message: "VAT format did not validate — please double-check.",
        severity: "warning",
      };
    }
    return checkTextNoise(fieldPath, trimmed, key.replace(/_/g, " "));
  }

  if (keyLower.includes("tax")) {
    const cc = compact.slice(0, 2).toUpperCase() as validator.VATCountryCode;
    if (VAT_COUNTRY_CODES.has(cc) && !validator.isVAT(compact.toUpperCase(), cc)) {
      return {
        code: "SUSPECT_TAX_ID",
        field: fieldPath,
        message: "Tax ID format looks unusual — verify against the card.",
        severity: "warning",
      };
    }
    return checkTextNoise(fieldPath, trimmed, key.replace(/_/g, " "));
  }

  if (
    keyLower.includes("upi") ||
    keyLower.includes("vpa") ||
    (keyLower.includes("payment") && trimmed.includes("@") && !trimmed.split("@")[1]?.includes("."))
  ) {
    const match = trimmed.match(/[a-zA-Z0-9._-]+@[a-zA-Z0-9]+/);
    if (!match || !UPI_RE.test(match[0])) {
      return {
        code: "SUSPECT_UPI",
        field: fieldPath,
        message: "Payment handle does not look like a standard UPI ID (name@bank).",
        severity: "warning",
      };
    }
    return null;
  }

  if (keyLower.includes("email") || keyLower.includes("e_mail") || keyLower.includes("mail")) {
    const err = validateEmail(trimmed);
    if (err) {
      return { code: "INVALID_EXTRA_EMAIL", field: fieldPath, message: err, severity: "warning" };
    }
    return null;
  }

  if (/(?:phone|mob|tel|whatsapp|fax|helpline)/.test(keyLower) && !/\p{L}/u.test(trimmed)) {
    const err = validatePhoneNumber(trimmed);
    if (err) {
      return { code: "INVALID_EXTRA_PHONE", field: fieldPath, message: err, severity: "warning" };
    }
    return null;
  }

  if (/(?:web|url|site|linkedin|insta|facebook|twitter|social)/.test(keyLower)) {
    if (!HANDLE_RE.test(trimmed) && (trimmed.includes(".") || /^https?:\/\//i.test(trimmed))) {
      if (validateWebsite(trimmed)) {
        return {
          code: "SUSPECT_EXTRA_URL",
          field: fieldPath,
          message: "Social or web link looks incomplete — verify URL or @handle.",
          severity: "warning",
        };
      }
    }
    return null;
  }

  return checkTextNoise(fieldPath, trimmed, key.replace(/_/g, " "));
}

/** Runs instant (< 1 ms) local validation & semantic anomaly checks across all contact fields. */
export function judgeContactFields(contact: DraftContact | Contact): Warning[] {
  const warnings: Warning[] = [];
  const orgName = contact.organization?.name;

  if (contact.person?.display_name) {
    const w =
      checkScalarMisplacement("person.display_name", contact.person.display_name, "Name", {
        checkCompany: true,
        orgName,
      }) || checkTextNoise("person.display_name", contact.person.display_name, "Name", true);
    if (w) warnings.push(w);
  }

  if (contact.organization?.name) {
    const w =
      checkScalarMisplacement("organization.name", contact.organization.name, "Company") ||
      checkTextNoise("organization.name", contact.organization.name, "Company");
    if (w) warnings.push(w);
  }

  if (contact.organization?.job_title) {
    const w =
      checkScalarMisplacement("organization.job_title", contact.organization.job_title, "Job title") ||
      checkTextNoise("organization.job_title", contact.organization.job_title, "Job title", true);
    if (w) warnings.push(w);
  }

  if (contact.organization?.department) {
    const w =
      checkScalarMisplacement("organization.department", contact.organization.department, "Department") ||
      checkTextNoise("organization.department", contact.organization.department, "Department", true);
    if (w) warnings.push(w);
  }

  (contact.phones || []).forEach((p, idx) => {
    const raw = (p?.raw || "").trim();
    if (!raw || validatePhoneNumber(raw) !== null) return;
    const regions = raw.startsWith("+") ? [undefined] : (["IN", "US", "GB", "AE", "SG"] as const);
    const validForRegion = regions.some((r) => parsePhoneNumberFromString(raw, r)?.isValid());
    if (!validForRegion) {
      warnings.push({
        code: "UNVERIFIED_PHONE_PATTERN",
        field: `phones[${idx}]`,
        message: "Phone format looks unusual for standard regional patterns — verify digits.",
        severity: "warning",
      });
    }
  });

  (contact.addresses || []).forEach((addr, idx) => {
    const joined = (addr.display_lines || [])
      .map((l) => l.trim())
      .filter(Boolean)
      .join(" ");
    if (!joined) return;
    if (joined.length < 4) {
      warnings.push({
        code: "SHORT_ADDRESS",
        field: `addresses[${idx}]`,
        message: "Address looks very short — verify against the card.",
        severity: "warning",
      });
    } else {
      const w = checkTextNoise(`addresses[${idx}]`, joined, "Address", true);
      if (w) warnings.push(w);
    }
    if (addr.postal_code && !validator.isPostalCode(addr.postal_code.trim(), "any")) {
      warnings.push({
        code: "SUSPECT_POSTAL_CODE",
        field: `addresses[${idx}]`,
        message: "Postal/PIN code looks unusual — verify digits.",
        severity: "warning",
      });
    }
  });

  for (const [key, ef] of Object.entries(contact.extra_fields || {})) {
    if (ef?.value) {
      const w = judgeExtraField(key, ef.value);
      if (w) warnings.push(w);
    }
  }

  return warnings;
}

/** Combines server-provided LLM/checksum warnings with instant client-side warnings. */
export function mergeFieldWarnings(
  serverWarnings: Warning[],
  liveWarnings: Warning[],
  dismissedKeys: Set<string>
): Warning[] {
  const seen = new Set<string>();
  const combined: Warning[] = [];
  for (const w of [...liveWarnings, ...serverWarnings]) {
    const key = `${w.field}::${w.code}`;
    if (dismissedKeys.has(key) || seen.has(key)) continue;
    seen.add(key);
    combined.push(w);
  }
  return combined;
}

/** Groups warnings by exact field path so inputs can look up feedback in O(1). */
export function groupWarningsByField(warnings: Warning[]): Record<string, Warning[]> {
  const grouped: Record<string, Warning[]> = {};
  for (const w of warnings) {
    if (!grouped[w.field]) grouped[w.field] = [];
    grouped[w.field].push(w);
  }
  return grouped;
}

/** Applies a 1-click WarningSuggestion cleanly to a DraftContact or Contact object. */
export function applyWarningSuggestion<T extends DraftContact | Contact>(
  contact: T,
  warning: Warning
): T {
  const sug: WarningSuggestion | null | undefined = warning.suggestion;
  if (!sug) return contact;

  if (sug.action === "swap_person_company") {
    const personName = contact.person?.display_name ?? null;
    const companyName = contact.organization?.name ?? null;
    return {
      ...contact,
      person: { ...contact.person, display_name: companyName, source: "user" },
      organization: { ...contact.organization, name: personName, source: "user" },
    };
  }

  const clearSourceField = (draft: T, fieldPath: string): T => {
    if (fieldPath === "person.display_name") {
      return { ...draft, person: { ...draft.person, display_name: null, source: "user" } };
    }
    if (fieldPath === "organization.name") {
      return { ...draft, organization: { ...draft.organization, name: null, source: "user" } };
    }
    if (fieldPath === "organization.job_title") {
      return { ...draft, organization: { ...draft.organization, job_title: null, source: "user" } };
    }
    if (fieldPath === "organization.department") {
      return { ...draft, organization: { ...draft.organization, department: null, source: "user" } };
    }
    if (fieldPath.startsWith("extra_fields.")) {
      const k = fieldPath.slice("extra_fields.".length);
      const nextExtras = { ...(draft.extra_fields || {}) };
      delete nextExtras[k];
      return { ...draft, extra_fields: nextExtras };
    }
    return draft;
  };

  if (sug.action === "replace_value" && sug.value != null) {
    if (warning.field === "person.display_name") {
      return { ...contact, person: { ...contact.person, display_name: sug.value, source: "user" } };
    }
    if (warning.field === "organization.name") {
      return { ...contact, organization: { ...contact.organization, name: sug.value, source: "user" } };
    }
    if (warning.field === "organization.job_title") {
      return { ...contact, organization: { ...contact.organization, job_title: sug.value, source: "user" } };
    }
    if (warning.field === "organization.department") {
      return { ...contact, organization: { ...contact.organization, department: sug.value, source: "user" } };
    }
    if (warning.field.startsWith("extra_fields.")) {
      const k = warning.field.slice("extra_fields.".length);
      const cur = contact.extra_fields?.[k];
      return {
        ...contact,
        extra_fields: {
          ...(contact.extra_fields || {}),
          [k]: { ...(cur || { confidence: 1, level: "high" }), value: sug.value, source: "user" },
        },
      };
    }
  }

  if (sug.action === "remove_field") {
    return clearSourceField(contact, warning.field);
  }

  if (sug.action === "move_to_extra" && sug.target_field) {
    const val = sug.value?.trim();
    if (!val) return contact;
    let next = clearSourceField(contact, warning.field);
    const target = sug.target_field;

    if (target === "organization.name") {
      next = { ...next, organization: { ...next.organization, name: val, source: "user" } };
    } else if (target === "emails") {
      next = {
        ...next,
        emails: [...(next.emails || []), { value: val, label: null, confidence: 1, level: "high", source: "user" }],
      };
    } else if (target === "phones") {
      next = {
        ...next,
        phones: [...(next.phones || []), { raw: val, normalized: null, label: null, confidence: 1, level: "high", source: "user" }],
      };
    } else if (target === "websites") {
      next = {
        ...next,
        websites: [...(next.websites || []), { raw: val, normalized: null, confidence: 1, level: "high", source: "user" }],
      };
    } else {
      const extraKey = target.replace(/^extra_fields\./, "");
      next = {
        ...next,
        extra_fields: {
          ...(next.extra_fields || {}),
          [extraKey]: { value: val, confidence: 1, level: "high", source: "user" },
        },
      };
    }
    return next;
  }

  return contact;
}

export interface ContactValidationState {
  errorsByField: Record<string, string>;
  hasErrors: boolean;
}

/** Validates every field group in one pass so Review and ContactEdit stay identical. */
export function validateContactFields(contact: DraftContact | Contact): ContactValidationState {
  const errorsByField: Record<string, string> = {};

  const nameErr = validateSafeText(contact.person?.display_name, "Name", { maxLen: 120 });
  if (nameErr) errorsByField["person.display_name"] = nameErr;

  const jobErr = validateSafeText(contact.organization?.job_title, "Job title", { maxLen: 120 });
  if (jobErr) errorsByField["organization.job_title"] = jobErr;

  const compErr = validateCompanyName(contact.organization?.name);
  if (compErr) errorsByField["organization.name"] = compErr;

  const deptErr = validateSafeText(contact.organization?.department, "Department", { maxLen: 120 });
  if (deptErr) errorsByField["organization.department"] = deptErr;

  const dupPhones = findDuplicatePhoneIndices(contact.phones || []);
  (contact.phones || []).forEach((p, idx) => {
    const err =
      validatePhoneNumber(p?.raw) ||
      (dupPhones.has(idx) ? "Duplicate phone number already listed." : null);
    if (err) errorsByField[`phones[${idx}]`] = err;
  });

  const dupEmails = findDuplicateEmailIndices(contact.emails || []);
  (contact.emails || []).forEach((e, idx) => {
    const err =
      validateEmail(e?.value) ||
      (dupEmails.has(idx) ? "Duplicate email address already listed." : null);
    if (err) errorsByField[`emails[${idx}]`] = err;
  });

  (contact.websites || []).forEach((w, idx) => {
    const err = validateWebsite(w?.raw);
    if (err) errorsByField[`websites[${idx}]`] = err;
  });

  (contact.addresses || []).forEach((a, idx) => {
    const joined = (a?.display_lines || []).join("\n");
    const err = validateSafeText(joined, "Address", { maxLen: 500 });
    if (err) errorsByField[`addresses[${idx}]`] = err;
  });

  for (const [key, ef] of Object.entries(contact.extra_fields || {})) {
    const err = validateSafeText(ef?.value, key.replace(/_/g, " "), { maxLen: 500 });
    if (err) errorsByField[`extra_fields.${key}`] = err;
  }

  return {
    errorsByField,
    hasErrors: Object.keys(errorsByField).length > 0,
  };
}
