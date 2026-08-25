import { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { getContact, updateContact, deleteContact } from "../api";
import type { Contact, ConfidenceLevel } from "../types";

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

  useEffect(() => {
    if (!contactId) return;
    getContact(contactId)
      .then(setContact)
      .catch(() => setError("Contact not found"));
  }, [contactId]);

  if (error && !contact) {
    return (
      <div className="empty-state">
        <div className="empty-icon"><i className="fa-solid fa-triangle-exclamation"></i></div>
        <h3>{error}</h3>
        <button className="btn btn-primary" onClick={() => navigate("/contacts")}>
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
      navigate("/contacts");
    } catch {
      setError("Delete failed.");
    }
  }

  return (
    <div className="review">
      <div className="page-header">
        <div>
          <button className="btn btn-ghost btn-sm" onClick={() => navigate("/contacts")}>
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
