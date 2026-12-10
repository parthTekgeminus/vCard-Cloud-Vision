import { useEffect, useState, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { getContacts, getStarredContacts, deleteContact, updateContact } from "../api";
import type { Contact } from "../types";

function ContactAvatar({ contact, initials }: { contact: Contact, initials: string }) {
  const [logoError, setLogoError] = useState(false);
  if (contact.logo_url && !logoError) {
    return <img src={contact.logo_url} alt="Logo" className="avatar avatar-lg" style={{ objectFit: 'contain', background: '#fff' }} onError={() => setLogoError(true)} />;
  }
  return <div className="avatar avatar-lg">{initials}</div>;
}

const PAGE_SIZE = 50;

export default function Contacts({ filter = 'all' }: { filter?: 'all' | 'starred' }) {
  const navigate = useNavigate();
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
  const observerTarget = useRef<HTMLDivElement | null>(null);

  const fetchContacts = useCallback(async (query?: string) => {
    setLoading(true);
    try {
      const data = filter === 'starred'
        ? await getStarredContacts(query || undefined, 0, PAGE_SIZE)
        : await getContacts(query || undefined, 0, PAGE_SIZE);
      setContacts(data.contacts);
      setTotal(data.total);
    } catch {
      setContacts([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [filter]);

  const loadMore = useCallback(async () => {
    if (loadingMore || loading || contacts.length >= total) return;
    setLoadingMore(true);
    try {
      const skip = contacts.length;
      const data = filter === 'starred'
        ? await getStarredContacts(search || undefined, skip, PAGE_SIZE)
        : await getContacts(search || undefined, skip, PAGE_SIZE);

      setContacts((prev) => {
        const existingIds = new Set(prev.map((c) => c.contact_id));
        const newItems = data.contacts.filter((c) => !existingIds.has(c.contact_id));
        return [...prev, ...newItems];
      });
      setTotal(data.total);
    } catch (err) {
      console.error("Failed to load more contacts:", err);
    } finally {
      setLoadingMore(false);
    }
  }, [contacts.length, total, loadingMore, loading, filter, search]);

  // Infinite scroll observer: triggers loadMore when user scrolls near the end
  useEffect(() => {
    const target = observerTarget.current;
    if (!target) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && contacts.length < total && !loading && !loadingMore) {
          loadMore();
        }
      },
      { rootMargin: "300px" }
    );

    observer.observe(target);
    return () => observer.disconnect();
  }, [loadMore, contacts.length, total, loading, loadingMore]);

  // Clear search on filter change
  useEffect(() => {
    setSearch("");
  }, [filter]);

  // Debounced fetch on search or filter change
  useEffect(() => {
    const timer = setTimeout(() => {
      fetchContacts(search);
    }, 250);
    return () => clearTimeout(timer);
  }, [search, fetchContacts]);

  async function handleDelete(contactId: string) {
    try {
      await deleteContact(contactId);
      setContacts((prev) => prev.filter((c) => c.contact_id !== contactId));
      setTotal((prev) => Math.max(0, prev - 1));
    } catch {
      // ignore
    }
  }

  async function handleToggleStar(contactId: string, isStarred: boolean) {
    try {
      await updateContact(contactId, { is_starred: isStarred });
      if (filter === 'starred' && !isStarred) {
        setContacts((prev) => prev.filter((c) => c.contact_id !== contactId));
        setTotal((prev) => Math.max(0, prev - 1));
      } else {
        setContacts((prev) =>
          prev.map((c) => (c.contact_id === contactId ? { ...c, is_starred: isStarred } : c))
        );
      }
    } catch {
      // ignore
    }
  }

  return (
    <div className="contacts-page">
      <div className="page-header">
        <div>
          <h1>{filter === 'starred' ? 'Starred Contacts' : 'My Cards'}</h1>
          <p className="subtle">
            {total > 0
              ? `${total} contact${total !== 1 ? "s" : ""} saved`
              : filter === 'starred'
              ? "Quickly access your favorite cards"
              : "Let's get you started"}
          </p>
        </div>
      </div>

      {(total > 0 || search) && (
        <div className="search-bar">
          <span className="search-icon"><i className="fa-solid fa-magnifying-glass"></i></span>
          <input
            type="text"
            placeholder="Search by name, company, or email…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="search-input"
          />
          {search && (
            <button className="search-clear" onClick={() => setSearch("")}>
              <i className="fa-solid fa-xmark"></i>
            </button>
          )}
        </div>
      )}

      {loading ? (
        <div className="page-loading">
          <div className="spinner" />
          <p>Loading contacts…</p>
        </div>
      ) : contacts.length === 0 ? (
        <div className="empty-state" style={{ padding: "52px 24px", textAlign: "center" }}>
          {search ? (
            <>
              <div
                className="empty-icon"
                style={{
                  width: "72px",
                  height: "72px",
                  borderRadius: "22px",
                  background: "var(--bg-secondary, #f1f5f9)",
                  color: "var(--text-secondary, #64748b)",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: "1.8rem",
                  marginBottom: "16px"
                }}
              >
                <i className="fa-solid fa-magnifying-glass" />
              </div>
              <h3 style={{ fontSize: "1.15rem", fontWeight: 700, color: "var(--text-primary, #111827)", marginBottom: "6px" }}>
                No contacts match your search
              </h3>
              <p style={{ fontSize: "0.88rem", color: "var(--text-secondary, #6b7280)" }}>
                Try searching by a different name, company, or email.
              </p>
            </>
          ) : filter === 'starred' ? (
            <>
              <div
                className="empty-icon"
                style={{
                  width: "84px",
                  height: "84px",
                  borderRadius: "26px",
                  background: "linear-gradient(135deg, rgba(245, 158, 11, 0.18), rgba(245, 158, 11, 0.1))",
                  border: "1.5px solid rgba(245, 158, 11, 0.35)",
                  color: "#b45309",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: "2.4rem",
                  marginBottom: "18px",
                  boxShadow: "0 10px 28px rgba(245, 158, 11, 0.16)"
                }}
              >
                <i className="fa-solid fa-star" />
              </div>
              <h3 style={{ fontSize: "1.2rem", fontWeight: 800, color: "var(--text-primary, #111827)", marginBottom: "8px" }}>
                No starred contacts yet
              </h3>
              <p style={{ fontSize: "0.9rem", color: "var(--text-secondary, #6b7280)", lineHeight: 1.5 }}>
                Star important contacts to quickly access them here.
              </p>
            </>
          ) : (
            <div style={{ maxWidth: "360px", margin: "0 auto" }}>
              <div
                className="empty-icon"
                style={{
                  width: "88px",
                  height: "88px",
                  borderRadius: "28px",
                  background: "linear-gradient(135deg, rgba(79, 75, 196, 0.16), rgba(162, 51, 58, 0.12))",
                  border: "1.5px solid rgba(79, 75, 196, 0.32)",
                  color: "var(--accent-text, #3b37a3)",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: "2.6rem",
                  marginBottom: "20px",
                  boxShadow: "0 12px 30px rgba(79, 75, 196, 0.18)"
                }}
              >
                <i className="fa-solid fa-address-card" />
              </div>
              <p style={{ fontSize: "0.95rem", color: "var(--text-secondary, #6b7280)", lineHeight: 1.55, marginBottom: "26px" }}>
                Scan cards instantly, extract contact details with AI, and keep your network organized.
              </p>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => window.dispatchEvent(new CustomEvent("bizscan:open-scan-menu"))}
                style={{
                  width: "100%",
                  padding: "15px 22px",
                  borderRadius: "16px",
                  fontSize: "1rem",
                  fontWeight: 700,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "10px",
                  background: "linear-gradient(135deg, var(--accent, #4f4bc4), var(--accent-dark, #3b37a3))",
                  color: "var(--text-on-accent, #ffffff)",
                  border: "none",
                  cursor: "pointer",
                  boxShadow: "0 6px 22px rgba(79, 75, 196, 0.38)",
                  transition: "transform 0.15s ease, box-shadow 0.15s ease",
                }}
                onMouseOver={(e) => {
                  e.currentTarget.style.transform = "translateY(-1px)";
                  e.currentTarget.style.boxShadow = "0 8px 26px rgba(79, 75, 196, 0.48)";
                }}
                onMouseOut={(e) => {
                  e.currentTarget.style.transform = "none";
                  e.currentTarget.style.boxShadow = "0 6px 22px rgba(79, 75, 196, 0.38)";
                }}
              >
                <i className="fa-solid fa-qrcode" style={{ fontSize: "1.1rem" }} />
                Scan your first card
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="contacts-grid">
            {contacts.map((c) => {
              const name = c.person?.display_name || "Unknown";
              const company = c.organization?.name || "";
              const jobTitle = c.organization?.job_title || "";
              const email = c.emails?.[0]?.value || "";
              const phone = c.phones?.[0]?.raw || "";
              const initials = name
                .split(" ")
                .map((w) => w[0])
                .join("")
                .toUpperCase()
                .slice(0, 2);

              return (
                <div
                  className="contact-card"
                  key={c.contact_id}
                  onClick={() => navigate(`/contacts/${c.contact_id}`)}
                  style={{ cursor: "pointer" }}
                >
                  {deleteConfirm === c.contact_id && (
                    <div
                      className="delete-overlay"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <p>Delete this contact?</p>
                      <div className="delete-actions">
                        <button className="btn btn-danger btn-sm" onClick={() => handleDelete(c.contact_id)}>
                          Delete
                        </button>
                        <button className="btn btn-ghost btn-sm" onClick={() => setDeleteConfirm(null)}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                  <div className="contact-card-top">
                    <ContactAvatar contact={c} initials={initials} />
                    <div style={{ display: 'flex', gap: '2px', alignItems: 'center' }}>
                      <button
                        className="btn btn-ghost btn-sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          e.preventDefault();
                          handleToggleStar(c.contact_id, !c.is_starred);
                        }}
                        aria-label="Toggle Star"
                        title={c.is_starred ? "Remove Star" : "Star Contact"}
                        style={{ color: c.is_starred ? '#f59e0b' : 'var(--text-tertiary)', padding: '6px 8px' }}
                      >
                        <i className={c.is_starred ? "fa-solid fa-star" : "fa-regular fa-star"}></i>
                      </button>
                      <button
                        className="btn btn-ghost btn-sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          e.preventDefault();
                          navigate(`/contacts/${c.contact_id}?mode=edit`);
                        }}
                        aria-label="Edit Contact"
                        title="Edit Contact"
                        style={{ color: 'var(--text-tertiary)', padding: '6px 8px' }}
                      >
                        <i className="fa-solid fa-pen"></i>
                      </button>
                      <button
                        className="btn btn-ghost btn-sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          e.preventDefault();
                          setDeleteConfirm(c.contact_id);
                        }}
                        aria-label="Delete contact"
                        title="Delete Contact"
                        style={{ color: 'var(--text-tertiary)', padding: '6px 8px' }}
                      >
                        <i className="fa-solid fa-trash"></i>
                      </button>
                    </div>
                  </div>
                  <h3 className="contact-card-name">{name}</h3>
                  {jobTitle && <p className="contact-card-title">{jobTitle}</p>}
                  {company && <p className="contact-card-company">{company}</p>}
                  <div className="contact-card-details" style={{ marginBottom: 0 }}>
                    {email && (
                      <span className="contact-detail">
                        <span className="detail-icon"><i className="fa-solid fa-envelope"></i></span> {email}
                      </span>
                    )}
                    {phone && (
                      <span className="contact-detail">
                        <span className="detail-icon"><i className="fa-solid fa-phone"></i></span> {phone}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Load More Button & Sentinel */}
          {contacts.length < total && (
            <div style={{ textAlign: "center", margin: "28px 0 16px" }}>
              <button
                type="button"
                className="btn btn-outline"
                onClick={loadMore}
                disabled={loadingMore}
                style={{
                  borderRadius: "14px",
                  padding: "10px 24px",
                  fontWeight: 700,
                  fontSize: "0.85rem",
                  background: "var(--card-bg, #ffffff)",
                  borderColor: "var(--border-color, #e5e7eb)",
                  color: "var(--text-primary, #111827)",
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "8px",
                  boxShadow: "0 2px 8px rgba(0,0,0,0.04)",
                  transition: "all 0.2s ease",
                }}
              >
                {loadingMore ? (
                  <>
                    <i className="fa-solid fa-spinner fa-spin" />
                    Loading more cards…
                  </>
                ) : (
                  <>
                    <i className="fa-solid fa-arrow-down" />
                    Load More Cards ({contacts.length} of {total})
                  </>
                )}
              </button>
            </div>
          )}

          {/* Invisible target for IntersectionObserver auto-scroll */}
          <div ref={observerTarget} style={{ height: "20px" }} />

          {contacts.length >= total && total > PAGE_SIZE && (
            <div style={{
              textAlign: "center",
              padding: "20px 0 10px",
              color: "var(--text-tertiary, #9ca3af)",
              fontSize: "0.8rem",
              fontWeight: 500,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "6px"
            }}>
              <i className="fa-solid fa-circle-check" style={{ color: "#10b981" }} />
              All {total} contacts loaded
            </div>
          )}
        </>
      )}
    </div>
  );
}
