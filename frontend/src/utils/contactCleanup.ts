import type { Contact, DraftContact } from "../types";

const LABEL_PREFIX_RE =
  /^(?:whats\s*app|wa|mob(?:ile)?|ph(?:one)?|tel(?:ephone)?|cell|fax|g\s*pay|google\s*pay|phone\s*pe|paytm|bhim|office|home|landline|direct|primary|secondary|alt(?:ernate)?(?:\s*contact|\s*no|\s*number)?|helpline|toll[\s-]*free|contact(?:\s*no|\s*number)?|e-?mail|mail|web(?:site)?|url|call)\s*[:.\-]?\s*/i;

const EMAIL_RE =
  /^(?:mailto:)?[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/i;

function stripLabelPrefixes(value: string): string {
  let cleaned = value.trim();
  while (true) {
    const next = cleaned.replace(LABEL_PREFIX_RE, "").trim();
    if (next === cleaned) return cleaned;
    cleaned = next;
  }
}

export function cleanEmailValue(value?: string | null): string {
  if (!value) return "";
  return value.trim().replace(/^mailto:/i, "").trim();
}

export function canonicalWebsiteKey(raw?: string | null): string {
  if (!raw) return "";
  let val = raw.trim().toLowerCase();
  val = val.replace(/^https?:\/\//, "");
  if (val.startsWith("www.")) {
    val = val.slice(4);
  }
  return val.replace(/\/+$/, "");
}

interface PhoneIdentity {
  e164: string | null;
  digits: string;
  last10: string;
}

function getPhoneIdentity(raw: string, normalized?: string | null): PhoneIdentity | null {
  const trimmed = (raw || "").trim();
  if (!trimmed) return null;
  const digits = trimmed.replace(/\D/g, "");
  const normTrimmed = normalized?.trim() || null;
  let e164: string | null = null;
  if (normTrimmed && normTrimmed.startsWith("+")) {
    e164 = `+${normTrimmed.replace(/\D/g, "")}`;
  } else if (trimmed.startsWith("+") && digits.length >= 7) {
    e164 = `+${digits}`;
  }

  const normDigits = e164 ? e164.replace(/\D/g, "") : digits;
  const last10 =
    normDigits.length >= 10
      ? normDigits.slice(-10)
      : digits.length >= 10
      ? digits.slice(-10)
      : digits;

  return { e164, digits, last10 };
}

class PhoneSet {
  private seenE164 = new Set<string>();
  private seenDigits = new Set<string>();
  private seenLast10 = new Map<string, Set<string | null>>();

  has(id: PhoneIdentity): boolean {
    if (id.e164 && this.seenE164.has(id.e164)) return true;
    if (id.digits && this.seenDigits.has(id.digits)) return true;
    if (id.last10 && this.seenLast10.has(id.last10)) {
      const prev = this.seenLast10.get(id.last10)!;
      if (!id.e164 || prev.has(null) || prev.has(id.e164)) {
        return true;
      }
    }
    return false;
  }

  add(id: PhoneIdentity): void {
    if (id.e164) {
      this.seenE164.add(id.e164);
      const normDigits = id.e164.replace(/\D/g, "");
      if (normDigits) this.seenDigits.add(normDigits);
    }
    if (id.digits) this.seenDigits.add(id.digits);
    if (id.last10) {
      if (!this.seenLast10.has(id.last10)) {
        this.seenLast10.set(id.last10, new Set());
      }
      this.seenLast10.get(id.last10)!.add(id.e164);
    }
  }
}

/** Deduplicates phone numbers consistently across E.164, normalized digits, and 10-digit forms. */
export function deduplicatePhones<T extends { raw: string; normalized?: string | null }>(
  phones: T[]
): T[] {
  const seen = new PhoneSet();
  return (phones || []).filter((p) => {
    if (!p?.raw?.trim()) return false;
    const id = getPhoneIdentity(p.raw, p.normalized);
    if (!id) return false;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/** Deduplicates email addresses case-insensitively (ignoring whitespace and mailto: prefix). */
export function deduplicateEmails<T extends { value: string }>(emails: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of emails || []) {
    const cleaned = cleanEmailValue(item?.value);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...item, value: cleaned });
  }
  return out;
}

/** Deduplicates website URLs canonically (ignoring http/https, www., trailing slashes, and case). */
export function deduplicateWebsites<T extends { raw: string; normalized?: string | null }>(
  websites: T[]
): T[] {
  const seen = new Set<string>();
  return (websites || []).filter((w) => {
    const raw = (w?.raw || "").trim();
    if (!raw || raw.includes("@")) return false;
    const key = canonicalWebsiteKey(w?.normalized || raw);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Returns indices of non-empty phone inputs that duplicate an earlier phone input. */
export function findDuplicatePhoneIndices<T extends { raw: string; normalized?: string | null }>(
  phones: T[]
): Set<number> {
  const seen = new PhoneSet();
  const dupes = new Set<number>();
  (phones || []).forEach((p, idx) => {
    if (!p?.raw?.trim()) return;
    const id = getPhoneIdentity(p.raw, p.normalized);
    if (!id) return;
    if (seen.has(id)) {
      dupes.add(idx);
    } else {
      seen.add(id);
    }
  });
  return dupes;
}

/** Returns indices of non-empty email inputs that duplicate an earlier email input. */
export function findDuplicateEmailIndices<T extends { value: string }>(
  emails: T[]
): Set<number> {
  const seen = new Set<string>();
  const dupes = new Set<number>();
  (emails || []).forEach((e, idx) => {
    const cleaned = cleanEmailValue(e?.value);
    if (!cleaned) return;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) {
      dupes.add(idx);
    } else {
      seen.add(key);
    }
  });
  return dupes;
}

function isRedundantSegment(
  segment: string,
  emailKeys: Set<string>,
  websiteKeys: Set<string>,
  phoneSet: PhoneSet
): boolean {
  const cleaned = stripLabelPrefixes(segment);
  if (!cleaned) return true;

  if (EMAIL_RE.test(cleaned) && emailKeys.has(cleanEmailValue(cleaned).toLowerCase())) {
    return true;
  }

  const siteKey = canonicalWebsiteKey(cleaned);
  if (siteKey && !cleaned.includes("@") && websiteKeys.has(siteKey)) {
    return true;
  }

  if (
    !cleaned.includes("@") &&
    !/https?:\/\/|www\.|wa\.me\//i.test(cleaned) &&
    !/\p{L}/u.test(cleaned)
  ) {
    const parts = cleaned
      .split(/[/|;,]+/)
      .map((p) => stripLabelPrefixes(p))
      .filter(Boolean);
    if (
      parts.length > 0 &&
      parts.every((part) => {
        if (/\p{L}/u.test(part)) return false;
        const digits = part.replace(/\D/g, "");
        if (digits.length < 7) return false;
        const id = getPhoneIdentity(part);
        return Boolean(id && phoneSet.has(id));
      })
    ) {
      return true;
    }
  }

  return false;
}

/** Sanitizes lists and scrubs redundant phone/email/website entries from extra_fields & addresses. */
export function sanitizeContactFields<T extends DraftContact | Contact>(contact: T): T {
  const phones = deduplicatePhones(contact.phones || []);
  const emails = deduplicateEmails(contact.emails || []);
  const websites = deduplicateWebsites(contact.websites || []);

  const emailKeys = new Set(emails.map((e) => cleanEmailValue(e.value).toLowerCase()).filter(Boolean));
  const websiteKeys = new Set(
    websites.map((w) => canonicalWebsiteKey(w.normalized || w.raw)).filter(Boolean)
  );
  const phoneSet = new PhoneSet();
  for (const p of phones) {
    const id = getPhoneIdentity(p.raw, p.normalized);
    if (id) phoneSet.add(id);
  }

  const cleanedExtras: Record<string, (typeof contact.extra_fields)[string]> = {};
  for (const [key, field] of Object.entries(contact.extra_fields || {})) {
    const val = (field?.value || "").trim();
    if (!val) continue;
    if (isRedundantSegment(val, emailKeys, websiteKeys, phoneSet)) continue;
    if (/[|;\n]/.test(val)) {
      const sep = val.includes("\n") ? "\n" : " | ";
      const kept = val
        .split(/[|;\n]+/)
        .map((seg) => seg.trim())
        .filter((seg) => seg && !isRedundantSegment(seg, emailKeys, websiteKeys, phoneSet));
      if (kept.length === 0) continue;
      cleanedExtras[key] = { ...field, value: kept.join(sep) };
      continue;
    }
    cleanedExtras[key] = field;
  }

  const cleanedAddresses = (contact.addresses || [])
    .map((addr) => ({
      ...addr,
      display_lines: (addr.display_lines || []).filter(
        (line) =>
          line.trim() && !isRedundantSegment(line, emailKeys, websiteKeys, phoneSet)
      ),
    }))
    .filter(
      (addr) =>
        addr.display_lines.length > 0 ||
        addr.locality ||
        addr.region ||
        addr.postal_code ||
        addr.country
    );

  return {
    ...contact,
    phones,
    emails,
    websites,
    extra_fields: cleanedExtras,
    addresses: cleanedAddresses,
  };
}
