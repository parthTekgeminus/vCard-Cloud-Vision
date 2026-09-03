import { useEffect, useState, useCallback, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { getDashboardStats, deleteCardJob } from "../api";
import type { DashboardStats, CardJob } from "../types";
import { useAuth } from "../context/AuthContext";
import { useOfflineSync } from "../hooks/useOfflineSync";

export default function Dashboard() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { isOnline, offlineCount, isSyncing } = useOfflineSync();
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const prevSyncingRef = useRef(isSyncing);

  const loadDashboard = useCallback(async () => {
    try {
      const statsData = await getDashboardStats().catch(() => ({
        total_contacts: 0,
        total_scans: 0,
        scans_today: 0,
        review_required_count: 0,
        pending_count: 0,
        pending_jobs: [],
      }));
      setStats(statsData as DashboardStats);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  // Refresh dashboard stats immediately when background sync finishes
  useEffect(() => {
    if (prevSyncingRef.current && !isSyncing) {
      loadDashboard();
    }
    prevSyncingRef.current = isSyncing;
  }, [isSyncing, loadDashboard]);

  // Periodic polling for real-time background status updates
  useEffect(() => {
    const interval = setInterval(() => {
      loadDashboard();
    }, 4000);
    return () => clearInterval(interval);
  }, [loadDashboard]);

  const handleDeleteDraft = async (jobId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setDeletingId(jobId);
    try {
      await deleteCardJob(jobId);
      setStats((prev) => {
        if (!prev) return prev;
        const updatedPending = (prev.pending_jobs || []).filter((j) => j.job_id !== jobId);
        const updatedReviewCount = Math.max(0, (prev.review_required_count ?? 1) - 1);
        return {
          ...prev,
          pending_jobs: updatedPending,
          pending_count: Math.max(0, (prev.pending_count || 1) - 1),
          review_required_count: updatedReviewCount,
        };
      });
    } catch (err) {
      console.error("Failed to delete draft:", err);
    } finally {
      setDeletingId(null);
    }
  };

  if (loading && !stats) {
    return (
      <div className="page-loading-premium">
        <div style={{ position: "relative", width: "44px", height: "44px" }}>
          {/* Stationary track — anchors the spinner frame firmly */}
          <svg
            viewBox="0 0 24 24"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            style={{ width: "44px", height: "44px", position: "absolute", inset: 0 }}
          >
            <circle
              cx="12"
              cy="12"
              r="9.5"
              stroke="var(--border-color, #e5e7eb)"
              strokeWidth="2.5"
            />
          </svg>
          {/* Smooth rotating indicator — only the loader arc moves */}
          <svg
            viewBox="0 0 24 24"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            style={{
              width: "44px",
              height: "44px",
              position: "absolute",
              inset: 0,
              animation: "spin 0.9s linear infinite",
              transformOrigin: "center center",
            }}
          >
            <circle
              cx="12"
              cy="12"
              r="9.5"
              stroke="var(--accent, #FACE1D)"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeDasharray="45 15"
            />
          </svg>
        </div>
        <p style={{ fontWeight: 600, color: "var(--text-secondary, #6b7280)", margin: 0 }}>
          Loading your dashboard…
        </p>
      </div>
    );
  }

  const s: DashboardStats = stats || {
    total_contacts: 0,
    total_scans: 0,
    scans_today: 0,
    review_required_count: 0,
    pending_count: 0,
    pending_jobs: [],
  };

  const pendingJobs: CardJob[] = s.pending_jobs || [];
  // Filter jobs by status
  const reviewRequiredJobs = pendingJobs.filter(
    (j) => j.status === "review_required"
  );
  const failedJobs = pendingJobs.filter((j) => j.status === "failed");
  const inFlightJobs = pendingJobs.filter((j) =>
    ["queued", "quality_check", "cropping", "ocr_processing", "extracting"].includes(j.status)
  );
  const totalReviewCount = s.review_required_count ?? reviewRequiredJobs.length;
  const totalFailedCount = s.failed_count ?? failedJobs.length;
  const totalInFlightCount = s.queued_count ?? inFlightJobs.length;

  // Display only the first 5 cards to keep UI/UX clean
  const displayedJobs = reviewRequiredJobs.slice(0, 5);

  return (
    <div style={{ maxWidth: "800px", margin: "0 auto", padding: "20px 16px 120px" }}>
      {/* Header */}
      <div style={{ marginBottom: "24px", display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
        <div>
          <h1 style={{ fontSize: "1.75rem", fontWeight: 800, color: "var(--text-primary, #111827)", letterSpacing: "-0.03em", marginBottom: "4px" }}>
            Dashboard
          </h1>
          <p className="subtle" style={{ margin: 0 }}>
            Welcome back, {user?.full_name || "User"}
          </p>
        </div>
      </div>

      {/* ── Key Metrics Grid (Stats on top) ── */}
      <section style={{ marginBottom: "28px" }}>
        <h2 style={{ fontSize: "1.05rem", fontWeight: 700, color: "var(--text-primary, #111827)", marginBottom: "12px" }}>
          Overview
        </h2>

        <div style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
          gap: "12px"
        }}>
          {/* Total Cards */}
          <Link to="/cards" style={{
            background: "#ffffff",
            borderRadius: "20px",
            padding: "18px",
            border: "1px solid var(--border-color, #e5e7eb)",
            boxShadow: "0 2px 10px rgba(0,0,0,0.03)",
            textDecoration: "none",
            color: "inherit",
            display: "flex",
            flexDirection: "column",
            gap: "8px",
            transition: "transform 0.2s"
          }}>
            <div style={{
              width: "38px",
              height: "38px",
              borderRadius: "12px",
              background: "rgba(124, 58, 237, 0.12)",
              color: "#7c3aed",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: "1.1rem"
            }}>
              <i className="fa-regular fa-id-badge" />
            </div>
            <span style={{ fontSize: "0.75rem", fontWeight: 600, color: "var(--text-secondary, #6b7280)", textTransform: "uppercase", letterSpacing: "0.04em" }}>
              My Cards
            </span>
            <span style={{ fontSize: "1.65rem", fontWeight: 800, color: "var(--text-primary, #111827)", lineHeight: 1 }}>
              {s.total_contacts}
            </span>
          </Link>

          {/* Review Required Count */}
          <div style={{
            background: totalReviewCount > 0 ? "linear-gradient(135deg, #f5f3ff, #ffffff)" : "#ffffff",
            borderRadius: "20px",
            padding: "18px",
            border: totalReviewCount > 0 ? "1.5px solid #ddd6fe" : "1px solid var(--border-color, #e5e7eb)",
            boxShadow: totalReviewCount > 0 ? "0 4px 16px rgba(124, 58, 237, 0.08)" : "0 2px 10px rgba(0,0,0,0.03)",
            display: "flex",
            flexDirection: "column",
            gap: "8px"
          }}>
            <div style={{
              width: "38px",
              height: "38px",
              borderRadius: "12px",
              background: totalReviewCount > 0 ? "rgba(124, 58, 237, 0.18)" : "rgba(124, 58, 237, 0.12)",
              color: "#7c3aed",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: "1.1rem"
            }}>
              <i className="fa-solid fa-clock-rotate-left" />
            </div>
            <span style={{ fontSize: "0.75rem", fontWeight: 600, color: "var(--text-secondary, #6b7280)", textTransform: "uppercase", letterSpacing: "0.04em" }}>
              Review Required
            </span>
            <span style={{ fontSize: "1.65rem", fontWeight: 800, color: totalReviewCount > 0 ? "#6d28d9" : "var(--text-primary, #111827)", lineHeight: 1 }}>
              {totalReviewCount}
            </span>
          </div>

          {/* Failed Scans Count */}
          <div style={{
            background: totalFailedCount > 0 ? "linear-gradient(135deg, #fef2f2, #ffffff)" : "#ffffff",
            borderRadius: "20px",
            padding: "18px",
            border: totalFailedCount > 0 ? "1.5px solid #fecaca" : "1px solid var(--border-color, #e5e7eb)",
            boxShadow: totalFailedCount > 0 ? "0 4px 16px rgba(239, 68, 68, 0.08)" : "0 2px 10px rgba(0,0,0,0.03)",
            display: "flex",
            flexDirection: "column",
            gap: "8px"
          }}>
            <div style={{
              width: "38px",
              height: "38px",
              borderRadius: "12px",
              background: totalFailedCount > 0 ? "rgba(239, 68, 68, 0.15)" : "rgba(124, 58, 237, 0.12)",
              color: totalFailedCount > 0 ? "#dc2626" : "#7c3aed",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: "1.1rem"
            }}>
              <i className={totalFailedCount > 0 ? "fa-solid fa-triangle-exclamation" : "fa-solid fa-circle-check"} />
            </div>
            <span style={{ fontSize: "0.75rem", fontWeight: 600, color: "var(--text-secondary, #6b7280)", textTransform: "uppercase", letterSpacing: "0.04em" }}>
              Failed Scans
            </span>
            <span style={{ fontSize: "1.65rem", fontWeight: 800, color: totalFailedCount > 0 ? "#b91c1c" : "var(--text-primary, #111827)", lineHeight: 1 }}>
              {totalFailedCount}
            </span>
          </div>

          {/* Scanned Today */}
          <div style={{
            background: "#ffffff",
            borderRadius: "20px",
            padding: "18px",
            border: "1px solid var(--border-color, #e5e7eb)",
            boxShadow: "0 2px 10px rgba(0,0,0,0.03)",
            display: "flex",
            flexDirection: "column",
            gap: "8px"
          }}>
            <div style={{
              width: "38px",
              height: "38px",
              borderRadius: "12px",
              background: "rgba(124, 58, 237, 0.12)",
              color: "#7c3aed",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: "1.1rem"
            }}>
              <i className="fa-solid fa-calendar-day" />
            </div>
            <span style={{ fontSize: "0.75rem", fontWeight: 600, color: "var(--text-secondary, #6b7280)", textTransform: "uppercase", letterSpacing: "0.04em" }}>
              Scanned Today
            </span>
            <span style={{ fontSize: "1.65rem", fontWeight: 800, color: "var(--text-primary, #111827)", lineHeight: 1 }}>
              {s.scans_today}
            </span>
          </div>
        </div>
      </section>

      {/* ── Offline Outbox Status Banner ── */}
      {offlineCount > 0 && (
        <motion.section
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          style={{
            background: "linear-gradient(135deg, #0f172a, #1e293b)",
            color: "#ffffff",
            borderRadius: "20px",
            padding: "18px 20px",
            marginBottom: "20px",
            boxShadow: "0 8px 24px rgba(15, 23, 42, 0.25)",
            border: "1px solid rgba(255, 255, 255, 0.12)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
              <div style={{
                width: "40px",
                height: "40px",
                borderRadius: "12px",
                background: isOnline ? "rgba(250, 204, 21, 0.2)" : "rgba(239, 68, 68, 0.2)",
                color: isOnline ? "#facc15" : "#f87171",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: "1.1rem",
                flexShrink: 0,
              }}>
                <i className={isOnline ? "fa-solid fa-cloud-arrow-up" : "fa-solid fa-cloud-slash"} />
              </div>
              <div>
                <div style={{ fontWeight: 700, fontSize: "0.95rem", display: "flex", alignItems: "center", gap: "8px" }}>
                  <span>Offline Outbox ({offlineCount})</span>
                  <span style={{
                    fontSize: "0.75rem",
                    padding: "2px 8px",
                    borderRadius: "10px",
                    background: isOnline ? "rgba(34, 197, 94, 0.2)" : "rgba(239, 68, 68, 0.2)",
                    color: isOnline ? "#4ade80" : "#fca5a5",
                    fontWeight: 600,
                  }}>
                    {isOnline ? "Online — Ready to Sync" : "Offline Mode"}
                  </span>
                </div>
                <div style={{ fontSize: "0.82rem", color: "rgba(255, 255, 255, 0.75)", marginTop: "2px" }}>
                  {isOnline
                    ? `${offlineCount} ${offlineCount === 1 ? "card" : "cards"} waiting to upload to cloud.`
                    : "Cards are safely stored on this device. They will auto-upload when back online."}
                </div>
              </div>
            </div>

            {isOnline && (
              <div
                style={{
                  background: "rgba(250, 204, 21, 0.15)",
                  color: "#facc15",
                  border: "1px solid rgba(250, 204, 21, 0.3)",
                  borderRadius: "14px",
                  padding: "8px 16px",
                  fontSize: "0.85rem",
                  fontWeight: 700,
                  display: "flex",
                  alignItems: "center",
                  gap: "10px",
                }}
              >
                <div style={{ position: "relative", width: "16px", height: "16px", flexShrink: 0 }}>
                  {/* Stationary track */}
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                    style={{ width: "16px", height: "16px", position: "absolute", inset: 0 }}
                  >
                    <circle
                      cx="12"
                      cy="12"
                      r="9.5"
                      stroke="rgba(250, 204, 21, 0.25)"
                      strokeWidth="2.5"
                    />
                  </svg>
                  {/* Smooth rotating indicator */}
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                    style={{
                      width: "16px",
                      height: "16px",
                      position: "absolute",
                      inset: 0,
                      animation: "spin 0.9s linear infinite",
                      transformOrigin: "center center",
                    }}
                  >
                    <circle
                      cx="12"
                      cy="12"
                      r="9.5"
                      stroke="#facc15"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeDasharray="45 15"
                    />
                  </svg>
                </div>
                <span>Syncing…</span>
              </div>
            )}
          </div>
        </motion.section>
      )}

      {/* ── Sequential Batch Processing Status Banner ── */}
      {s.queued_count && s.queued_count > 0 ? (
        <motion.section
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          style={{
            background: "linear-gradient(135deg, #1e1b4b, #312e81)",
            color: "#ffffff",
            borderRadius: "20px",
            padding: "20px",
            marginBottom: "28px",
            boxShadow: "0 8px 24px rgba(49, 46, 129, 0.25)",
            border: "1px solid rgba(255, 255, 255, 0.1)"
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "10px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <div style={{ position: "relative", width: "18px", height: "18px", flexShrink: 0 }}>
                {/* Stationary track */}
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  style={{ width: "18px", height: "18px", position: "absolute", inset: 0 }}
                >
                  <circle
                    cx="12"
                    cy="12"
                    r="9.5"
                    stroke="rgba(255, 255, 255, 0.25)"
                    strokeWidth="2.5"
                  />
                </svg>
                {/* Smooth rotating indicator */}
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  style={{
                    width: "18px",
                    height: "18px",
                    position: "absolute",
                    inset: 0,
                    animation: "spin 0.9s linear infinite",
                    transformOrigin: "center center",
                  }}
                >
                  <circle
                    cx="12"
                    cy="12"
                    r="9.5"
                    stroke="#facc15"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeDasharray="45 15"
                  />
                </svg>
              </div>
              <span style={{ fontWeight: 700, fontSize: "0.95rem" }}>
                Sequential Batch Processing Active
              </span>
            </div>
            <span style={{ fontSize: "0.8rem", background: "rgba(250, 204, 21, 0.2)", color: "#facc15", padding: "4px 10px", borderRadius: "12px", fontWeight: 700 }}>
              {s.queued_count} {s.queued_count === 1 ? "card in queue" : "cards in queue"}
            </span>
          </div>
          <p style={{ fontSize: "0.825rem", color: "rgba(255, 255, 255, 0.85)", margin: 0, lineHeight: 1.4 }}>
            Processing cards in the background. Ready contacts will appear below automatically.
          </p>
        </motion.section>
      ) : null}

      {/* ── Review Required Cards Section (Below Stats) ── */}
      <section style={{ marginBottom: "28px" }}>
        <div style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: "12px"
        }}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <span style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              padding: "4px 10px",
              background: totalReviewCount > 0 ? "#fef3c7" : "var(--bg-secondary, #f3f4f6)",
              color: totalReviewCount > 0 ? "#92400e" : "var(--text-secondary, #6b7280)",
              borderRadius: "9999px",
              fontSize: "0.75rem",
              fontWeight: 700,
              textTransform: "uppercase",
              letterSpacing: "0.05em"
            }}>
              <i className={totalReviewCount > 0 ? "fa-solid fa-bell" : "fa-solid fa-check-circle"} style={{ fontSize: "0.7rem" }} />
              Review Required
            </span>
            <span style={{ fontSize: "0.9rem", fontWeight: 800, color: "var(--text-primary, #111827)" }}>
              ({totalReviewCount})
            </span>
          </div>

          {totalReviewCount > 5 && (
            <span style={{ fontSize: "0.75rem", color: "var(--text-secondary, #6b7280)", fontWeight: 500 }}>
              Showing first 5 cards
            </span>
          )}
        </div>

        {/* Cards List or Empty Message */}
        {displayedJobs.length > 0 ? (
          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            {displayedJobs.map((job) => {
              const draft = job.draft_contact;
              const name = draft?.person?.display_name || "Business Card";
              const company = draft?.organization?.name || "Ready for review";
              const frontUrl = draft?.source?.front_image_url;
              const isReady = job.status === "review_required";

              return (
                <div
                  key={job.job_id}
                  onClick={() => isReady && navigate(`/review/${job.job_id}`)}
                  style={{
                    background: "#ffffff",
                    borderRadius: "18px",
                    padding: "14px 16px",
                    border: isReady ? "1.5px solid #f59e0b" : "1px solid var(--border-color, #e5e7eb)",
                    boxShadow: isReady ? "0 4px 20px rgba(245, 158, 11, 0.12)" : "0 2px 8px rgba(0,0,0,0.04)",
                    display: "flex",
                    alignItems: "center",
                    gap: "14px",
                    cursor: isReady ? "pointer" : "default",
                    transition: "transform 0.2s, box-shadow 0.2s",
                    position: "relative"
                  }}
                >
                  {/* Card Thumbnail */}
                  <div style={{
                    width: "60px",
                    height: "40px",
                    borderRadius: "8px",
                    overflow: "hidden",
                    background: "var(--bg-secondary, #f3f4f6)",
                    flexShrink: 0,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    border: "1px solid #e5e7eb"
                  }}>
                    {frontUrl ? (
                      <img src={frontUrl} alt="Card Scan" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                    ) : (
                      <i className="fa-solid fa-id-card" style={{ color: "var(--text-tertiary, #9ca3af)", fontSize: "1.2rem" }} />
                    )}
                  </div>

                  {/* Card Info */}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "2px" }}>
                      <h4 style={{
                        fontSize: "0.95rem",
                        fontWeight: 700,
                        color: "var(--text-primary, #111827)",
                        margin: 0,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap"
                      }}>
                        {name}
                      </h4>
                      <span style={{
                        fontSize: "0.65rem",
                        fontWeight: 700,
                        background: "#fef3c7",
                        color: "#92400e",
                        padding: "2px 8px",
                        borderRadius: "9999px",
                        flexShrink: 0
                      }}>
                        Action Needed
                      </span>
                    </div>
                    <p style={{
                      fontSize: "0.8rem",
                      color: "var(--text-secondary, #6b7280)",
                      margin: 0,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap"
                    }}>
                      {company}
                    </p>
                  </div>

                  {/* Action Buttons */}
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        navigate(`/review/${job.job_id}`);
                      }}
                      className="btn btn-primary btn-sm"
                      style={{
                        borderRadius: "10px",
                        padding: "8px 14px",
                        fontSize: "0.8rem",
                        fontWeight: 700,
                        background: "linear-gradient(135deg, var(--accent, #facc15), #eab308)",
                        color: "#78350f"
                      }}
                    >
                      Review
                    </button>

                    <button
                      onClick={(e) => handleDeleteDraft(job.job_id, e)}
                      disabled={deletingId === job.job_id}
                      style={{
                        background: "none",
                        border: "none",
                        color: "var(--text-tertiary, #9ca3af)",
                        cursor: "pointer",
                        padding: "6px",
                        borderRadius: "8px"
                      }}
                      title="Discard scan"
                    >
                      <i className="fa-solid fa-trash-can" style={{ fontSize: "0.9rem" }} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          /* Empty state message when no review cards are there */
          <div style={{
            background: "#ffffff",
            borderRadius: "20px",
            padding: "36px 20px",
            textAlign: "center",
            border: "1px dashed var(--border-color, #e5e7eb)",
            boxShadow: "0 2px 8px rgba(0,0,0,0.02)"
          }}>
            <div style={{
              width: "48px",
              height: "48px",
              borderRadius: "50%",
              background: "rgba(16, 185, 129, 0.1)",
              color: "#059669",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              margin: "0 auto 12px",
              fontSize: "1.25rem"
            }}>
              <i className="fa-solid fa-circle-check" />
            </div>
            <h3 style={{ fontSize: "1.05rem", fontWeight: 700, color: "var(--text-primary, #111827)", marginBottom: "4px" }}>
              All Caught Up
            </h3>
            <p style={{ fontSize: "0.9rem", color: "var(--text-secondary, #6b7280)", margin: 0 }}>
              no cards need to be reviewed
            </p>
          </div>
        )}
      </section>

      {/* ── Failed Scans / Validation Issues Section ── */}
      {failedJobs.length > 0 && (
        <section style={{ marginBottom: "28px" }}>
          <div style={{
            display: "flex",
            alignItems: "center",
            gap: "8px",
            marginBottom: "12px"
          }}>
            <span style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              padding: "4px 10px",
              background: "rgba(239, 68, 68, 0.1)",
              color: "#b91c1c",
              borderRadius: "9999px",
              fontSize: "0.75rem",
              fontWeight: 700,
              textTransform: "uppercase",
              letterSpacing: "0.05em"
            }}>
              <i className="fa-solid fa-triangle-exclamation" style={{ fontSize: "0.7rem" }} />
              Failed Scans ({failedJobs.length})
            </span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            {failedJobs.map((job) => {
              const warning = job.warnings?.[0]?.message || "Validation check failed for this image.";
              const isMultiple = job.error === "multiple_cards" || job.warnings?.[0]?.code === "MULTIPLE_CARDS_DETECTED";

              return (
                <div
                  key={job.job_id}
                  style={{
                    background: "#ffffff",
                    borderRadius: "18px",
                    padding: "14px 16px",
                    border: "1.5px solid rgba(239, 68, 68, 0.25)",
                    boxShadow: "0 2px 10px rgba(239, 68, 68, 0.04)",
                    display: "flex",
                    alignItems: "center",
                    gap: "14px",
                  }}
                >
                  <div style={{
                    width: "44px",
                    height: "44px",
                    borderRadius: "12px",
                    background: isMultiple ? "rgba(245, 158, 11, 0.15)" : "rgba(239, 68, 68, 0.12)",
                    color: isMultiple ? "#b45309" : "#dc2626",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: "1.1rem",
                    flexShrink: 0
                  }}>
                    <i className={isMultiple ? "fa-solid fa-clone" : "fa-solid fa-triangle-exclamation"} />
                  </div>

                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: "0.875rem", color: "var(--text-primary, #111827)", marginBottom: "2px" }}>
                      {isMultiple ? "Multiple Cards in Frame" : "Scan Rejected"}
                    </div>
                    <div style={{ fontSize: "0.775rem", color: "var(--text-secondary, #6b7280)", lineHeight: 1.35 }}>
                      {warning}
                    </div>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <button
                      onClick={() => navigate("/scan", { state: { autoStart: true, mode: "camera" } })}
                      className="btn btn-primary btn-sm"
                      style={{
                        borderRadius: "10px",
                        padding: "6px 12px",
                        fontSize: "0.75rem",
                        fontWeight: 700,
                        background: "linear-gradient(135deg, var(--accent, #facc15), #eab308)",
                        color: "#78350f",
                        border: "none",
                        cursor: "pointer"
                      }}
                    >
                      Retake
                    </button>
                    <button
                      onClick={(e) => handleDeleteDraft(job.job_id, e)}
                      style={{
                        background: "none",
                        border: "none",
                        color: "var(--text-tertiary, #9ca3af)",
                        cursor: "pointer",
                        padding: "6px",
                        borderRadius: "8px"
                      }}
                      title="Dismiss"
                    >
                      <i className="fa-solid fa-xmark" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}