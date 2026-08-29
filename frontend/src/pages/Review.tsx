import { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { getCardJob, approveCardJob, deleteCardJob } from "../api";
import type { DraftContact, ConfidenceLevel, ExtraField } from "../types";

/** Human-readable labels for extra field keys. */
const EXTRA_FIELD_LABELS: Record<string, string> = {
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
  const [showForm, setShowForm] = useState(false);
  const [imgSize, setImgSize] = useState({ width: 0, height: 0 });
  const [backImgSize, setBackImgSize] = useState({ width: 0, height: 0 });
  const [logoError, setLogoError] = useState(false);


  useEffect(() => {
    if (!jobId) return;
    getCardJob(jobId).then((job) => setContact(job.draft_contact));
  }, [jobId]);

  if (!contact) return <div className="page-loading"><div className="spinner" /><p>Loading draft…</p></div>;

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

  async function handleApprove() {
    if (!jobId || !contact) return;
    setSaving(true);
    setSaveError(null);
    try {
      await approveCardJob(jobId, contact);
      setSaved(true);
      setTimeout(() => navigate("/"), 1200);
    } catch (err: unknown) {
      setSaveError((err as Error).message ?? "Failed to save contact");
      setSaving(false);
    }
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
    setSaving(true);
    setSaveError(null);
    try {
      const result = await approveCardJob(jobId, contact);
      if (result.status === "duplicate_warning") {
        setSaveError(`${result.message} Save again to create a new contact anyway.`);
        return;
      }
      setSaved(true);
      // Navigate to dashboard after a brief delay
      setTimeout(() => navigate("/"), 1500);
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
        <div className="saved-icon"><i className="text-green-600 fa-solid fa-check"></i></div>
        <h1>Contact saved!</h1>
        <p className="subtle">Redirecting to dashboard…</p>
      </div>
    );
  }

  if (!showForm && contact.source?.front_image_url) {
    return (
      <div className="review">
        <h1 style={{ fontSize: '1.75rem', fontWeight: 800, letterSpacing: '-0.03em' }}>Review Detected Details</h1>
        <p className="subtle">Verify the extracted fields and logos below.</p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', width: '100%', maxWidth: '600px', margin: '0 auto' }}>
          <div style={{ position: 'relative', overflow: 'hidden', borderRadius: '12px', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}>
            <img
              src={contact.source.front_image_url}
              style={{ width: '100%', height: 'auto', display: 'block' }}
              alt="Card Front with bounding boxes"
              onLoad={(e) => {
                setImgSize({
                  width: e.currentTarget.naturalWidth,
                  height: e.currentTarget.naturalHeight
                });
              }}
            />
          {imgSize.width > 0 && (
            <svg
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: '100%',
                pointerEvents: 'none',
                overflow: 'visible'
              }}
              viewBox={`0 0 ${imgSize.width} ${imgSize.height}`}
              preserveAspectRatio="none"
            >
              {contact.source.bounding_boxes?.map((box, idx) => {
                let color = '#FF3B30'; // red (low)
                if (box.confidence >= 0.85) color = '#34C759'; // green (high)
                else if (box.confidence >= 0.55) color = '#FFCC00'; // yellow (medium)

                if (box.type === 'logo') {
                  color = '#007AFF'; // blue for logo
                }

                // Map vertices into the SVG polygon points format: "x1,y1 x2,y2 ..."
                const points = box.vertices.map(v => `${v[0]},${v[1]}`).join(' ');

                return (
                  <polygon
                    key={idx}
                    points={points}
                    fill={`${color}1A`}
                    stroke={color}
                    strokeWidth={Math.max(1, imgSize.width / 800)}
                  />
                );
              })}
            </svg>
          )}
          </div>
          {contact.source.back_image_url && (
            <div style={{ position: 'relative', overflow: 'hidden', borderRadius: '12px', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}>
              <img
                src={contact.source.back_image_url}
                style={{ width: '100%', height: 'auto', display: 'block' }}
                alt="Card Back with bounding boxes"
                onLoad={(e) => {
                  setBackImgSize({
                    width: e.currentTarget.naturalWidth,
                    height: e.currentTarget.naturalHeight
                  });
                }}
              />
              {backImgSize.width > 0 && contact.source.back_bounding_boxes && contact.source.back_bounding_boxes.length > 0 && (
                <svg
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: '100%',
                    pointerEvents: 'none',
                    overflow: 'visible'
                  }}
                  viewBox={`0 0 ${backImgSize.width} ${backImgSize.height}`}
                  preserveAspectRatio="none"
                >
                  {contact.source.back_bounding_boxes.map((box, idx) => {
                    let color = '#FF3B30'; // red (low)
                    if (box.confidence >= 0.85) color = '#34C759'; // green (high)
                    else if (box.confidence >= 0.55) color = '#FFCC00'; // yellow (medium)

                    if (box.type === 'logo') {
                      color = '#007AFF'; // blue for logo
                    }

                    // Map vertices into the SVG polygon points format: "x1,y1 x2,y2 ..."
                    const points = box.vertices.map(v => `${v[0]},${v[1]}`).join(' ');

                    return (
                      <polygon
                        key={idx}
                        points={points}
                        fill={`${color}1A`}
                        stroke={color}
                        strokeWidth={Math.max(1, backImgSize.width / 800)}
                      />
                    );
                  })}
                </svg>
              )}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: '12px', justifyContent: 'center', marginTop: '24px' }}>
          <button className="btn btn-ghost btn-wide" onClick={onRetake}>
            Retake
          </button>
          <button className="btn btn-primary btn-wide" onClick={() => setShowForm(true)}>
            Approve details
          </button>
        </div>
      </div>
    );
  }

  const extraFieldKeys = Object.keys(contact.extra_fields || {});
  const hasExtraFields = extraFieldKeys.length > 0;


  return (
    <div className="review">
      <h1 style={{ fontSize: '1.75rem', fontWeight: 800, letterSpacing: '-0.03em' }}>Review Contact</h1>
      <p className="subtle">Low-confidence fields are marked — check those first.</p>

      {contact.logo_url && (
        <div className="flex justify-center mb-6 mt-4">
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
                      gap: 6,
                    }}>
                      {humanizeKey(key)}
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

      <button className="btn btn-primary btn-wide" onClick={onSave} disabled={saving}>
        {saving ? "Saving…" : "Save contact"}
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