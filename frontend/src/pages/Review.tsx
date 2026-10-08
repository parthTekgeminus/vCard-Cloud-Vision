import { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { getCardJob, approveCardJob, deleteCardJob } from "../api";
import type { DraftContact, ConfidenceLevel, ExtraField } from "../types";
import { validateCompanyName, validatePhoneNumber, validateEmail, validateWebsite } from "../utils/validators";
import { detectSocialPlatform } from "../utils/social";

/** Deduplicates phone numbers by normalized sequence or national 10-digit number. */
function deduplicatePhones<T extends { raw: string; normalized?: string | null }>(phones: T[]): T[] {
  const seen = new Set<string>();
  return (phones || []).filter((p) => {
    const digits = p.raw ? p.raw.replace(/\D/g, "") : "";
    const key = p.normalized || (digits.length >= 10 ? digits.slice(-10) : digits || p.raw?.trim());
    if (!key) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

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

  useEffect(() => {
    if (!jobId) return;
    getCardJob(jobId).then((job) => {
      const draft = job.draft_contact;
      if (draft) {
        setContact({
          ...draft,
          phones: deduplicatePhones(draft.phones || []),
        });
      }
    });
  }, [jobId]);

  if (!contact) return <div className="page-loading"><div className="spinner" /><p>Loading contact form…</p></div>;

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
  }

  function removeExtraField(fieldKey: string) {
    setContact((c) => {
      if (!c) return c;
      const updated = { ...c.extra_fields };
      delete updated[fieldKey];
      return { ...c, extra_fields: updated };
    });
  }

  async function onSave() {
    if (!jobId || !contact) return;

    // Validate fields before approving
    const compErr = validateCompanyName(contact.organization?.name);
    const phErrors = (contact.phones || []).map((p) => validatePhoneNumber(p.raw));
    const emErrors = (contact.emails || []).map((e) => validateEmail(e.value));
    const webErrors = (contact.websites || []).map((w) => validateWebsite(w.raw));

    if (
      compErr ||
      phErrors.some((err) => err !== null) ||
      emErrors.some((err) => err !== null) ||
      webErrors.some((err) => err !== null)
    ) {
      setSaveError("Please fix the validation errors before saving.");
      return;
    }

    setSaving(true);
    setSaveError(null);
    try {
      const dedupedPhones = deduplicatePhones(contact.phones || []);
      const payload = { ...contact, phones: dedupedPhones };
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
        <div className="saved-icon" style={{ background: "rgba(124, 58, 237, 0.12)", color: "#7c3aed" }}>
          <i className="fa-solid fa-check"></i>
        </div>
        <h1>Contact saved!</h1>
        <p className="subtle">Redirecting to dashboard…</p>
      </div>
    );
  }

  const extraFieldKeys = Object.keys(contact.extra_fields || {});
  const hasExtraFields = extraFieldKeys.length > 0;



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
            onChange={(e) =>
              update("person", { ...contact.person, display_name: e.target.value, source: "user" })
            }
          />
        </label>

        <label>
          <span className="field-label">
            Job title <ConfidenceDot level={contact.organization.level} />
          </span>
          <input
            value={contact.organization.job_title ?? ""}
            onChange={(e) =>
              update("organization", { ...contact.organization, job_title: e.target.value, source: "user" })
            }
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
              if (saveError) setSaveError(null);
            }}
            placeholder="e.g. Acme Corporation"
            style={
              validateCompanyName(contact.organization.name)
                ? { borderColor: "#ef4444", boxShadow: "0 0 0 1px #ef4444" }
                : undefined
            }
          />
          {validateCompanyName(contact.organization.name) && (
            <span style={{ color: "#ef4444", fontSize: "0.8rem", marginTop: "4px", display: "flex", alignItems: "center", gap: "5px", fontWeight: 600 }}>
              <i className="fa-solid fa-circle-exclamation" /> {validateCompanyName(contact.organization.name)}
            </span>
          )}
        </label>

        <label>
          <span className="field-label">Department</span>
          <input
            value={contact.organization.department ?? ""}
            onChange={(e) =>
              update("organization", { ...contact.organization, department: e.target.value, source: "user" })
            }
          />
        </label>
      </section>

      <RepeatedList
        title="Phone numbers"
        items={contact.phones}
        render={(item, i) => {
          const pError = validatePhoneNumber(item.raw);
          return (
            <div style={{ flex: 1, display: "flex", flexDirection: "column" }}>
              <input
                value={item.raw}
                onChange={(e) => {
                  const next = [...contact.phones];
                  next[i] = { ...item, raw: e.target.value, source: "user" };
                  update("phones", next);
                  if (saveError) setSaveError(null);
                }}
                placeholder="e.g. +1 555 123 4567"
                style={pError ? { borderColor: "#ef4444", boxShadow: "0 0 0 1px #ef4444" } : undefined}
              />
              {pError && (
                <span style={{ color: "#ef4444", fontSize: "0.8rem", marginTop: "4px", display: "flex", alignItems: "center", gap: "5px", fontWeight: 600 }}>
                  <i className="fa-solid fa-circle-exclamation" /> {pError}
                </span>
              )}
            </div>
          );
        }}
        level={(item) => item.level}
        onRemove={(i) => update("phones", contact.phones.filter((_, idx) => idx !== i))}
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
          const eError = validateEmail(item.value);
          return (
            <div style={{ flex: 1, display: "flex", flexDirection: "column" }}>
              <input
                value={item.value}
                onChange={(e) => {
                  const next = [...contact.emails];
                  next[i] = { ...item, value: e.target.value, source: "user" };
                  update("emails", next);
                  if (saveError) setSaveError(null);
                }}
                placeholder="e.g. alex@company.com"
                style={eError ? { borderColor: "#ef4444", boxShadow: "0 0 0 1px #ef4444" } : undefined}
              />
              {eError && (
                <span style={{ color: "#ef4444", fontSize: "0.8rem", marginTop: "4px", display: "flex", alignItems: "center", gap: "5px", fontWeight: 600 }}>
                  <i className="fa-solid fa-circle-exclamation" /> {eError}
                </span>
              )}
            </div>
          );
        }}
        level={(item) => item.level}
        onRemove={(i) => update("emails", contact.emails.filter((_, idx) => idx !== i))}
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
          const wError = validateWebsite(item.raw);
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
                  if (saveError) setSaveError(null);
                }}
                placeholder="e.g. https://company.com or social link"
                style={wError ? { borderColor: "#ef4444", boxShadow: "0 0 0 1px #ef4444" } : undefined}
              />
              {wError && (
                <span style={{ color: "#ef4444", fontSize: "0.8rem", marginTop: "4px", display: "flex", alignItems: "center", gap: "5px", fontWeight: 600 }}>
                  <i className="fa-solid fa-circle-exclamation" /> {wError}
                </span>
              )}
            </div>
          );
        }}
        level={(item) => item.level}
        onRemove={(i) => update("websites", contact.websites.filter((_, idx) => idx !== i))}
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
        render={(item, i) => (
          <textarea
            value={item.display_lines.join("\n")}
            onChange={(e) => {
              const next = [...contact.addresses];
              next[i] = { ...item, display_lines: e.target.value.split("\n"), source: "user" };
              update("addresses", next);
            }}
          />
        )}
        level={(item) => item.level}
        onRemove={(i) => update("addresses", contact.addresses.filter((_, idx) => idx !== i))}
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
              const platform = detectSocialPlatform(field.value);
              return (
                <motion.div
                  key={key}
                  className="repeated-row"
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.3 }}
                >
                  <ConfidenceDot level={field.level} />
                  <div style={{ flex: 1 }}>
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
                    />
                  </div>
                  <button
                    className="btn-icon"
                    onClick={() => removeExtraField(key)}
                    aria-label={`Remove ${humanizeKey(key)}`}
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