import { useEffect, useState, useCallback } from "react";
import { Link } from "react-router-dom";
import { getContacts, deleteContact, updateContact } from "../api";
import type { Contact } from "../types";

function ContactAvatar({ contact, initials }: { contact: Contact, initials: string }) {
  const [logoError, setLogoError] = useState(false);
  if (contact.logo_url && !logoError) {
    return <img src={contact.logo_url} alt="Logo" className="avatar avatar-lg" style={{ objectFit: 'contain', background: '#fff' }} onError={() => setLogoError(true)} />;
  }
  return <div className="avatar avatar-lg">{initials}</div>;
}

export default function Contacts() {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);

  const fetchContacts = useCallback(async (query?: string) => {
    setLoading(true);
    try {
      const data = await getContacts(query || undefined);
      setContacts(data.contacts);
      setTotal(data.total);
    } catch {
      setContacts([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchContacts();
  }, [fetchContacts]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchContacts(search);
    }, 300);
    return () => clearTimeout(timer);
  }, [search, fetchContacts]);

  async function handleDelete(contactId: string) {
    try {
      await deleteContact(contactId);
      setContacts((prev) => prev.filter((c) => c.contact_id !== contactId));
      setTotal((prev) => prev - 1);
    } catch {
      // ignore
    }
  }

  async function handleToggleStar(contactId: string, isStarred: boolean) {
    try {
      await updateContact(contactId, { is_starred: isStarred });
      setContacts((prev) => {
        return prev
          .map((c) => (c.contact_id === contactId ? { ...c, is_starred: isStarred } : c))
          .sort((a, b) => (b.is_starred ? 1 : 0) - (a.is_starred ? 1 : 0));
      });
    } catch {
      // ignore
    }
  }

  return (
    <div className="contacts-page">
      <div className="page-header">
        <div>
          <h1>My Cards</h1>
          <p className="subtle">{total} contact{total !== 1 ? "s" : ""} saved</p>
        </div>
        <Link to="/scan" className="btn btn-primary btn-sm">
          <i className="fa-solid fa-plus"></i> Scan
        </Link>
      </div>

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

      {loading ? (
        <div className="page-loading">
          <div className="spinner" />
          <p>Loading contacts…</p>
        </div>
      ) : contacts.length === 0 ? (
        <div className="empty-state">
          <div className="empty-icon"><i className="fa-solid fa-address-card"></i></div>
          <h3>{search ? "No contacts match your search" : "No contacts yet"}</h3>
          <p>{search ? "Try a different search term." : "Scan your first visiting card to get started."}</p>
          {!search && (
            <Link to="/scan" className="btn btn-primary">
              <i className="fa-solid fa-camera"></i> Scan a Card
            </Link>
          )}
        </div>
      ) : (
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
              <div className="contact-card" key={c.contact_id}>
                {deleteConfirm === c.contact_id && (
                  <div className="delete-overlay">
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
                  <div style={{ display: 'flex', gap: '4px' }}>
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={(e) => {
                        e.preventDefault();
                        handleToggleStar(c.contact_id, !c.is_starred);
                      }}
                      aria-label="Toggle Star"
                      style={{ color: c.is_starred ? '#facc15' : 'var(--text-tertiary)' }}
                    >
                      <i className={c.is_starred ? "fa-solid fa-star" : "fa-regular fa-star"}></i>
                    </button>
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={(e) => {
                        e.preventDefault();
                        setDeleteConfirm(c.contact_id);
                      }}
                      aria-label="Delete contact"
                      style={{ color: 'var(--text-tertiary)' }}
                    >
                      <i className="fa-solid fa-trash"></i>
                    </button>
                  </div>
                </div>
                <h3 className="contact-card-name">{name}</h3>
                {jobTitle && <p className="contact-card-title">{jobTitle}</p>}
                {company && <p className="contact-card-company">{company}</p>}
                <div className="contact-card-details">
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
                <Link to={`/contacts/${c.contact_id}`} className="btn btn-secondary btn-sm contact-card-edit">
                  Edit Contact
                </Link>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
