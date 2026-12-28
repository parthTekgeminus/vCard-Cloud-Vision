import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Plus,
  X,
  Save,
  Trash2,
  Download,
  Star,
  Mail,
  Phone,
  Globe,
  RefreshCw,
  Sparkles,
  UserRound,
  Building2,
  type LucideIcon,
} from "lucide-react";
import { motion } from "framer-motion";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import FieldFeedback, { getFieldBorderStyle } from "@/components/FieldFeedback";
import {
  approveCardJob,
  createContact,
  deleteCardJob,
  deleteContact,
  getCardJob,
  getContact,
  pollJobUntilReady,
  retryCardJob,
  updateContact,
} from "@/api";
import { buildVCard, downloadTextFile } from "@/utils/vcard";
import {
  deduplicateEmails,
  deduplicatePhones,
  deduplicateWebsites,
  sanitizeContactFields,
} from "@/utils/contactCleanup";
import {
  applyWarningSuggestion,
  groupWarningsByField,
  judgeContactFields,
  mergeFieldWarnings,
  validateContactFields,
} from "@/utils/fieldJudge";
import type {
  CardJob,
  ConfidenceLevel,
  Contact,
  DraftContact,
  FieldMeta,
  Warning,
} from "@/types";

const META = { confidence: 1, level: "high" as const, source: "user" as const };

function ConfidenceBadge({
  meta,
  hasValue,
  review,
}: {
  meta?: Partial<FieldMeta>;
  hasValue: boolean;
  review: boolean;
}) {
  if (!hasValue || !meta) return null;
  if (!review && (!meta.source || meta.source === "user")) return null;

  if (meta.source === "user") {
    return (
      <p className="confidence user">
        <span className="dot" aria-hidden="true" />
        Edited by you
      </p>
    );
  }

  const score =
    typeof meta.confidence === "number" && Number.isFinite(meta.confidence)
      ? Math.min(1, Math.max(0, meta.confidence))
      : undefined;
  const level: ConfidenceLevel =
    meta.level === "high" || meta.level === "medium" || meta.level === "low"
      ? meta.level
      : score !== undefined
        ? score >= 0.85
          ? "high"
          : score >= 0.55
            ? "medium"
            : "low"
        : "low";
  const pct = score !== undefined ? ` (${Math.round(score * 100)}%)` : "";

  return (
    <p className={`confidence ${level}`}>
      <span className="dot" aria-hidden="true" />
      {level} confidence{pct}
    </p>
  );
}

function emptyContact(): DraftContact {
  return {
    person: {
      ...META,
      display_name: null,
      given_name: null,
      middle_name: null,
      family_name: null,
      honorific: null,
      suffix: null,
    },
    organization: { ...META, name: null, department: null, job_title: null },
    phones: [],
    emails: [],
    websites: [],
    addresses: [],
    extra_fields: {},
    source: {},
    processing: {},
    is_starred: false,
  };
}

/** Summarizes what the AI read from the scanned card above the editable fields in review mode. */
function AiSummary({ draft }: { draft: DraftContact }) {
  const worst = (items: { level: string }[]) =>
    items.some((i) => i.level === "low")
      ? "low"
      : items.some((i) => i.level === "medium")
        ? "medium"
        : "high";

  const rows: {
    label: string;
    Icon: LucideIcon;
    value: string;
    level: string;
  }[] = [
    {
      label: "Name",
      Icon: UserRound,
      value: draft.person?.display_name || "",
      level: draft.person?.level || "high",
    },
    {
      label: "Company",
      Icon: Building2,
      value: draft.organization?.name || "",
      level: draft.organization?.level || "high",
    },
    {
      label: "Phone numbers",
      Icon: Phone,
      value: (draft.phones || [])
        .map((p) => p.raw)
        .filter(Boolean)
        .join(", "),
      level: worst(draft.phones || []),
    },
    {
      label: "Emails",
      Icon: Mail,
      value: (draft.emails || [])
        .map((e) => e.value)
        .filter(Boolean)
        .join(", "),
      level: worst(draft.emails || []),
    },
  ];

  return (
    <motion.section
      className="panel ai-panel"
      aria-label="AI extraction"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
    >
      <div className="panel-head">
        <h2>
          <Sparkles />
          AI extraction
        </h2>
      </div>
      <dl className="ai-list">
        {rows.map(({ label, Icon, value, level }, i) => (
          <motion.div
            className="ai-item"
            key={label}
            initial={{ opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.3, delay: 0.08 * (i + 1) }}
          >
            <span
              className={`icon-tile ${value ? "tone-primary" : "tone-muted"}`}
            >
              <Icon />
            </span>
            <div>
              <dt>{label}</dt>
              <dd className={value ? "" : "empty-value"}>
                {value || "Not found on the card"}
              </dd>
            </div>
            {value && (
              <span
                className={`status-chip ${level === "low" ? "low" : level === "medium" ? "warning" : ""}`}
              >
                <span className="dot" />
                {level} confidence
              </span>
            )}
          </motion.div>
        ))}
      </dl>
      <p className="ai-note">
        Read by AI from your card photo. Check and correct the fields below
        before saving.
      </p>
    </motion.section>
  );
}

