import { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { getContact, updateContact, deleteContact } from "../api";
import type { Contact, ConfidenceLevel, ExtraField } from "../types";

/** Human-readable labels for extra field keys. */
const EXTRA_FIELD_LABELS: Record<string, string> = {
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
  const [contact, setContact] = useState<Contact | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDelete, setShowDelete] = useState(false);
  const [logoError, setLogoError] = useState(false);
  const [showCardScan, setShowCardScan] = useState(false);
  const [newFieldKey, setNewFieldKey] = useState("");
  const [newFieldValue, setNewFieldValue] = useState("");
  const [showAddField, setShowAddField] = useState(false);

  useEffect(() => {
    if (!contactId) return;
    getContact(contactId)
      .then((c) => {
        setContact({
          ...c,
          extra_fields: c.extra_fields || {},
        });
      })
      .catch(() => setError("Contact not found"));
  }, [contactId]);

  if (error && !contact) {
    return (
      <div className="empty-state">
        <div className="empty-icon"><i className="fa-solid fa-triangle-exclamation"></i></div>
        <h3>{error}</h3>
        <button className="btn btn-primary" onClick={() => navigate("/")}>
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
        updated[fieldKey] = { value: newValue, confidence: 1, level: "high", evidence_ids: [], source: "user" };
      }
      return { ...c, extra_fields: updated };
    });
    setSaved(false);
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
    setSaving(true);
    setError(null);
    try {
      await updateContact(contactId, {
        person: contact.person,
        organization: contact.organization,
        phones: contact.phones,
        emails: contact.emails,
        websites: contact.websites,
        addresses: contact.addresses,
        extra_fields: contact.extra_fields || {},
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed.");
    } finally {
      setSaving(false);
    }
  }

  async function onDelete() {
    if (!contactId) return;
    try {
      await deleteContact(contactId);
      navigate("/", { replace: true });
    } catch {
      setError("Delete failed.");
    }
  }

  const extraFieldKeys = Object.keys(contact.extra_fields || {});
  const hasExtraFields = extraFieldKeys.length > 0;
  const hasCardImage = Boolean(contact.source?.front_image_url || contact.source?.back_image_url);

  return (
    <div className="review">
      <div className="page-header">
        <div>
          <button className="btn btn-ghost btn-sm" onClick={() => navigate("/")}>
            <i className="fa-solid fa-arrow-left"></i> Back
          </button>
          <h1 style={{ fontSize: '1.75rem', fontWeight: 800, letterSpacing: '-0.03em' }}>Edit Contact</h1>
        </div>
        <button className="btn btn-danger btn-sm" onClick={() => setShowDelete(true)}>
          <i className="fa-solid fa-trash"></i> Delete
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
            <i className="fa-solid fa-id-card"></i>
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
                <i className="fa-solid fa-image text-3xl"></i>
              )}
            </div>
          </div>
        )}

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
            onChange={(e) =>
              update("organization", { ...contact.organization, name: e.target.value, source: "user" })
            }
          />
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
        render={(item, i) => (
          <input
            value={item.raw}
            onChange={(e) => {
              const next = [...contact.phones];
              next[i] = { ...item, raw: e.target.value, source: "user" };
              update("phones", next);
            }}
          />
        )}
        level={(item) => item.level}
        onRemove={(i) => update("phones", contact.phones.filter((_, idx) => idx !== i))}
        onAdd={() =>
          update("phones", [
            ...contact.phones,
            { raw: "", normalized: null, label: null, confidence: 1, level: "high", evidence_ids: [], source: "user" },
          ])
        }
      />

      <RepeatedList
        title="Emails"
        items={contact.emails}
        render={(item, i) => (
          <input
            value={item.value}
            onChange={(e) => {
              const next = [...contact.emails];
              next[i] = { ...item, value: e.target.value, source: "user" };
              update("emails", next);
            }}
          />
        )}
        level={(item) => item.level}
        onRemove={(i) => update("emails", contact.emails.filter((_, idx) => idx !== i))}
        onAdd={() =>
          update("emails", [
            ...contact.emails,
            { value: "", label: null, confidence: 1, level: "high", evidence_ids: [], source: "user" },
          ])
        }
      />

      <RepeatedList
        title="Websites"
        items={contact.websites}
        render={(item, i) => (
          <input
            value={item.raw}
            onChange={(e) => {
              const next = [...contact.websites];
              next[i] = { ...item, raw: e.target.value, source: "user" };
              update("websites", next);
            }}
          />
        )}
        level={(item) => item.level}
        onRemove={(i) => update("websites", contact.websites.filter((_, idx) => idx !== i))}
        onAdd={() =>
          update("websites", [
            ...contact.websites,
            { raw: "", normalized: null, confidence: 1, level: "high", evidence_ids: [], source: "user" },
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
            { label: null, display_lines: [""], locality: null, region: null, postal_code: null, country: null, confidence: 1, level: "high", evidence_ids: [], source: "user" },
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
              placeholder="Field name (e.g. Qualifications, LinkedIn, Tagline)"
              value={newFieldKey}
              onChange={(e) => setNewFieldKey(e.target.value)}
            />
            <input
              placeholder="Field value"
              value={newFieldValue}
              onChange={(e) => setNewFieldValue(e.target.value)}
            />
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
            return (
              <div key={key} className="repeated-row">
                <ConfidenceDot level={field.level || "high"} />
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
                    gap: 6,
                  }}>
                    {humanizeKey(key)}
                  </div>
                  <input
                    value={field.value ?? ""}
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

      {error && <p className="error-text">{error}</p>}
      {saved && <p className="success-text"><i className="fa-solid fa-check"></i> Changes saved successfully</p>}

      <button className="btn btn-primary btn-wide" onClick={onSave} disabled={saving}>
        {saving ? "Saving…" : "Save Changes"}
      </button>
    </div>
  );
}

function RepeatedList<T>({
  title,
  items,
  render,
  level,
  onRemove,
  onAdd,
}: {
  title: string;
  items: T[];
  render: (item: T, i: number) => React.ReactNode;
  level: (item: T) => ConfidenceLevel;
  onRemove: (i: number) => void;
  onAdd: () => void;
}) {
  return (
    <section className="field-group">
      <h2 className="group-title">{title}</h2>
      {items.map((item, i) => (
        <div className="repeated-row" key={i}>
          <ConfidenceDot level={level(item)} />
          {render(item, i)}
          <button className="btn-icon" onClick={() => onRemove(i)} aria-label={`Remove ${title.slice(0, -1)}`}>
            <i className="fa-solid fa-xmark"></i>
          </button>
        </div>
      ))}
      <button className="btn btn-ghost btn-sm" onClick={onAdd}>
        + Add {title.slice(0, -1).toLowerCase()}
      </button>
    </section>
  );
}
