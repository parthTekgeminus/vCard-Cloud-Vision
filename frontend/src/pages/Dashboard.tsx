import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getDashboardStats, getActiveJobs } from "../api";
import type { DashboardStats, Contact, CardJob } from "../types";

export default function Dashboard() {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [activeJobs, setActiveJobs] = useState<CardJob[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      getDashboardStats().catch(() => ({ total_contacts: 0, total_scans: 0, scans_today: 0, recent_contacts: [] })),
      getActiveJobs().catch(() => [])
    ]).then(([statsData, jobsData]) => {
      setStats(statsData);
      setActiveJobs(jobsData);
    }).finally(() => setLoading(false));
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

      {/* Processing Jobs Section */}
      {activeJobs.length > 0 && (
        <section>
          <div className="section-header-ios">
            <h2>Processing ({activeJobs.length})</h2>
          </div>
          <div className="hscroll-container">
            {activeJobs.map((j) => (
              <div key={j.job_id} className="recent-card" style={{ opacity: 0.7 }}>
                <div className="recent-card-thumb" style={{ background: '#333', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <i className="fa-solid fa-spinner fa-spin" style={{ color: '#FACE1D' }}></i>
                </div>
                <div className="recent-card-info">
                  <div className="recent-card-name">Processing...</div>
                  <div className="recent-card-meta">{j.status.replace("_", " ")}</div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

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
              <RecentContactCard
                key={c.contact_id}
                contact={c as Contact}
                onToggleStar={async (contactId, isStarred) => {
                  try {
                    await import('../api').then(api => api.updateContact(contactId, { is_starred: isStarred }));
                    setStats(prev => {
                      if (!prev) return prev;
                      return {
                        ...prev,
                        recent_contacts: prev.recent_contacts.map(rc =>
                          rc.contact_id === contactId ? { ...rc, is_starred: isStarred } : rc
                        ).sort((a, b) => (b.is_starred ? 1 : 0) - (a.is_starred ? 1 : 0))
                      };
                    });
                  } catch (err) {
                    console.error("Failed to toggle star", err);
                  }
                }}
              />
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
function RecentContactCard({ contact, onToggleStar }: { contact: Contact, onToggleStar: (id: string, starred: boolean) => void }) {
  const [logoError, setLogoError] = useState(false);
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
      <div className="recent-card-thumb" style={(!contact.logo_url || logoError) ? { background: gradients[gradientIndex] } : { background: '#fff' }}>
        {(contact.logo_url && !logoError) ? (
          <img src={contact.logo_url} alt="Logo" style={{ width: '100%', height: '100%', objectFit: 'contain', borderRadius: 'inherit' }} onError={() => setLogoError(true)} />
        ) : (
          <div className="recent-card-avatar">{initials}</div>
        )}
        <button
          className="recent-card-star"
          onClick={(e) => {
            e.preventDefault();
            onToggleStar(contact.contact_id, !contact.is_starred);
          }}
          style={{ background: 'transparent', border: 'none', cursor: 'pointer', zIndex: 10, padding: 0 }}
        >
          <i className={contact.is_starred ? "fa-solid fa-star text-yellow-400" : "fa-regular fa-star"}></i>
        </button>
      </div>
      <div className="recent-card-info">
        <div className="recent-card-name">{name}</div>
        <div className="recent-card-meta">{company}</div>
      </div>
    </Link>
  );
}
