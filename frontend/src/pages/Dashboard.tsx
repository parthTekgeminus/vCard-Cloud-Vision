import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getDashboardStats } from "../api";
import type { DashboardStats, Contact } from "../types";

export default function Dashboard() {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getDashboardStats()
      .then(setStats)
      .catch(() => setStats({ total_contacts: 0, total_scans: 0, scans_today: 0, recent_contacts: [] }))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="page-loading-premium">
        <div className="spinner-premium" />
        <p>Loading your workspace…</p>
      </div>
    );
  }

  const s = stats!;

  return (
    <div className="dashboard-premium">
      {/* Search Bar */}
      <div className="search-bar-ios">
        <span className="search-icon-ios">
          <i className="fa-solid fa-magnifying-glass"></i>
        </span>
        <input
          type="text"
          placeholder="Search by name"
          readOnly
          onClick={() => window.location.href = '/contacts'}
          style={{ cursor: 'pointer' }}
        />
      </div>

      {/* Recent Contacts Section */}
      <section>
        <div className="section-header-ios">
          <h2>Recent</h2>
          {s.total_contacts > 0 && (
            <Link to="/contacts" className="section-see-all">
              See All <i className="fa-solid fa-chevron-right"></i>
            </Link>
          )}
        </div>

        {s.recent_contacts.length > 0 ? (
          <div className="hscroll-container">
            {s.recent_contacts.map((c) => (
              <RecentContactCard key={c.contact_id} contact={c as Contact} />
            ))}
          </div>
        ) : (
          <div style={{ padding: '0 20px', marginBottom: '20px' }}>
            <div className="empty-state" style={{ margin: 0 }}>
              <div className="empty-icon"><i className="fa-solid fa-id-card"></i></div>
              <h3>No contacts yet</h3>
              <p>Scan your first visiting card to get started.</p>
              <Link to="/scan" className="btn btn-primary">
                <i className="fa-solid fa-camera"></i> Scan Now
              </Link>
            </div>
          </div>
        )}
      </section>


      {/* Stats Section */}
      <section>
        <div className="section-header-ios">
          <h2>Overview</h2>
        </div>

        <div className="stats-row">
          <div className="stat-pill">
            <span className="stat-pill-value">{s.total_contacts}</span>
            <span className="stat-pill-label">Total Contacts</span>
          </div>
          <div className="stat-pill">
            <span className="stat-pill-value">{s.scans_today}</span>
            <span className="stat-pill-label">Scanned Today</span>
          </div>
          <div className="stat-pill">
            <span className="stat-pill-value">{s.total_scans}</span>
            <span className="stat-pill-label">Total Scans</span>
          </div>
        </div>
      </section>
    </div>
  );
}

/* Individual Recent Contact Card */
function RecentContactCard({ contact }: { contact: Contact }) {
  const name = contact.person?.display_name || "Unknown";
  const company = contact.organization?.name || "—";
  const initials = name
    .split(" ")
    .map((w) => w[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

  // Varied gradient backgrounds for cards
  const gradients = [
    'linear-gradient(145deg, #e8eaf6, #f3e5f5)',
    'linear-gradient(145deg, #e0f2f1, #e8f5e9)',
    'linear-gradient(145deg, #fff3e0, #fce4ec)',
    'linear-gradient(145deg, #e3f2fd, #e8eaf6)',
    'linear-gradient(145deg, #f3e5f5, #fce4ec)',
    'linear-gradient(145deg, #e0f7fa, #e0f2f1)',
  ];
  const gradientIndex = name.charCodeAt(0) % gradients.length;

  return (
    <Link to={`/contacts/${contact.contact_id}`} className="recent-card">
      <div className="recent-card-thumb" style={!contact.logo_base64 ? { background: gradients[gradientIndex] } : { background: '#fff' }}>
        {contact.logo_base64 ? (
          <img src={`data:image/png;base64,${contact.logo_base64}`} alt="Logo" style={{ width: '100%', height: '100%', objectFit: 'contain', borderRadius: 'inherit' }} />
        ) : (
          <div className="recent-card-avatar">{initials}</div>
        )}
        <button className="recent-card-menu" onClick={(e) => e.preventDefault()}>
          <i className="fa-solid fa-ellipsis"></i>
        </button>
        <span className="recent-card-star">
          <i className="fa-regular fa-star"></i>
        </span>
      </div>
      <div className="recent-card-info">
        <div className="recent-card-name">{name}</div>
        <div className="recent-card-meta">{company}</div>
      </div>
    </Link>
  );
}
