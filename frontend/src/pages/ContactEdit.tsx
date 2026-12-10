import { useEffect, useState } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import { getContact, updateContact, deleteContact } from "../api";
import type { Contact, ConfidenceLevel, Warning } from "../types";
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
  qualifications: "Qualifications",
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
  tax_id: "Tax ID",
  registration_number: "Registration No.",
  services: "Services / Products",
  certifications: "Certifications",
  working_hours: "Working Hours",
  payment_info: "Payment Info",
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

export default function ContactEdit() {
  const { contactId } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  // Mode state: 'view' vs 'edit'
  const isInitialEdit = searchParams.get("mode") === "edit";
  const [isEditing, setIsEditing] = useState<boolean>(isInitialEdit);

  const [contact, setContact] = useState<Contact | null>(null);
  const [originalContact, setOriginalContact] = useState<Contact | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDelete, setShowDelete] = useState(false);
  const [logoError, setLogoError] = useState(false);
  const [showCardScan, setShowCardScan] = useState(false);
  const [newFieldKey, setNewFieldKey] = useState("");
  const [newFieldValue, setNewFieldValue] = useState("");
  const [showAddField, setShowAddField] = useState(false);
  const [dismissedWarnings, setDismissedWarnings] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    const editMode = searchParams.get("mode") === "edit";
    setIsEditing(editMode);
    if (!editMode && originalContact) {
      setContact(JSON.parse(JSON.stringify(originalContact)));
      setError(null);
      setDismissedWarnings(new Set());
    }
  }, [searchParams]);

  useEffect(() => {
    if (!contactId) return;
    getContact(contactId)
      .then((c) => {
        const prepared: Contact = sanitizeContactFields({
          ...c,
          extra_fields: c.extra_fields || {},
        });
        setContact(prepared);
        setOriginalContact(JSON.parse(JSON.stringify(prepared)));
      })
      .catch(() => setError("Contact not found"));
  }, [contactId]);

  if (error && !contact) {
    return (
      <div className="empty-state">
        <div className="empty-icon"><i className="fa-solid fa-triangle-exclamation"></i></div>
        <h3>{error}</h3>
        <button className="btn btn-primary" onClick={() => navigate("/cards")}>
          Back to Contacts
        </button>
      </div>
    );
  }

  if (!contact) {
    return (
      <div className="page-loading">
        <div className="spinner" />
        <p>Loading contact…</p>
      </div>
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
    setSaved(false);
    if (error) setError(null);
  }

  function update<K extends keyof Contact>(key: K, value: Contact[K]) {
    setContact((c) => (c ? { ...c, [key]: value } : c));
    setSaved(false);
  }

  function updateExtraField(fieldKey: string, newValue: string) {
    setContact((c) => {
      if (!c) return c;
      const updated = { ...(c.extra_fields || {}) };
      if (updated[fieldKey]) {
        updated[fieldKey] = { ...updated[fieldKey], value: newValue, source: "user" };
      } else {
        updated[fieldKey] = { value: newValue, confidence: 1, level: "high", source: "user" };
      }
      return { ...c, extra_fields: updated };
    });
    setSaved(false);
    if (error) setError(null);
  }

  function removeExtraField(fieldKey: string) {
    setContact((c) => {
      if (!c) return c;
      const updated = { ...(c.extra_fields || {}) };
      delete updated[fieldKey];
      return { ...c, extra_fields: updated };
    });
    setSaved(false);
  }

  function handleAddCustomField() {
    const cleanKey = newFieldKey.trim().toLowerCase().replace(/\s+/g, "_");
    if (!cleanKey || !newFieldValue.trim()) return;
    updateExtraField(cleanKey, newFieldValue.trim());
    setNewFieldKey("");
    setNewFieldValue("");
    setShowAddField(false);
  }

  async function onSave() {
    if (!contactId || !contact) return;

    // Validate all contact fields (including Indic/Unicode, duplicates, and dynamic metadata)
    const { hasErrors } = validateContactFields(contact);
    if (hasErrors) {
      setError("Please fix the validation and duplicate errors before saving.");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const cleanedPhones = deduplicatePhones(contact.phones || []);
      const cleanedEmails = deduplicateEmails(contact.emails || []);
      const cleanedWebsites = deduplicateWebsites(contact.websites || []);

      await updateContact(contactId, {
        person: contact.person,
        organization: contact.organization,
        phones: cleanedPhones,
        emails: cleanedEmails,
        websites: cleanedWebsites,
        addresses: contact.addresses,
        extra_fields: contact.extra_fields || {},
      });
      const updatedContact: Contact = {
        ...contact,
        phones: cleanedPhones,
        emails: cleanedEmails,
        websites: cleanedWebsites,
      };
      setContact(updatedContact);
      setOriginalContact(JSON.parse(JSON.stringify(updatedContact)));
      setSaved(true);
      setIsEditing(false);
      setSearchParams({});
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed.");
    } finally {
      setSaving(false);
    }
  }

  function handleCancelEdit() {
    if (originalContact) {
      setContact(JSON.parse(JSON.stringify(originalContact)));
    }
    setError(null);
    setDismissedWarnings(new Set());
    setIsEditing(false);
    setSearchParams({});
  }

  async function onDelete() {
    if (!contactId) return;
    try {
      await deleteContact(contactId);
      navigate("/cards", { replace: true });
    } catch {
      setError("Delete failed.");
    }
  }

  const extraFieldKeys = Object.keys(contact.extra_fields || {});
  const hasExtraFields = extraFieldKeys.length > 0;
  const hasCardImage = Boolean(contact.source?.front_image_url || contact.source?.back_image_url);
  const { errorsByField } = validateContactFields(contact);
  const warningsByField = groupWarningsByField(
    mergeFieldWarnings([], judgeContactFields(contact), dismissedWarnings)
  );

  const name = contact.person?.display_name || "Unknown Contact";
  const company = contact.organization?.name || "";
  const jobTitle = contact.organization?.job_title || "";
  const department = contact.organization?.department || "";
  const initials = name
    .split(" ")
    .map((w) => w[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

  // ═════════════════════════════════════════════════════════════════
  // VIEW-ONLY MODE
  // ═════════════════════════════════════════════════════════════════
  if (!isEditing) {
    return (
      <div className="review" style={{ maxWidth: "680px", margin: "0 auto", padding: "16px 16px 120px" }}>
        {/* Top Navigation & Actions */}
        <div className="page-header" style={{ padding: 0, marginBottom: "20px" }}>
          <div>
            <button className="btn btn-ghost btn-sm" onClick={() => navigate("/cards")}>
              <i className="fa-solid fa-arrow-left" /> Back
            </button>
          </div>
          <div style={{ display: "flex", gap: "8px" }}>
            <button
              className="btn btn-primary btn-sm"
              onClick={() => {
                setIsEditing(true);
                setSearchParams({ mode: "edit" });
              }}
              style={{
                borderRadius: "10px",
                background: "linear-gradient(135deg, var(--accent, #4f4bc4), var(--accent-dark, #3b37a3))",
                color: "var(--text-on-accent, #ffffff)",
                fontWeight: 700,
              }}
            >
              <i className="fa-solid fa-pen" /> Edit
            </button>
            <button className="btn btn-danger btn-sm" onClick={() => setShowDelete(true)} style={{ borderRadius: "10px" }}>
              <i className="fa-solid fa-trash" /> Delete
            </button>
          </div>
        </div>

        {showDelete && (
          <div className="inline-confirm" style={{ marginBottom: "16px" }}>
            <p>Are you sure you want to delete this contact?</p>
            <div className="delete-actions">
              <button className="btn btn-danger btn-sm" onClick={onDelete}>
                Yes, Delete
              </button>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowDelete(false)}>
                Cancel
              </button>
            </div>
          </div>
        )}

        {saved && (
          <div style={{ background: "rgba(16, 185, 129, 0.12)", color: "#059669", padding: "12px 16px", borderRadius: "12px", marginBottom: "16px", fontWeight: 600, display: "flex", alignItems: "center", gap: "8px" }}>
            <i className="fa-solid fa-circle-check" /> Changes saved successfully!
          </div>
        )}

        {/* Profile Card Summary Header */}
        <div
          style={{
            background: "#ffffff",
            borderRadius: "24px",
            padding: "28px 24px",
            boxShadow: "0 4px 20px rgba(0,0,0,0.05)",
            border: "1px solid var(--border-color, #e5e7eb)",
            textAlign: "center",
            marginBottom: "20px",
          }}
        >
          {/* Avatar / Logo */}
          <div style={{ margin: "0 auto 16px", width: "80px", height: "80px" }}>
            {contact.logo_url && !logoError ? (
              <img
                src={contact.logo_url}
                alt="Logo"
                style={{
                  width: "80px",
                  height: "80px",
                  borderRadius: "50%",
                  objectFit: "contain",
                  background: "#ffffff",
                  border: "3px solid #f3f4f6",
                  boxShadow: "0 4px 14px rgba(0,0,0,0.08)",
                }}
                onError={() => setLogoError(true)}
              />
            ) : (
              <div
                style={{
                  width: "80px",
                  height: "80px",
                  borderRadius: "50%",
                  background: "linear-gradient(135deg, var(--accent, #4f4bc4), var(--accent-secondary, #a2333a))",
                  color: "#ffffff",
                  fontSize: "1.75rem",
                  fontWeight: 800,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  boxShadow: "0 4px 16px rgba(79, 75, 196, 0.28)",
                }}
              >
                {initials}
              </div>
            )}
          </div>

          <h1 style={{ fontSize: "1.5rem", fontWeight: 800, color: "var(--text-primary, #111827)", margin: "0 0 6px", letterSpacing: "-0.02em" }}>
            {name}
          </h1>

          {jobTitle && (
            <p style={{ fontSize: "0.95rem", fontWeight: 600, color: "var(--text-secondary, #4b5563)", margin: "0 0 4px" }}>
              {jobTitle}
            </p>
          )}

          {company && (
            <p style={{ fontSize: "0.9rem", color: "var(--accent, #4f4bc4)", fontWeight: 700, margin: "0 0 6px" }}>
              <i className="fa-solid fa-building" style={{ marginRight: "6px", opacity: 0.8 }} />
              {company} {department ? `• ${department}` : ""}
            </p>
          )}
        </div>

        {/* Contact Methods List */}
        <div style={{ display: "flex", flexDirection: "column", gap: "12px", marginBottom: "20px" }}>
          {/* Phones */}
          {contact.phones?.length > 0 && (
            <div style={{ background: "#ffffff", borderRadius: "18px", padding: "16px 20px", border: "1px solid var(--border-color, #e5e7eb)", boxShadow: "0 2px 8px rgba(0,0,0,0.02)" }}>
              <div style={{ fontSize: "0.75rem", fontWeight: 700, textTransform: "uppercase", color: "var(--text-tertiary, #9ca3af)", letterSpacing: "0.05em", marginBottom: "8px" }}>
                Phone Numbers
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                {contact.phones.map((p, i) => (
                  <div key={i} style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <a
                      href={`tel:${p.raw}`}
                      style={{ color: "var(--text-primary, #111827)", fontWeight: 600, fontSize: "0.95rem", textDecoration: "none", display: "flex", alignItems: "center", gap: "10px" }}
                    >
                      <i className="fa-solid fa-phone" style={{ color: "var(--accent, #4f4bc4)", fontSize: "0.9rem" }} />
                      {p.raw}
                    </a>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Emails */}
          {contact.emails?.length > 0 && (
            <div style={{ background: "#ffffff", borderRadius: "18px", padding: "16px 20px", border: "1px solid var(--border-color, #e5e7eb)", boxShadow: "0 2px 8px rgba(0,0,0,0.02)" }}>
              <div style={{ fontSize: "0.75rem", fontWeight: 700, textTransform: "uppercase", color: "var(--text-tertiary, #9ca3af)", letterSpacing: "0.05em", marginBottom: "8px" }}>
                Email Addresses
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                {contact.emails.map((e, i) => (
                  <div key={i} style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <a
                      href={`mailto:${e.value}`}
                      style={{ color: "var(--text-primary, #111827)", fontWeight: 600, fontSize: "0.95rem", textDecoration: "none", display: "flex", alignItems: "center", gap: "10px" }}
                    >
                      <i className="fa-solid fa-envelope" style={{ color: "var(--accent, #4f4bc4)", fontSize: "0.9rem" }} />
                      {e.value}
                    </a>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Websites */}
          {contact.websites?.length > 0 && (
            <div style={{ background: "#ffffff", borderRadius: "18px", padding: "16px 20px", border: "1px solid var(--border-color, #e5e7eb)", boxShadow: "0 2px 8px rgba(0,0,0,0.02)" }}>
              <div style={{ fontSize: "0.75rem", fontWeight: 700, textTransform: "uppercase", color: "var(--text-tertiary, #9ca3af)", letterSpacing: "0.05em", marginBottom: "8px" }}>
                Websites & Links
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                {contact.websites.map((w, i) => {
                  const url = w.normalized || (w.raw.startsWith("http") ? w.raw : `https://${w.raw}`);
                  const platform = detectSocialPlatform(w.raw);
                  return (
                    <div key={i} style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                      <a
                        href={url}
                        target="_blank"
                        rel="noreferrer"
                        style={{ color: "#2563eb", fontWeight: 600, fontSize: "0.95rem", textDecoration: "none", display: "flex", alignItems: "center", gap: "10px" }}
                      >
                        {platform ? (
                          <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", color: platform.color, background: platform.bg, border: `1px solid ${platform.borderColor}`, padding: "2px 8px", borderRadius: "8px", fontSize: "0.82rem", fontWeight: 700 }}>
                            <i className={platform.icon} style={{ fontSize: "0.95rem" }} />
                            {platform.name}
                          </span>
                        ) : (
                          <i className="fa-solid fa-globe" style={{ color: "var(--accent, #4f4bc4)", fontSize: "0.9rem" }} />
                        )}
                        <span>{w.raw}</span>
                      </a>
                      <i className="fa-solid fa-arrow-up-right-from-square" style={{ color: "var(--text-tertiary, #9ca3af)", fontSize: "0.8rem" }} />
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Addresses */}
          {contact.addresses?.length > 0 && (
            <div style={{ background: "#ffffff", borderRadius: "18px", padding: "16px 20px", border: "1px solid var(--border-color, #e5e7eb)", boxShadow: "0 2px 8px rgba(0,0,0,0.02)" }}>
              <div style={{ fontSize: "0.75rem", fontWeight: 700, textTransform: "uppercase", color: "var(--text-tertiary, #9ca3af)", letterSpacing: "0.05em", marginBottom: "8px" }}>
                Address
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                {contact.addresses.map((a, i) => {
                  const fullAddress = (a.display_lines || []).filter(Boolean).join(", ");
                  const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddress)}`;

                  return (
                    <a
                      key={i}
                      href={mapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        display: "flex",
                        alignItems: "flex-start",
                        justifyContent: "space-between",
                        gap: "10px",
                        color: "var(--text-primary, #111827)",
                        fontSize: "0.9rem",
                        lineHeight: 1.5,
                        textDecoration: "none",
                        padding: "6px 8px",
                        margin: "0 -8px",
                        borderRadius: "10px",
                        transition: "background 0.15s ease",
                      }}
                      onMouseEnter={(e) => (e.currentTarget.style.background = "var(--bg-secondary, #f9fafb)")}
                      onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                      title="Open in Google Maps"
                    >
                      <div style={{ display: "flex", alignItems: "flex-start", gap: "10px" }}>
                        <i className="fa-solid fa-location-dot" style={{ color: "var(--accent, #4f4bc4)", marginTop: "3px", fontSize: "0.95rem", flexShrink: 0 }} />
                        <div style={{ whiteSpace: "pre-line" }}>
                          {a.display_lines?.join("\n") || "Address details not available"}
                        </div>
                      </div>
                      <i className="fa-solid fa-arrow-up-right-from-square" style={{ color: "var(--text-tertiary, #9ca3af)", fontSize: "0.8rem", marginTop: "4px", flexShrink: 0 }} />
                    </a>
                  );
                })}
              </div>
            </div>
          )}

          {/* Extra Fields (Metadata) */}
          {hasExtraFields && (
            <div style={{ background: "#ffffff", borderRadius: "18px", padding: "16px 20px", border: "1px solid var(--border-color, #e5e7eb)", boxShadow: "0 2px 8px rgba(0,0,0,0.02)" }}>
              <div style={{ fontSize: "0.75rem", fontWeight: 700, textTransform: "uppercase", color: "var(--text-tertiary, #9ca3af)", letterSpacing: "0.05em", marginBottom: "12px", display: "flex", alignItems: "center", gap: "6px" }}>
                <i className="fa-solid fa-sparkles" style={{ color: "var(--accent-secondary, #a2333a)" }} /> Additional Card Details
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "12px" }}>
                {extraFieldKeys.map((key) => {
                  const field = contact.extra_fields?.[key];
                  if (!field || !field.value) return null;
                  const platform = detectSocialPlatform(field.value);
                  return (
                    <div key={key} style={{ background: "var(--bg-secondary, #f9fafb)", borderRadius: "12px", padding: "10px 14px", border: "1px solid var(--border-color, #f3f4f6)" }}>
                      <div style={{ fontSize: "0.7rem", fontWeight: 700, color: "var(--text-secondary, #6b7280)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: "4px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
                        <span>{humanizeKey(key)}</span>
                        {platform && (
                          <span style={{ display: "inline-flex", alignItems: "center", gap: "4px", color: platform.color, background: platform.bg, border: `1px solid ${platform.borderColor}`, padding: "1px 6px", borderRadius: "6px", fontSize: "0.68rem", fontWeight: 700, textTransform: "none" }}>
                            <i className={platform.icon} /> {platform.name}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: "0.9rem", fontWeight: 600, color: "var(--text-primary, #111827)", wordBreak: "break-word" }}>
                        {field.value}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Original Card Scans Accordion */}
        {hasCardImage && (
          <div style={{ marginBottom: "20px" }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setShowCardScan(!showCardScan)}
              style={{ width: "100%", justifyContent: "center", gap: "8px", background: "#ffffff", borderRadius: "16px", padding: "12px", border: "1px solid var(--border-color, #e5e7eb)" }}
            >
              <i className="fa-solid fa-id-card" style={{ color: "var(--accent, #4f4bc4)" }} />
              {showCardScan ? "Hide Original Card Photos" : "View Original Visiting Card Photos"}
            </button>

            {showCardScan && (
              <div style={{ display: "flex", flexDirection: "column", gap: "12px", marginTop: "12px" }}>
                {contact.source?.front_image_url && (
                  <div style={{ borderRadius: "16px", overflow: "hidden", border: "1px solid var(--border-color, #e5e7eb)", boxShadow: "0 4px 12px rgba(0,0,0,0.06)" }}>
                    <img src={contact.source.front_image_url} alt="Card Front" style={{ width: "100%", height: "auto", display: "block" }} />
                  </div>
                )}
                {contact.source?.back_image_url && (
                  <div style={{ borderRadius: "16px", overflow: "hidden", border: "1px solid var(--border-color, #e5e7eb)", boxShadow: "0 4px 12px rgba(0,0,0,0.06)" }}>
                    <img src={contact.source.back_image_url} alt="Card Back" style={{ width: "100%", height: "auto", display: "block" }} />
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // ═════════════════════════════════════════════════════════════════
  // EDIT MODE
  // ═════════════════════════════════════════════════════════════════
  return (
    <div className="review">
      <div className="page-header">
        <div>
          <button
            className="btn btn-ghost btn-sm"
            onClick={handleCancelEdit}
          >
            <i className="fa-solid fa-arrow-left" /> Cancel Edit
          </button>
          <h1 style={{ fontSize: "1.75rem", fontWeight: 800, letterSpacing: "-0.03em" }}>Edit Contact</h1>
        </div>
        <button className="btn btn-danger btn-sm" onClick={() => setShowDelete(true)}>
          <i className="fa-solid fa-trash" /> Delete
        </button>
      </div>

      {showDelete && (
        <div className="inline-confirm">
          <p>Are you sure you want to delete this contact?</p>
          <div className="delete-actions">
            <button className="btn btn-danger btn-sm" onClick={onDelete}>
              Yes, Delete
            </button>
            <button className="btn btn-ghost btn-sm" onClick={() => setShowDelete(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Card Photo Preview Section if available */}
      {hasCardImage && (
        <div style={{ marginBottom: "16px" }}>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setShowCardScan(!showCardScan)}
            style={{ width: "100%", justifyContent: "center", gap: "8px", background: "var(--bg-secondary)", borderRadius: "12px", padding: "10px" }}
          >
            <i className="fa-solid fa-id-card" />
            {showCardScan ? "Hide Card Scans" : "View Original Card Scans"}
          </button>

          {showCardScan && (
            <div style={{ display: "flex", flexDirection: "column", gap: "12px", marginTop: "12px" }}>
              {contact.source?.front_image_url && (
                <div style={{ borderRadius: "12px", overflow: "hidden", border: "1px solid var(--border)" }}>
                  <img src={contact.source.front_image_url} alt="Card Front" style={{ width: "100%", height: "auto", display: "block" }} />
                </div>
              )}
              {contact.source?.back_image_url && (
                <div style={{ borderRadius: "12px", overflow: "hidden", border: "1px solid var(--border)" }}>
                  <img src={contact.source.back_image_url} alt="Card Back" style={{ width: "100%", height: "auto", display: "block" }} />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <section className="field-group">
        {contact.logo_url && (
          <div className="flex justify-center mb-6 mt-2">
            <div className="w-24 h-24 rounded-full overflow-hidden border-4 border-white shadow-lg bg-gray-50 flex items-center justify-center text-gray-400">
              {!logoError ? (
                <img
                  src={contact.logo_url}
                  alt="Extracted Logo"
                  className="w-full h-full object-contain"
                  onError={() => setLogoError(true)}
                />
              ) : (
                <i className="fa-solid fa-image text-3xl" />
              )}
            </div>
          </div>
        )}

        <label>
          <span className="field-label">
            Name <ConfidenceDot level={contact.person?.level || "high"} />
          </span>
          <input
            value={contact.person?.display_name ?? ""}
            onChange={(e) => {
              update("person", { ...contact.person, display_name: e.target.value, source: "user" });
              if (error) setError(null);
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
            Job title <ConfidenceDot level={contact.organization?.level || "high"} />
          </span>
          <input
            value={contact.organization?.job_title ?? ""}
            onChange={(e) => {
              update("organization", { ...contact.organization, job_title: e.target.value, source: "user" });
              if (error) setError(null);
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
            Company <ConfidenceDot level={contact.organization?.level || "high"} />
          </span>
          <input
            value={contact.organization?.name ?? ""}
            onChange={(e) => {
              update("organization", { ...contact.organization, name: e.target.value, source: "user" });
              if (error) setError(null);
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
            value={contact.organization?.department ?? ""}
            onChange={(e) => {
              update("organization", { ...contact.organization, department: e.target.value, source: "user" });
              if (error) setError(null);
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
        items={contact.phones || []}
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
                  if (error) setError(null);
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
        level={(item) => item.level || "high"}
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
        items={contact.emails || []}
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
                  if (error) setError(null);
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
        level={(item) => item.level || "high"}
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
        items={contact.websites || []}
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
                  if (error) setError(null);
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
        level={(item) => item.level || "high"}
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
        items={contact.addresses || []}
        render={(item, i) => {
          const fieldKey = `addresses[${i}]`;
          const aError = errorsByField[fieldKey];
          const aWarnings = warningsByField[fieldKey];
          return (
            <div style={{ flex: 1, display: "flex", flexDirection: "column" }}>
              <textarea
                value={item.display_lines?.join("\n") || ""}
                onChange={(e) => {
                  const next = [...contact.addresses];
                  next[i] = { ...item, display_lines: e.target.value.split("\n"), source: "user" };
                  update("addresses", next);
                  if (error) setError(null);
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
        level={(item) => item.level || "high"}
        onRemove={(i) => update("addresses", contact.addresses.filter((_, idx) => idx !== i))}
        onAdd={() =>
          update("addresses", [
            ...contact.addresses,
            { label: null, display_lines: [""], locality: null, region: null, postal_code: null, country: null, confidence: 1, level: "high", source: "user" },
          ])
        }
      />

      {/* ── Detected Fields / Extra Fields Section ── */}
      <section className="field-group extra-fields-section">
        <h2 className="group-title" style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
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
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setShowAddField(!showAddField)}
            style={{ fontSize: "0.8rem", padding: "2px 8px" }}
          >
            {showAddField ? "Cancel" : "+ Add field"}
          </button>
        </h2>

        {showAddField && (
          <div style={{
            display: "flex",
            flexDirection: "column",
            gap: "8px",
            padding: "12px",
            background: "var(--bg-secondary)",
            borderRadius: "12px",
            marginBottom: "12px"
          }}>
            <input
              placeholder="Field name (e.g. Social Media, Qualifications, Tagline)"
              value={newFieldKey}
              onChange={(e) => setNewFieldKey(e.target.value)}
            />
            <input
              placeholder="Field value (e.g. https://instagram.com/bizscan)"
              value={newFieldValue}
              onChange={(e) => setNewFieldValue(e.target.value)}
            />
            {detectSocialPlatform(newFieldValue) && (
              <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "0.78rem", fontWeight: 700, color: detectSocialPlatform(newFieldValue)!.color }}>
                <i className={detectSocialPlatform(newFieldValue)!.icon} />
                Detected Platform: {detectSocialPlatform(newFieldValue)!.name}
              </div>
            )}
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={handleAddCustomField}
              disabled={!newFieldKey.trim() || !newFieldValue.trim()}
              style={{ alignSelf: "flex-end" }}
            >
              Add Field
            </button>
          </div>
        )}

        {hasExtraFields ? (
          extraFieldKeys.map((key) => {
            const field = contact.extra_fields?.[key];
            if (!field) return null;
            const fieldKey = `extra_fields.${key}`;
            const efError = errorsByField[fieldKey];
            const efWarnings = warningsByField[fieldKey];
            const platform = detectSocialPlatform(field.value);
            return (
              <div key={key} className="repeated-row" style={{ alignItems: "flex-start" }}>
                <div style={{ paddingTop: "10px" }}>
                  <ConfidenceDot level={field.level || "high"} />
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
                    <span>{humanizeKey(key)}</span>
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
                    value={field.value ?? ""}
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
                  <i className="fa-solid fa-xmark" />
                </button>
              </div>
            );
          })
        ) : (
          !showAddField && (
            <p className="subtle" style={{ fontSize: "0.85rem", margin: "4px 0 8px" }}>
              No extra fields detected. Click "+ Add field" to add custom metadata.
            </p>
          )
        )}
      </section>

      {error && (
        <div style={{
          background: "#fef2f2",
          border: "1px solid #fecaca",
          borderRadius: "12px",
          padding: "10px 14px",
          color: "#991b1b",
          fontSize: "0.85rem",
          fontWeight: 600,
          marginTop: "16px",
          display: "flex",
          alignItems: "center",
          gap: "8px"
        }}>
          <i className="fa-solid fa-circle-exclamation" />
          <span>{error}</span>
        </div>
      )}

      <button className="btn btn-primary btn-wide" onClick={onSave} disabled={saving} style={{ marginTop: "24px" }}>
        {saving ? "Saving…" : "Save Changes"}
      </button>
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
            <i className="fa-solid fa-xmark" />
          </button>
        </div>
      ))}
      <button className="btn btn-ghost btn-sm" onClick={onAdd}>
        + Add {singular}
      </button>
    </section>
  );
}