export default function Editor({ review = false }: { review?: boolean }) {
  const { jobId, contactId } = useParams();
  const id = review ? jobId : contactId;
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [draft, setDraft] = useState<DraftContact>(emptyContact);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [duplicate, setDuplicate] = useState<Contact | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [back, setBack] = useState(false);
  const [logoError, setLogoError] = useState(false);

  const [addingField, setAddingField] = useState(false);
  const [newFieldKey, setNewFieldKey] = useState("");
  const [serverWarnings, setServerWarnings] = useState<Warning[]>([]);
  const [dismissedWarnings, setDismissedWarnings] = useState<Set<string>>(
    () => new Set(),
  );

  const {
    data,
    isPending,
    error: loadError,
  } = useQuery<CardJob | Contact>({
    queryKey: [review ? "job" : "contact", id],
    queryFn: () => (review ? getCardJob(id || "") : getContact(id || "")),
    enabled: Boolean(id),
  });

  useEffect(() => {
    if (!data) return;
    if ("draft_contact" in data) {
      setServerWarnings(data.warnings || []);
      if (data.draft_contact) {
        setDraft(sanitizeContactFields(data.draft_contact));
      }
    } else {
      setServerWarnings([]);
      setDraft(
        sanitizeContactFields({
          ...data,
          extra_fields: data.extra_fields || {},
        }),
      );
    }
  }, [data]);

  const job = data && "draft_contact" in data ? data : null;

  function clearServerWarnings(fieldOrPrefix: string) {
    setServerWarnings((prev) =>
      prev.length === 0
        ? prev
        : prev.filter((w) =>
            fieldOrPrefix.endsWith("[")
              ? !w.field.startsWith(fieldOrPrefix)
              : w.field !== fieldOrPrefix,
          ),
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
    setDraft((prev) => applyWarningSuggestion(prev, w));
    setServerWarnings((prev) =>
      prev.length === 0
        ? prev
        : prev.filter((sw) => {
            if (w.suggestion?.action === "swap_person_company") {
              return (
                sw.field !== "person.display_name" &&
                sw.field !== "organization.name"
              );
            }
            return (
              sw.field !== w.field && sw.field !== w.suggestion?.target_field
            );
          }),
    );
    if (error) setError("");
  }

  async function save(action?: "check" | "create_new" | "update_existing") {
    setError("");
    const cleanedDraft: DraftContact = {
      ...draft,
      phones: (draft.phones || []).filter((p) => p.raw?.trim()),
      emails: (draft.emails || []).filter((e) => e.value?.trim()),
      websites: (draft.websites || []).filter((w) => w.raw?.trim()),
    };

    const { hasErrors } = validateContactFields(cleanedDraft);
    if (hasErrors) {
      setError("Please fix the highlighted validation errors before saving.");
      return;
    }

    const payload: DraftContact = {
      ...cleanedDraft,
      phones: deduplicatePhones(cleanedDraft.phones || []),
      emails: deduplicateEmails(cleanedDraft.emails || []),
      websites: deduplicateWebsites(cleanedDraft.websites || []),
    };

    setBusy(true);
    try {
      if (review && id) {
        const result = await approveCardJob(
          id,
          payload,
          action || "check",
          duplicate?.contact_id,
        );
        if (result.status === "duplicate" && result.duplicate) {
          setDuplicate(result.duplicate as Contact);
          return;
        }
        const savedId = result.contact_id || result.contact?.contact_id;
        if (!savedId) throw new Error("Card not saved");
        setDuplicate(null);
        queryClient.invalidateQueries();
        toast.success("Contact saved");
        navigate(`/contacts`, { replace: true });
      } else if (id) {
        const updated = await updateContact(id, {
          person: payload.person,
          organization: payload.organization,
          phones: payload.phones,
          emails: payload.emails,
          websites: payload.websites,
          addresses: payload.addresses,
          extra_fields: payload.extra_fields,
          is_starred: payload.is_starred,
        });
        queryClient.invalidateQueries();
        setDraft(sanitizeContactFields(updated));
        toast.success("Contact saved");
        navigate("/contacts", { replace: true });
      } else {
        const hasIdentity = Boolean(
          payload.person?.display_name?.trim() ||
          payload.organization?.name?.trim() ||
          payload.phones.length ||
          payload.emails.length ||
          payload.websites.length,
        );
        if (!hasIdentity) {
          setError(
            "Enter at least a name, company, phone number, email address, or website.",
          );
          return;
        }
        const created = await createContact(payload);
        queryClient.invalidateQueries();
        toast.success("Contact saved");
        navigate(`/`, { replace: true });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save card");
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (!id) return;
    setBusy(true);
    try {
      if (review) await deleteCardJob(id);
      else await deleteContact(id);
      setConfirmDeleteOpen(false);
      queryClient.invalidateQueries();
      toast.success("Card deleted");
      navigate("/", { replace: true });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not delete card");
    } finally {
      setBusy(false);
    }
  }

  async function handleRetry() {
    if (!id) return;
    setBusy(true);
    setError("");
    try {
      await retryCardJob(id);
      toast.success("Scan queued for retry…");
      await pollJobUntilReady(id);
      queryClient.invalidateQueries();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to process scan");
    } finally {
      setBusy(false);
    }
  }

  async function toggleStar() {
    const nextStarred = !draft.is_starred;
    setDraft((prev) => ({ ...prev, is_starred: nextStarred }));
    if (id && !review) {
      try {
        await updateContact(id, { is_starred: nextStarred });
        queryClient.invalidateQueries();
      } catch (err) {
        setDraft((prev) => ({ ...prev, is_starred: !nextStarred }));
        toast.error(
          err instanceof Error ? err.message : "Could not update star",
        );
      }
    }
  }

  function handleAddCustomField() {
    const cleanKey = newFieldKey
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_")
      .replace(/^_|_$/g, "");
    if (!cleanKey) return;
    setDraft((d) => ({
      ...d,
      extra_fields: {
        ...d.extra_fields,
        [cleanKey]: d.extra_fields?.[cleanKey] || { ...META, value: "" },
      },
    }));
    setNewFieldKey("");
    setAddingField(false);
  }

  const setPerson = (
    key: "display_name" | "given_name" | "family_name" | "honorific",
    value: string,
  ) => {
    setDraft((d) => ({ ...d, person: { ...d.person, [key]: value || null } }));
    clearServerWarnings(`person.${key}`);
  };

  const setOrg = (key: "name" | "job_title" | "department", value: string) => {
    setDraft((d) => ({
      ...d,
      organization: { ...d.organization, [key]: value || null },
    }));
    clearServerWarnings(`organization.${key}`);
  };

  const photo = back
    ? draft.source?.back_image_url
    : draft.source?.front_image_url;
  const { errorsByField } = validateContactFields(draft);
  const warningsByField = groupWarningsByField(
    mergeFieldWarnings(
      serverWarnings,
      judgeContactFields(draft),
      dismissedWarnings,
    ),
  );
  const bannerWarnings = serverWarnings.filter((w) =>
    ["OCR_UNAVAILABLE", "LOGO_PROVIDER", "VISUAL_VALIDATION_DEGRADED"].includes(
      w.code,
    ),
  );

  return (
    <main className="page editor-page">
      <div className="page-heading">
        <div className="back-heading">
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label="Back"
            onClick={() => navigate(review ? "/" : "/cards")}
          >
            <ArrowLeft />
          </Button>
          <h1>
            {review
              ? "Review Card"
              : id
                ? "Contact Details"
                : "Add Business Card"}
          </h1>
        </div>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={draft.is_starred ? "Unstar card" : "Star card"}
          className={draft.is_starred ? "starred" : ""}
          onClick={toggleStar}
        >
          <Star />
        </Button>
      </div>

      {Boolean(id) && isPending ? (
        <div className="spinner" />
      ) : loadError ? (
        <p role="alert" className="error-notice">
          {loadError instanceof Error
            ? loadError.message
            : "Could not load record"}
        </p>
      ) : (
        <>
          {(job?.status === "failed" || job?.error) && (
            <div className="error-notice">
              <p>
                {job.warnings?.[0]?.message ||
                  job.error ||
                  "Scan processing failed."}
              </p>
              <div className="mt-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={handleRetry}
                >
                  <RefreshCw />
                  Retry Scan
                </Button>
              </div>
            </div>
          )}

          {photo && (
            <>
              <div className="toolbar">
                <h2>Card Image</h2>
                <div className="flex items-center gap-3">
                  {draft.logo_url && !logoError && (
                    <img
                      src={draft.logo_url}
                      alt="Extracted company logo"
                      onError={() => setLogoError(true)}
                      className="h-8 w-8 rounded border bg-white object-contain p-0.5"
                    />
                  )}
                  {draft.source?.back_image_url && (
                    <div className="flex items-center gap-2.5">
                      <Button
                        type="button"
                        variant={!back ? "secondary" : "ghost"}
                        size="sm"
                        onClick={() => setBack(false)}
                      >
                        Front
                      </Button>
                      <Button
                        type="button"
                        variant={back ? "secondary" : "ghost"}
                        size="sm"
                        onClick={() => setBack(true)}
                      >
                        Back
                      </Button>
                    </div>
                  )}
                </div>
              </div>
              <a
                className="review-photo"
                href={photo}
                target="_blank"
                rel="noreferrer"
              >
                <img
                  className="review-image"
                  src={photo}
                  alt={
                    back ? "Back of business card" : "Front of business card"
                  }
                />
              </a>
            </>
          )}

          {review && job?.draft_contact?.processing?.["extractor_provider"] ? (
            <AiSummary draft={draft} />
          ) : null}

          {bannerWarnings.map((w, i) => (
            <p className="info-notice" key={`${w.code}-${i}`}>
              {w.message || w.code}
            </p>
          ))}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <section className="form-section">
              <h2>Personal Information</h2>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="display-name">Full Name</label>
                  <input
                    id="display-name"
                    value={draft.person?.display_name || ""}
                    onChange={(e) => setPerson("display_name", e.target.value)}
                    maxLength={120}
                    style={getFieldBorderStyle(
                      errorsByField["person.display_name"],
                      warningsByField["person.display_name"],
                    )}
                  />
                  <ConfidenceBadge
                    meta={draft.person}
                    hasValue={Boolean(draft.person?.display_name?.trim())}
                    review={review}
                  />
                  <FieldFeedback
                    error={errorsByField["person.display_name"]}
                    warnings={warningsByField["person.display_name"]}
                    onApplySuggestion={handleApplySuggestion}
                    onDismissWarning={dismissWarning}
                  />
                </div>
                <div className="field">
                  <label htmlFor="honorific">Honorific</label>
                  <input
                    id="honorific"
                    value={draft.person?.honorific || ""}
                    onChange={(e) => setPerson("honorific", e.target.value)}
                    maxLength={40}
                  />
                  <ConfidenceBadge
                    meta={draft.person}
                    hasValue={Boolean(draft.person?.honorific?.trim())}
                    review={review}
                  />
                </div>
              </div>
            </section>

            <section className="form-section">
              <h2>Organization</h2>
              <div className="form-grid">
                {(
                  [
                    { key: "name", label: "Company Name" },
                    { key: "job_title", label: "Job Title" },
                    { key: "department", label: "Department" },
                  ] as const
                ).map((f) => {
                  const fieldKey = `organization.${f.key}`;
                  return (
                    <div className="field" key={f.key}>
                      <label htmlFor={f.key}>{f.label}</label>
                      <input
                        id={f.key}
                        value={draft.organization?.[f.key] || ""}
                        onChange={(e) => setOrg(f.key, e.target.value)}
                        maxLength={f.key === "name" ? 100 : 120}
                        style={getFieldBorderStyle(
                          errorsByField[fieldKey],
                          warningsByField[fieldKey],
                        )}
                      />
                      <ConfidenceBadge
                        meta={draft.organization}
                        hasValue={Boolean(draft.organization?.[f.key]?.trim())}
                        review={review}
                      />
                      <FieldFeedback
                        error={errorsByField[fieldKey]}
                        warnings={warningsByField[fieldKey]}
                        onApplySuggestion={handleApplySuggestion}
                        onDismissWarning={dismissWarning}
                      />
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="form-section">
              <div className="section-head">
                <h2>Phone Numbers</h2>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setDraft((d) => ({
                      ...d,
                      phones: [
                        ...(d.phones || []),
                        { ...META, raw: "", normalized: null, label: "mobile" },
                      ],
                    }))
                  }
                >
                  <Plus />
                  Add Phone
                </Button>
              </div>
              {(draft.phones || []).map((p, i) => {
                const fieldKey = `phones[${i}]`;
                return (
                  <div key={i} className="mb-3">
                    <div className="field-row mb-0">
                      <input
                        aria-label={`Phone ${i + 1}`}
                        value={p.raw}
                        type="tel"
                        style={getFieldBorderStyle(
                          errorsByField[fieldKey],
                          warningsByField[fieldKey],
                        )}
                        onChange={(e) =>
                          setDraft((d) => ({
                            ...d,
                            phones: d.phones.map((item, j) =>
                              j === i
                                ? {
                                    ...item,
                                    raw: e.target.value,
                                    normalized: null,
                                  }
                                : item,
                            ),
                          }))
                        }
                      />
                      {p.raw && (
                        <Button asChild variant="ghost" size="icon">
                          <a href={`tel:${p.raw}`} aria-label="Call contact">
                            <Phone />
                          </a>
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        type="button"
                        size="icon"
                        aria-label="Remove phone"
                        onClick={() =>
                          setDraft((d) => ({
                            ...d,
                            phones: d.phones.filter((_, j) => j !== i),
                          }))
                        }
                      >
                        <X />
                      </Button>
                    </div>
                    <ConfidenceBadge
                      meta={p}
                      hasValue={Boolean(p.raw?.trim())}
                      review={review}
                    />
                    <FieldFeedback
                      error={errorsByField[fieldKey]}
                      warnings={warningsByField[fieldKey]}
                      onApplySuggestion={handleApplySuggestion}
                      onDismissWarning={dismissWarning}
                    />
                  </div>
                );
              })}
            </section>

            <section className="form-section">
              <div className="section-head">
                <h2>Email Addresses</h2>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setDraft((d) => ({
                      ...d,
                      emails: [
                        ...(d.emails || []),
                        { ...META, value: "", label: "work" },
                      ],
                    }))
                  }
                >
                  <Plus />
                  Add Email
                </Button>
              </div>
              {(draft.emails || []).map((emailItem, i) => {
                const fieldKey = `emails[${i}]`;
                return (
                  <div key={i} className="mb-3">
                    <div className="field-row mb-0">
                      <input
                        aria-label={`Email ${i + 1}`}
                        value={emailItem.value}
                        type="email"
                        style={getFieldBorderStyle(
                          errorsByField[fieldKey],
                          warningsByField[fieldKey],
                        )}
                        onChange={(e) =>
                          setDraft((d) => ({
                            ...d,
                            emails: d.emails.map((item, j) =>
                              j === i
                                ? { ...item, value: e.target.value }
                                : item,
                            ),
                          }))
                        }
                      />
                      {emailItem.value && (
                        <Button asChild variant="ghost" size="icon">
                          <a
                            href={`mailto:${emailItem.value}`}
                            aria-label="Email contact"
                          >
                            <Mail />
                          </a>
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label="Remove email"
                        onClick={() =>
                          setDraft((d) => ({
                            ...d,
                            emails: d.emails.filter((_, j) => j !== i),
                          }))
                        }
                      >
                        <X />
                      </Button>
                    </div>
                    <ConfidenceBadge
                      meta={emailItem}
                      hasValue={Boolean(emailItem.value?.trim())}
                      review={review}
                    />
                    <FieldFeedback
                      error={errorsByField[fieldKey]}
                      warnings={warningsByField[fieldKey]}
                      onApplySuggestion={handleApplySuggestion}
                      onDismissWarning={dismissWarning}
                    />
                  </div>
                );
              })}
            </section>

            <section className="form-section">
              <div className="section-head">
                <h2>Websites</h2>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setDraft((d) => ({
                      ...d,
                      websites: [
                        ...(d.websites || []),
                        { ...META, raw: "", normalized: null },
                      ],
                    }))
                  }
                >
                  <Plus />
                  Add Website
                </Button>
              </div>
              {(draft.websites || []).map((w, i) => {
                const fieldKey = `websites[${i}]`;
                return (
                  <div key={i} className="mb-3">
                    <div className="field-row mb-0">
                      <input
                        aria-label={`Website ${i + 1}`}
                        value={w.raw}
                        style={getFieldBorderStyle(
                          errorsByField[fieldKey],
                          warningsByField[fieldKey],
                        )}
                        onChange={(e) =>
                          setDraft((d) => ({
                            ...d,
                            websites: d.websites.map((item, j) =>
                              j === i
                                ? {
                                    ...item,
                                    raw: e.target.value,
                                    normalized: null,
                                  }
                                : item,
                            ),
                          }))
                        }
                      />
                      {w.raw && (
                        <Button asChild variant="ghost" size="icon">
                          <a
                            href={
                              /^https?:\/\//i.test(w.raw)
                                ? w.raw
                                : `https://${w.raw}`
                            }
                            target="_blank"
                            rel="noreferrer"
                            aria-label="Open website"
                          >
                            <Globe />
                          </a>
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label="Remove website"
                        onClick={() =>
                          setDraft((d) => ({
                            ...d,
                            websites: d.websites.filter((_, j) => j !== i),
                          }))
                        }
                      >
                        <X />
                      </Button>
                    </div>
                    <ConfidenceBadge
                      meta={w}
                      hasValue={Boolean(w.raw?.trim())}
                      review={review}
                    />
                    <FieldFeedback
                      error={errorsByField[fieldKey]}
                      warnings={warningsByField[fieldKey]}
                      onApplySuggestion={handleApplySuggestion}
                      onDismissWarning={dismissWarning}
                    />
                  </div>
                );
              })}
            </section>

            <section className="form-section">
              <div className="section-head">
                <h2>Addresses</h2>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setDraft((d) => ({
                      ...d,
                      addresses: [
                        ...(d.addresses || []),
                        {
                          ...META,
                          label: "office",
                          display_lines: [],
                          locality: null,
                          region: null,
                          postal_code: null,
                          country: null,
                        },
                      ],
                    }))
                  }
                >
                  <Plus />
                  Add Address
                </Button>
              </div>
              {(draft.addresses || []).map((a, i) => {
                const fieldKey = `addresses[${i}]`;
                return (
                  <div key={i} className="mb-3">
                    <div className="field-row mb-0">
                      <Textarea
                        aria-label={`Address ${i + 1}`}
                        value={(a.display_lines || []).join("\n")}
                        style={getFieldBorderStyle(
                          errorsByField[fieldKey],
                          warningsByField[fieldKey],
                        )}
                        onChange={(e) => {
                          clearServerWarnings(fieldKey);
                          setDraft((d) => ({
                            ...d,
                            addresses: d.addresses.map((item, j) =>
                              j === i
                                ? {
                                    ...item,
                                    display_lines: e.target.value.split("\n"),
                                  }
                                : item,
                            ),
                          }));
                        }}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label="Remove address"
                        onClick={() =>
                          setDraft((d) => ({
                            ...d,
                            addresses: d.addresses.filter((_, j) => j !== i),
                          }))
                        }
                      >
                        <X />
                      </Button>
                    </div>
                    <ConfidenceBadge
                      meta={a}
                      hasValue={Boolean((a.display_lines || []).join("").trim())}
                      review={review}
                    />
                    <FieldFeedback
                      error={errorsByField[fieldKey]}
                      warnings={warningsByField[fieldKey]}
                      onApplySuggestion={handleApplySuggestion}
                      onDismissWarning={dismissWarning}
                    />
                  </div>
                );
              })}
            </section>

            <section className="form-section">
              <div className="section-head">
                <h2>Additional Information</h2>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setAddingField((prev) => !prev)}
                >
                  <Plus />
                  Add Field
                </Button>
              </div>

              {addingField && (
                <div className="field-row mb-4">
                  <input
                    aria-label="Custom field name"
                    placeholder="Field name (e.g. services, tax_id)"
                    value={newFieldKey}
                    onChange={(e) => setNewFieldKey(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAddCustomField();
                      }
                    }}
                    autoFocus
                  />
                  <Button
                    type="button"
                    className="px-4"
                    onClick={handleAddCustomField}
                  >
                    Add
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="px-4"
                    onClick={() => {
                      setAddingField(false);
                      setNewFieldKey("");
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              )}

              {Object.entries(draft.extra_fields || {}).map(([key, item]) => {
                const fieldKey = `extra_fields.${key}`;
                return (
                  <div className="field" key={key}>
                    <label htmlFor={`extra-${key}`}>
                      {key.replace(/_/g, " ")}
                    </label>
                    <div className="field-row">
                      <Textarea
                        id={`extra-${key}`}
                        aria-label={key}
                        value={item.value}
                        style={getFieldBorderStyle(
                          errorsByField[fieldKey],
                          warningsByField[fieldKey],
                        )}
                        onChange={(e) => {
                          clearServerWarnings(fieldKey);
                          setDraft((d) => ({
                            ...d,
                            extra_fields: {
                              ...d.extra_fields,
                              [key]: {
                                ...item,
                                value: e.target.value,
                                source: "user",
                              },
                            },
                          }));
                        }}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove ${key}`}
                        onClick={() => {
                          clearServerWarnings(fieldKey);
                          setDraft((d) => {
                            const next = { ...d.extra_fields };
                            delete next[key];
                            return { ...d, extra_fields: next };
                          });
                        }}
                      >
                        <X />
                      </Button>
                    </div>
                    <ConfidenceBadge
                      meta={item}
                      hasValue={Boolean(item.value?.trim())}
                      review={review}
                    />
                    <FieldFeedback
                      error={errorsByField[fieldKey]}
                      warnings={warningsByField[fieldKey]}
                      onApplySuggestion={handleApplySuggestion}
                      onDismissWarning={dismissWarning}
                    />
                  </div>
                );
              })}
            </section>

            {draft.source?.raw_ocr_text && (
              <details className="form-section">
                <summary>Original OCR Text</summary>
                <pre className="ocr-text">{draft.source.raw_ocr_text}</pre>
              </details>
            )}

            {error && (
              <p className="error-notice" role="alert">
                {error}
              </p>
            )}

            <div className="editor-actions">
              {id && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Delete card"
                  title="Delete card"
                  onClick={() => setConfirmDeleteOpen(true)}
                >
                  <Trash2 />
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Download contact"
                title="Download contact"
                onClick={() =>
                  downloadTextFile(
                    buildVCard(draft),
                    `${draft.person?.display_name || draft.organization?.name || "contact"}.vcf`,
                  )
                }
              >
                <Download />
              </Button>
              <Button disabled={busy} type="submit">
                <Save />
                {busy ? "Saving…" : review ? "Approve & Save" : "Save Contact"}
              </Button>
            </div>
          </form>
        </>
      )}

      <Dialog
        open={confirmDeleteOpen}
        onOpenChange={(open) => !busy && setConfirmDeleteOpen(open)}
      >
        <DialogContent className="max-w-[calc(100vw-2rem)] sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete business card?</DialogTitle>
            <DialogDescription>
              This business card will be permanently deleted.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setConfirmDeleteOpen(false)}
              autoFocus
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={confirmDelete}
            >
              {busy ? "Deleting…" : "Delete Card"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(duplicate)}
        onOpenChange={(open) => !open && !busy && setDuplicate(null)}
      >
        <DialogContent className="max-w-[calc(100vw-2rem)] sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Contact already exists</DialogTitle>
            <DialogDescription>
              {duplicate?.person?.display_name ||
                duplicate?.organization?.name ||
                "A saved contact"}{" "}
              has matching contact details.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => setDuplicate(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void save("create_new")}
            >
              Save New
            </Button>
            <Button
              type="button"
              disabled={busy}
              onClick={() => void save("update_existing")}
            >
              Update Existing
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
