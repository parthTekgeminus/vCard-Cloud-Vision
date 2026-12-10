import { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { getCardJob, approveCardJob, deleteCardJob } from "../api";
import type { DraftContact, ConfidenceLevel, Warning } from "../types";
import { detectSocialPlatform } from "../utils/social";
import {
  deduplicatePhones,
  deduplicateEmails,
  deduplicateWebsites,
  sanitizeContactFields,
} from "../utils/contactCleanup";
import {
  judgeContactFields,
  mergeFieldWarnings,
  groupWarningsByField,
  applyWarningSuggestion,
  validateContactFields,
} from "../utils/fieldJudge";
import FieldFeedback, { getFieldBorderStyle } from "../components/FieldFeedback";

/** Human-readable labels for extra field keys. */
const EXTRA_FIELD_LABELS: Record<string, string> = {
  social_media: "Social Media",
  blood_group: "Blood Group",
  business_description: "Business Description",
  tagline: "Tagline",
  linkedin: "LinkedIn",
  twitter: "Twitter / X",
  instagram: "Instagram",
  facebook: "Facebook",
  whatsapp: "WhatsApp",
  gst_number: "GST Number",
  pan_number: "PAN Number",
};

function humanizeKey(key: string): string {
  if (EXTRA_FIELD_LABELS[key]) return EXTRA_FIELD_LABELS[key];
  return key
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function ConfidenceDot({ level }: { level: ConfidenceLevel }) {
  return (
    <span className={`conf-dot conf-${level}`} title={`${level} confidence`}>
      <span className="conf-label">{level}</span>
    </span>
  );
}

export default function Review() {
  const { jobId } = useParams();
  const navigate = useNavigate();
  const [contact, setContact] = useState<DraftContact | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [logoError, setLogoError] = useState(false);
  const [isRotatingLogo, setIsRotatingLogo] = useState(false);
  const [serverWarnings, setServerWarnings] = useState<Warning[]>([]);
  const [dismissedWarnings, setDismissedWarnings] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!jobId) return;
    getCardJob(jobId).then((job) => {
      setServerWarnings(job.warnings || []);
      const draft = job.draft_contact;
      if (draft) {
        setContact(sanitizeContactFields(draft));
      }
    });
  }, [jobId]);

  if (!contact) return <div className="page-loading"><div className="spinner" /><p>Loading contact form…</p></div>;

  function clearServerWarnings(fieldOrPrefix: string) {
    setServerWarnings((prev) =>
      prev.length === 0
        ? prev
        : prev.filter((w) =>
            fieldOrPrefix.endsWith("[") ? !w.field.startsWith(fieldOrPrefix) : w.field !== fieldOrPrefix
          )
    );
  }

  function dismissWarning(w: Warning) {
    setDismissedWarnings((prev) => {
      const next = new Set(prev);
      next.add(`${w.field}::${w.code}`);
      return next;
    });
  }

  function handleApplySuggestion(w: Warning) {
    setContact((c) => (c ? applyWarningSuggestion(c, w) : c));
    setServerWarnings((prev) =>
      prev.length === 0
        ? prev
        : prev.filter((sw) => {
            if (w.suggestion?.action === "swap_person_company") {
              return sw.field !== "person.display_name" && sw.field !== "organization.name";
            }
            return sw.field !== w.field && sw.field !== w.suggestion?.target_field;
          })
    );
    if (saveError) setSaveError(null);
  }

  function update<K extends keyof DraftContact>(key: K, value: DraftContact[K]) {
    setContact((c) => (c ? { ...c, [key]: value } : c));
  }

  function updateExtraField(fieldKey: string, newValue: string) {
    setContact((c) => {
      if (!c) return c;
      const current = c.extra_fields?.[fieldKey];
      if (!current) return c;
      return {
        ...c,
        extra_fields: {
          ...c.extra_fields,
          [fieldKey]: { ...current, value: newValue },
        },
      };
    });
    clearServerWarnings(`extra_fields.${fieldKey}`);
    if (saveError) setSaveError(null);
  }

  function removeExtraField(fieldKey: string) {
    setContact((c) => {
      if (!c) return c;
      const updated = { ...c.extra_fields };
      delete updated[fieldKey];
      return { ...c, extra_fields: updated };
    });
    clearServerWarnings(`extra_fields.${fieldKey}`);
  }

  async function onSave() {
    if (!jobId || !contact) return;

    // Validate all contact fields (including Indic/Unicode, duplicates, and dynamic metadata) before approving
    const { hasErrors } = validateContactFields(contact);
    if (hasErrors) {
      setSaveError("Please fix the validation and duplicate errors before saving.");
      return;
    }

    setSaving(true);
    setSaveError(null);
    try {
      const payload = {
        ...contact,
        phones: deduplicatePhones(contact.phones || []),
        emails: deduplicateEmails(contact.emails || []),
        websites: deduplicateWebsites(contact.websites || []),
      };
      const result = await approveCardJob(jobId, payload);
      if (result.status === "duplicate_warning") {
        setSaveError(`${result.message} Save again to create a new contact anyway.`);
        return;
      }
      setSaved(true);
      // Navigate to dashboard after a brief delay
      setTimeout(() => navigate("/"), 1200);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Save failed.");
    } finally {
      setSaving(false);
    }
  }

  async function onRetake() {
    if (!jobId) return;
    try {
      await deleteCardJob(jobId);
    } catch (err) {
      console.error("Failed to delete draft:", err);
    }
    navigate("/", { replace: true });
  }

  if (saved) {
    return (
      <div className="saved-state">
        <div className="saved-icon" style={{ background: "var(--accent-surface, rgba(79, 75, 196, 0.12))", color: "var(--accent, #4f4bc4)" }}>
          <i className="fa-solid fa-check"></i>
        </div>
        <h1>Contact saved!</h1>
        <p className="subtle">Redirecting to dashboard…</p>
      </div>
    );
  }

  const extraFieldKeys = Object.keys(contact.extra_fields || {});
  const hasExtraFields = extraFieldKeys.length > 0;
  const { errorsByField } = validateContactFields(contact);
  const warningsByField = groupWarningsByField(
    mergeFieldWarnings(serverWarnings, judgeContactFields(contact), dismissedWarnings)
  );



  const handleRotateLogo = () => {
    if (!contact?.logo_url || isRotatingLogo) return;
    setIsRotatingLogo(true);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        // Swap dimensions for 90-degree clockwise rotation
        canvas.width = img.height;
        canvas.height = img.width;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.translate(canvas.width / 2, canvas.height / 2);
          ctx.rotate((90 * Math.PI) / 180);
          ctx.drawImage(img, -img.width / 2, -img.height / 2);
          const rotatedDataUrl = canvas.toDataURL("image/png");
          setContact((c) => (c ? { ...c, logo_url: rotatedDataUrl } : c));
        }
      } catch (err) {
        console.error("Failed to rotate logo:", err);
      } finally {
        setIsRotatingLogo(false);
      }
    };
    img.onerror = () => setIsRotatingLogo(false);
    img.src = contact.logo_url;
  };

  return (
    <div className="review">
      <h1 style={{ fontSize: '1.75rem', fontWeight: 800, letterSpacing: '-0.03em' }}>Review Contact</h1>
      <p className="subtle">Low-confidence fields are marked — check those first.</p>

      {contact.logo_url && (
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", marginBottom: "20px", marginTop: "12px", gap: "8px" }}>
          <div style={{ width: "96px", height: "96px", borderRadius: "50%", overflow: "hidden", border: "3px solid #ffffff", boxShadow: "0 8px 24px rgba(0,0,0,0.12)", background: "#f8fafc", display: "flex", alignItems: "center", justifyContent: "center" }}>
            {!logoError ? (
              <img
                src={contact.logo_url}
                alt="Extracted Logo"
                style={{ width: "100%", height: "100%", objectFit: "contain" }}
                onError={() => setLogoError(true)}
              />
            ) : (
              <i className="fa-solid fa-image" style={{ fontSize: "28px", color: "#94a3b8" }}></i>
            )}
          </div>
        </div>
      )}

      <section className="field-group">
        <label>
          <span className="field-label">
            Name <ConfidenceDot level={contact.person.level} />
          </span>
          <input
            value={contact.person.display_name ?? ""}
            onChange={(e) => {
              update("person", { ...contact.person, display_name: e.target.value, source: "user" });
              clearServerWarnings("person.display_name");
              if (saveError) setSaveError(null);
            }}
            style={getFieldBorderStyle(
              errorsByField["person.display_name"],
              warningsByField["person.display_name"]
            )}
          />
          <FieldFeedback
            error={errorsByField["person.display_name"]}
            warnings={warningsByField["person.display_name"]}
            onApplySuggestion={handleApplySuggestion}
            onDismissWarning={dismissWarning}
          />
        </label>

        <label>
          <span className="field-label">
            Job title <ConfidenceDot level={contact.organization.level} />
          </span>
          <input
            value={contact.organization.job_title ?? ""}
            onChange={(e) => {
              update("organization", { ...contact.organization, job_title: e.target.value, source: "user" });
              clearServerWarnings("organization.job_title");
              if (saveError) setSaveError(null);
            }}
            style={getFieldBorderStyle(
              errorsByField["organization.job_title"],
              warningsByField["organization.job_title"]
            )}
          />
          <FieldFeedback
            error={errorsByField["organization.job_title"]}
            warnings={warningsByField["organization.job_title"]}
            onApplySuggestion={handleApplySuggestion}
            onDismissWarning={dismissWarning}
          />
        </label>

        <label>
          <span className="field-label">
            Company <ConfidenceDot level={contact.organization.level} />
          </span>
          <input
            value={contact.organization.name ?? ""}
            onChange={(e) => {
              update("organization", { ...contact.organization, name: e.target.value, source: "user" });
              clearServerWarnings("organization.name");
              if (saveError) setSaveError(null);
            }}
            placeholder="e.g. Acme Corporation"
            style={getFieldBorderStyle(
              errorsByField["organization.name"],
              warningsByField["organization.name"]
            )}
          />
          <FieldFeedback
            error={errorsByField["organization.name"]}
            warnings={warningsByField["organization.name"]}
            onApplySuggestion={handleApplySuggestion}
            onDismissWarning={dismissWarning}
          />
        </label>

        <label>
          <span className="field-label">Department</span>
          <input
            value={contact.organization.department ?? ""}
            onChange={(e) => {
              update("organization", { ...contact.organization, department: e.target.value, source: "user" });
              clearServerWarnings("organization.department");
              if (saveError) setSaveError(null);
            }}
            style={getFieldBorderStyle(
              errorsByField["organization.department"],
              warningsByField["organization.department"]
            )}
          />
          <FieldFeedback
            error={errorsByField["organization.department"]}
            warnings={warningsByField["organization.department"]}
            onApplySuggestion={handleApplySuggestion}
            onDismissWarning={dismissWarning}
          />
        </label>
      </section>

      <RepeatedList
        title="Phone numbers"
        items={contact.phones}
        render={(item, i) => {
          const fieldKey = `phones[${i}]`;
          const pError = errorsByField[fieldKey];
          const pWarnings = warningsByField[fieldKey];
          return (
            <div style={{ flex: 1, display: "flex", flexDirection: "column" }}>
              <input
                value={item.raw}
                onChange={(e) => {
                  const next = [...contact.phones];
                  next[i] = { ...item, raw: e.target.value, normalized: null, source: "user" };
                  update("phones", next);
                  clearServerWarnings(fieldKey);
                  if (saveError) setSaveError(null);
                }}
                placeholder="e.g. +1 555 123 4567"
                style={getFieldBorderStyle(pError, pWarnings)}
              />
              <FieldFeedback
                error={pError}
                warnings={pWarnings}
                onApplySuggestion={handleApplySuggestion}
                onDismissWarning={dismissWarning}
              />
            </div>
          );
        }}
        level={(item) => item.level}
        onRemove={(i) => {
          update("phones", contact.phones.filter((_, idx) => idx !== i));
          clearServerWarnings("phones[");
        }}
        onAdd={() =>
          update("phones", [
            ...contact.phones,
            { raw: "", normalized: null, label: null, confidence: 1, level: "high", source: "user" },
          ])
        }
      />

      <RepeatedList
        title="Emails"
        items={contact.emails}
        render={(item, i) => {
          const fieldKey = `emails[${i}]`;
          const eError = errorsByField[fieldKey];
          const eWarnings = warningsByField[fieldKey];
          return (
            <div style={{ flex: 1, display: "flex", flexDirection: "column" }}>
              <input
                value={item.value}
                onChange={(e) => {
                  const next = [...contact.emails];
                  next[i] = { ...item, value: e.target.value, source: "user" };
                  update("emails", next);
                  clearServerWarnings(fieldKey);
                  if (saveError) setSaveError(null);
                }}
                placeholder="e.g. alex@company.com"
                style={getFieldBorderStyle(eError, eWarnings)}
              />
              <FieldFeedback
                error={eError}
                warnings={eWarnings}
                onApplySuggestion={handleApplySuggestion}
                onDismissWarning={dismissWarning}
              />
            </div>
          );
        }}
        level={(item) => item.level}
        onRemove={(i) => {
          update("emails", contact.emails.filter((_, idx) => idx !== i));
          clearServerWarnings("emails[");
        }}
        onAdd={() =>
          update("emails", [
            ...contact.emails,
            { value: "", label: null, confidence: 1, level: "high", source: "user" },
          ])
        }
      />

      <RepeatedList
        title="Websites"
        items={contact.websites}
        render={(item, i) => {
          const fieldKey = `websites[${i}]`;
          const wError = errorsByField[fieldKey];
          const wWarnings = warningsByField[fieldKey];
          const platform = detectSocialPlatform(item.raw);
          return (
            <div style={{ flex: 1, display: "flex", flexDirection: "column" }}>
              {platform && (
                <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", color: platform.color, background: platform.bg, border: `1px solid ${platform.borderColor}`, padding: "2px 8px", borderRadius: "6px", fontSize: "0.74rem", fontWeight: 700, marginBottom: "4px", alignSelf: "flex-start" }}>
                  <i className={platform.icon} /> {platform.name}
                </div>
              )}
              <input
                value={item.raw}
                onChange={(e) => {
                  const next = [...contact.websites];
                  next[i] = { ...item, raw: e.target.value, source: "user" };
                  update("websites", next);
                  clearServerWarnings(fieldKey);
                  if (saveError) setSaveError(null);
                }}
                placeholder="e.g. https://company.com or social link"
                style={getFieldBorderStyle(wError, wWarnings)}
              />
              <FieldFeedback
                error={wError}
                warnings={wWarnings}
                onApplySuggestion={handleApplySuggestion}
                onDismissWarning={dismissWarning}
              />
            </div>
          );
        }}
        level={(item) => item.level}
        onRemove={(i) => {
          update("websites", contact.websites.filter((_, idx) => idx !== i));
          clearServerWarnings("websites[");
        }}
        onAdd={() =>
          update("websites", [
            ...contact.websites,
            { raw: "", normalized: null, confidence: 1, level: "high", source: "user" },
          ])
        }
      />

      <RepeatedList
        title="Addresses"
        items={contact.addresses}
        render={(item, i) => {
          const fieldKey = `addresses[${i}]`;
          const aError = errorsByField[fieldKey];
          const aWarnings = warningsByField[fieldKey];
          return (
            <div style={{ flex: 1, display: "flex", flexDirection: "column" }}>
              <textarea
                value={item.display_lines.join("\n")}
                onChange={(e) => {
                  const next = [...contact.addresses];
                  next[i] = { ...item, display_lines: e.target.value.split("\n"), source: "user" };
                  update("addresses", next);
                  clearServerWarnings(fieldKey);
                  if (saveError) setSaveError(null);
                }}
                style={{ width: "100%", ...getFieldBorderStyle(aError, aWarnings) }}
              />
              <FieldFeedback
                error={aError}
                warnings={aWarnings}
                onApplySuggestion={handleApplySuggestion}
                onDismissWarning={dismissWarning}
              />
            </div>
          );
        }}
        level={(item) => item.level}
        onRemove={(i) => {
          update("addresses", contact.addresses.filter((_, idx) => idx !== i));
          clearServerWarnings("addresses[");
        }}
        onAdd={() =>
          update("addresses", [
            ...contact.addresses,
            { label: null, display_lines: [""], locality: null, region: null, postal_code: null, country: null, confidence: 1, level: "high", source: "user" },
          ])
        }
      />

      {/* ── New Fields Detected ── */}
      {hasExtraFields && (
        <AnimatePresence>
          <motion.section
            className="field-group extra-fields-section"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4 }}
          >
            <h2 className="group-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                background: "linear-gradient(135deg, rgba(76, 81, 191, 0.1), rgba(0, 188, 212, 0.1))",
                padding: "4px 12px",
                borderRadius: "var(--radius-full)",
                fontSize: "0.7rem",
                fontWeight: 700,
                letterSpacing: "0.04em",
                textTransform: "uppercase",
                color: "var(--accent)",
              }}>
                <i className="fa-solid fa-sparkles" style={{ fontSize: "0.65rem" }} />
                New Fields Detected
              </span>
            </h2>
            {extraFieldKeys.map((key) => {
              const field = contact.extra_fields[key];
              if (!field) return null;
              const fieldKey = `extra_fields.${key}`;
              const efError = errorsByField[fieldKey];
              const efWarnings = warningsByField[fieldKey];
              const platform = detectSocialPlatform(field.value);
              return (
                <motion.div
                  key={key}
                  className="repeated-row"
                  style={{ alignItems: "flex-start" }}
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.3 }}
                >
                  <div style={{ paddingTop: "10px" }}>
                    <ConfidenceDot level={field.level} />
                  </div>
                  <div style={{ flex: 1, display: "flex", flexDirection: "column" }}>
                    <div style={{
                      fontSize: "0.72rem",
                      fontWeight: 700,
                      textTransform: "uppercase",
                      letterSpacing: "0.04em",
                      color: "var(--text-secondary)",
                      marginBottom: 4,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 6,
                    }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <span>{humanizeKey(key)}</span>
                        <span style={{
                          fontSize: "0.6rem",
                          background: "var(--accent-glow)",
                          color: "var(--accent)",
                          padding: "1px 7px",
                          borderRadius: "var(--radius-full)",
                          fontWeight: 700,
                        }}>
                          NEW
                        </span>
                      </div>
                      {platform && (
                        <span style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                          color: platform.color,
                          background: platform.bg,
                          border: `1px solid ${platform.borderColor}`,
                          padding: "1px 7px",
                          borderRadius: "6px",
                          fontSize: "0.68rem",
                          fontWeight: 700,
                          textTransform: "none",
                        }}>
                          <i className={platform.icon} /> {platform.name}
                        </span>
                      )}
                    </div>
                    <input
                      value={field.value}
                      onChange={(e) => updateExtraField(key, e.target.value)}
                      style={getFieldBorderStyle(efError, efWarnings)}
                    />
                    <FieldFeedback
                      error={efError}
                      warnings={efWarnings}
                      onApplySuggestion={handleApplySuggestion}
                      onDismissWarning={dismissWarning}
                    />
                  </div>
                  <button
                    className="btn-icon"
                    onClick={() => removeExtraField(key)}
                    aria-label={`Remove ${humanizeKey(key)}`}
                    style={{ marginTop: "6px" }}
                  >
                    <i className="fa-solid fa-xmark"></i>
                  </button>
                </motion.div>
              );
            })}
          </motion.section>
        </AnimatePresence>
      )}

      {saveError && <p className="error-text">{saveError}</p>}

      <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: "12px", marginTop: "24px" }}>
        <button
          type="button"
          className="btn btn-danger flex justify-center"
          onClick={onRetake}
          disabled={saving}
          style={{ flex: 1, borderRadius: "14px", padding: "14px", fontWeight: 600 }}
        >
          <i className="fa-solid fa-trash-can" /> Discard
        </button>
        <button
          type="button"
          className="btn btn-primary flex justify-center"
          onClick={onSave}
          disabled={saving}
          style={{ flex: 1, borderRadius: "14px", padding: "14px", fontWeight: 700 }}
        >
          {saving ? "Saving…" : "Save Contact"}
        </button>
      </div>
    </div>
  );
}

function RepeatedList<T>({
  title,
  itemName,
  items,
  render,
  level,
  onRemove,
  onAdd,
}: {
  title: string;
  itemName?: string;
  items: T[];
  render: (item: T, i: number) => React.ReactNode;
  level: (item: T) => ConfidenceLevel;
  onRemove: (i: number) => void;
  onAdd: () => void;
}) {
  const singular = itemName || (title.toLowerCase() === "addresses" ? "address" : title.endsWith("s") ? title.slice(0, -1).toLowerCase() : title.toLowerCase());

  return (
    <section className="field-group">
      <h2 className="group-title">{title}</h2>
      {items.map((item, i) => (
        <div className="repeated-row" key={i} style={{ alignItems: "flex-start" }}>
          <div style={{ paddingTop: "10px" }}>
            <ConfidenceDot level={level(item)} />
          </div>
          {render(item, i)}
          <button
            className="btn-icon"
            onClick={() => onRemove(i)}
            aria-label={`Remove ${singular}`}
            style={{ marginTop: "6px" }}
          >
            <i className="fa-solid fa-xmark"></i>
          </button>
        </div>
      ))}
      <button className="btn btn-ghost btn-sm" onClick={onAdd}>
        + Add {singular}
      </button>
    </section>
  );
}