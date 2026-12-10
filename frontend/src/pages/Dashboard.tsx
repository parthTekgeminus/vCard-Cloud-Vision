import { useEffect, useState, useCallback, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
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
  const [previewModalData, setPreviewModalData] = useState<{
    frontUrl: string;
    backUrl?: string | null;
    title: string;
    reason?: string;
    isMultiple?: boolean;
    jobId?: string;
    status?: "review_required" | "failed";
  } | null>(null);
  const [previewSide, setPreviewSide] = useState<"front" | "back">("front");
  const [showAllReviews, setShowAllReviews] = useState(false);
  const [showAllFailed, setShowAllFailed] = useState(false);
  const prevSyncingRef = useRef(isSyncing);

  const loadDashboard = useCallback(async () => {
    try {
      const statsData = await getDashboardStats().catch(() => ({
        review_required_count: 0,
        failed_count: 0,
        queued_count: 0,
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

  const handleDeleteDraft = async (jobId: string, e?: React.MouseEvent, statusHint?: "review_required" | "failed" | string) => {
    e?.stopPropagation();
    setDeletingId(jobId);
    try {
      await deleteCardJob(jobId);
      setStats((prev) => {
        if (!prev) return prev;

        // 1. Find the target job to check its status (or fallback to status Hint)
        const jobToDelete = (prev.pending_jobs || []).find((j) => j.job_id === jobId);
        const jobStatus = statusHint || jobToDelete?.status;

        const isFailed = jobStatus === "failed";
        const isReview = jobStatus === "review_required" || (!jobStatus && !isFailed);

        const updatedPending = (prev.pending_jobs || []).filter((j) => j.job_id !== jobId);
        
        return {
          ...prev,
          pending_jobs: updatedPending,
          pending_count: Math.max(0, (prev.pending_count || 1) - 1),

          // Only decrement review count if the card was actually review_required
          review_required_count: isReview ? Math.max(0, (prev.review_required_count ?? 1) - 1) : prev.review_required_count,

          // Decrement failed count if the card was failed
          failed_count: isFailed ? Math.max(0, (prev.failed_count ?? 1) - 1) : prev.failed_count,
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
              stroke="var(--accent, #4f4bc4)"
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
    review_required_count: 0,
    failed_count: 0,
    queued_count: 0,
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

  // Allow viewing all cards or first 5 cards
  const displayedJobs = showAllReviews ? reviewRequiredJobs : reviewRequiredJobs.slice(0, 5);
  const displayedFailedJobs = showAllFailed ? failedJobs : failedJobs.slice(0, 5);

  return (
    <div style={{ maxWidth: "800px", margin: "0 auto", padding: "20px 16px 32px" }}>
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

      {/* ── Offline Outbox Status Banner ── */}
      {offlineCount > 0 && (
        <motion.section
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          style={{
            background: "linear-gradient(135deg, #0f172a, #1e293b)",
            color: "#ffffff",
            borderRadius: "16px",
            padding: "12px 16px",
            marginBottom: "20px",
            boxShadow: "0 8px 24px rgba(15, 23, 42, 0.25)",
            border: "1px solid rgba(255, 255, 255, 0.12)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            {/* Icon */}
            <div style={{
              width: "32px",
              height: "32px",
              borderRadius: "10px",
              background: isOnline ? "rgba(129, 140, 248, 0.22)" : "rgba(239, 68, 68, 0.2)",
              color: isOnline ? "var(--accent-bright, #818cf8)" : "#f87171",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: "0.9rem",
              flexShrink: 0,
            }}>
              <i className={isOnline ? "fa-solid fa-cloud-arrow-up" : "fa-solid fa-cloud-arrow-down"} />
            </div>

            {/* Title */}
            <span style={{ fontWeight: 700, fontSize: "0.88rem", whiteSpace: "nowrap" }}>Outbox</span>

            {/* Count badge */}
            <span style={{
              fontSize: "0.72rem",
              padding: "2px 8px",
              borderRadius: "10px",
              background: "rgba(129, 140, 248, 0.22)",
              color: "#c7d2fe",
              fontWeight: 700,
              lineHeight: 1.4,
            }}>
              {offlineCount} {offlineCount === 1 ? "card" : "cards"}
            </span>

            {/* Status pill */}
            <span style={{
              fontSize: "0.72rem",
              padding: "2px 8px",
              borderRadius: "10px",
              background: isOnline ? "rgba(34, 197, 94, 0.2)" : "rgba(239, 68, 68, 0.2)",
              color: isOnline ? "#4ade80" : "#fca5a5",
              fontWeight: 600,
              lineHeight: 1.4,
            }}>
              {isOnline ? "Online" : "Offline"}
            </span>

            {/* Brief description pushed to right */}
            <span style={{ fontSize: "0.78rem", color: "rgba(255, 255, 255, 0.55)", marginLeft: "auto" }}>
              {isOnline ? "Auto-syncing…" : "Stored on device"}
            </span>
          </div>
        </motion.section>
      )}

      {/* ── Sequential Batch Processing Status Banner ── */}
      {(s.queued_count ?? 0) > 0 ? (
        <motion.section
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          style={{
            background: "linear-gradient(135deg, #1e1b4b, #312e81)",
            color: "#ffffff",
            borderRadius: "16px",
            padding: "12px 16px",
            marginBottom: "20px",
            boxShadow: "0 8px 24px rgba(49, 46, 129, 0.25)",
            border: "1px solid rgba(255, 255, 255, 0.12)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            {/* Animated Processing Icon */}
            <div style={{
              width: "32px",
              height: "32px",
              borderRadius: "10px",
              background: "rgba(129, 140, 248, 0.2)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}>
              <div style={{ position: "relative", width: "18px", height: "18px" }}>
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
                    stroke="rgba(255, 255, 255, 0.2)"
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
                    stroke="#818cf8"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeDasharray="45 15"
                  />
                </svg>
              </div>
            </div>

            {/* Title */}
            <span style={{ fontWeight: 700, fontSize: "0.88rem", whiteSpace: "nowrap" }}>
              Batch Processing
            </span>

            {/* Count badge */}
            <span style={{
              fontSize: "0.72rem",
              padding: "2px 8px",
              borderRadius: "10px",
              background: "rgba(129, 140, 248, 0.22)",
              color: "#c7d2fe",
              fontWeight: 700,
              lineHeight: 1.4,
              whiteSpace: "nowrap",
            }}>
              {s.queued_count} {s.queued_count === 1 ? "card in queue" : "cards in queue"}
            </span>
          </div>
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

          {reviewRequiredJobs.length > 5 && (
            <button
              type="button"
              onClick={() => setShowAllReviews((prev) => !prev)}
              style={{
                background: "none",
                border: "none",
                color: "#d97706",
                fontSize: "0.78rem",
                fontWeight: 700,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                gap: "4px",
                padding: "4px 8px",
                borderRadius: "8px",
                transition: "all 0.2s ease"
              }}
            >
              {showAllReviews ? (
                <>Show less <i className="fa-solid fa-chevron-up" style={{ fontSize: "0.68rem" }} /></>
              ) : (
                <>View all ({totalReviewCount}) <i className="fa-solid fa-chevron-down" style={{ fontSize: "0.68rem" }} /></>
              )}
            </button>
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
                    border: isReady ? "1.5px solid var(--accent, #4f4bc4)" : "1px solid var(--border-color, #e5e7eb)",
                    boxShadow: isReady ? "0 4px 20px rgba(79, 75, 196, 0.14)" : "0 2px 8px rgba(0,0,0,0.04)",
                    display: "flex",
                    alignItems: "center",
                    gap: "14px",
                    cursor: isReady ? "pointer" : "default",
                    transition: "transform 0.2s, box-shadow 0.2s",
                    position: "relative"
                  }}
                >
                  {/* Card Thumbnail */}
                  <div
                    onClick={(e) => {
                      if (frontUrl) {
                        e.stopPropagation();
                        setPreviewSide("front");
                        setPreviewModalData({
                          frontUrl,
                          backUrl: draft?.source?.back_image_url,
                          title: name,
                          reason: company,
                          jobId: job.job_id,
                          status: "review_required"
                        });
                      }
                    }}
                    style={{
                      width: "60px",
                      height: "40px",
                      borderRadius: "8px",
                      overflow: "hidden",
                      background: "var(--bg-secondary, #f3f4f6)",
                      flexShrink: 0,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      border: "1px solid #e5e7eb",
                      cursor: frontUrl ? "zoom-in" : "default"
                    }}
                    title={frontUrl ? "Click to view full preview" : undefined}
                  >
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
                        background: "linear-gradient(135deg, var(--accent, #4f4bc4), var(--accent-dark, #3b37a3))",
                        color: "var(--text-on-accent, #ffffff)"
                      }}
                    >
                      Review
                    </button>

                    <button
                      onClick={(e) => handleDeleteDraft(job.job_id, e, "review_required")}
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
            justifyContent: "space-between",
            marginBottom: "12px"
          }}>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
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
                Failed Scans
              </span>
              <span style={{ fontSize: "0.9rem", fontWeight: 800, color: "#b91c1c" }}>
                ({totalFailedCount})
              </span>
            </div>

            {failedJobs.length > 5 && (
              <button
                type="button"
                onClick={() => setShowAllFailed((prev) => !prev)}
                style={{
                  background: "none",
                  border: "none",
                  color: "#dc2626",
                  fontSize: "0.78rem",
                  fontWeight: 700,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  gap: "4px",
                  padding: "4px 8px",
                  borderRadius: "8px",
                  transition: "all 0.2s ease"
                }}
              >
                {showAllFailed ? (
                  <>Show less <i className="fa-solid fa-chevron-up" style={{ fontSize: "0.68rem" }} /></>
                ) : (
                  <>View all ({totalFailedCount}) <i className="fa-solid fa-chevron-down" style={{ fontSize: "0.68rem" }} /></>
                )}
              </button>
            )}
          </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          {displayedFailedJobs.map((job) => {
              const draft = job.draft_contact;
              const frontUrl = draft?.source?.front_image_url || (job as unknown as { front_image_url?: string }).front_image_url;
              const backUrl = draft?.source?.back_image_url || (job as unknown as { back_image_url?: string }).back_image_url;
              const warning = job.warnings?.[0]?.message || "Validation check failed for this image.";
              const isMultiple = job.error === "multiple_cards" || job.warnings?.[0]?.code === "MULTIPLE_CARDS_DETECTED";
              const isQueueLost =
                job.warnings?.[0]?.code === "QUEUE_LOST" ||
                job.error === "stalled_in_queue" ||
                job.error === "processing_incomplete" ||
                Boolean(job.error && job.error.startsWith("queue_"));
              const title = isMultiple
                ? "Multiple Cards in Frame"
                : isQueueLost
                ? "Processing Interrupted"
                : "Scan Rejected";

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
                  {/* Card Thumbnail Preview (as in review state) */}
                  <div
                    onClick={(e) => {
                      if (frontUrl) {
                        e.stopPropagation();
                        setPreviewSide("front");
                        setPreviewModalData({
                          frontUrl,
                          backUrl,
                          title,
                          reason: warning,
                          isMultiple,
                          jobId: job.job_id,
                          status: "failed"
                        });
                      }
                    }}
                    style={{
                      width: "60px",
                      height: "40px",
                      borderRadius: "8px",
                      overflow: "hidden",
                      background: "var(--bg-secondary, #f3f4f6)",
                      flexShrink: 0,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      border: "1px solid rgba(239, 68, 68, 0.35)",
                      position: "relative",
                      cursor: frontUrl ? "zoom-in" : "default"
                    }}
                    title={frontUrl ? "Click to view full image" : undefined}
                  >
                    {frontUrl ? (
                      <>
                        <img
                          src={frontUrl}
                          alt="Failed Scan Preview"
                          style={{ width: "100%", height: "100%", objectFit: "cover" }}
                        />
                        <div
                          style={{
                            position: "absolute",
                            bottom: "2px",
                            right: "2px",
                            background: isMultiple ? "#f59e0b" : "#dc2626",
                            color: "#ffffff",
                            borderRadius: "3px",
                            width: "14px",
                            height: "14px",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            fontSize: "7.5px",
                            boxShadow: "0 1px 2px rgba(0,0,0,0.3)"
                          }}
                        >
                          <i className={isMultiple ? "fa-solid fa-clone" : "fa-solid fa-triangle-exclamation"} />
                        </div>
                      </>
                    ) : (
                      <div
                        style={{
                          width: "100%",
                          height: "100%",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          background: isMultiple ? "rgba(245, 158, 11, 0.15)" : "rgba(239, 68, 68, 0.12)",
                          color: isMultiple ? "#b45309" : "#dc2626",
                          fontSize: "1.05rem"
                        }}
                      >
                        <i className={isMultiple ? "fa-solid fa-clone" : "fa-solid fa-triangle-exclamation"} />
                      </div>
                    )}
                  </div>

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
                        {title}
                      </h4>
                      <span style={{
                        fontSize: "0.65rem",
                        fontWeight: 700,
                        background: isMultiple || isQueueLost ? "#fef3c7" : "#fee2e2",
                        color: isMultiple || isQueueLost ? "#92400e" : "#b91c1c",
                        padding: "2px 8px",
                        borderRadius: "9999px",
                        flexShrink: 0
                      }}>
                        {isMultiple ? "Multiple Cards" : isQueueLost ? "Queue Interrupted" : "Failed Scan"}
                      </span>
                    </div>
                    <p style={{
                      fontSize: "0.775rem",
                      color: "var(--text-secondary, #6b7280)",
                      margin: 0,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      lineHeight: 1.35
                    }}>
                      {warning}
                    </p>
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
                        background: "linear-gradient(135deg, var(--accent, #4f4bc4), var(--accent-dark, #3b37a3))",
                        color: "var(--text-on-accent, #ffffff)",
                        border: "none",
                        cursor: "pointer"
                      }}
                    >
                      Retake
                    </button>
                    <button
                      onClick={(e) => handleDeleteDraft(job.job_id, e, "failed")}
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

      {/* ── Image Preview Lightbox Modal ── */}
      <AnimatePresence>
        {previewModalData && (
          <div
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 1000,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "16px",
            }}
          >
            {/* Backdrop */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setPreviewModalData(null)}
              style={{
                position: "absolute",
                inset: 0,
                background: "rgba(0, 0, 0, 0.78)",
                backdropFilter: "blur(6px)",
                WebkitBackdropFilter: "blur(6px)",
              }}
            />

            {/* Modal Dialog */}
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 16 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: 16 }}
              transition={{ type: "spring", damping: 26, stiffness: 320 }}
              style={{
                position: "relative",
                width: "100%",
                maxWidth: "520px",
                background: "#ffffff",
                borderRadius: "24px",
                overflow: "hidden",
                boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.4)",
                display: "flex",
                flexDirection: "column",
                maxHeight: "90vh",
              }}
            >
              {/* Modal Header */}
              <div
                style={{
                  padding: "16px 20px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  borderBottom: "1px solid #f3f4f6",
                }}
              >
                <div style={{ minWidth: 0, flex: 1, paddingRight: "12px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <span
                      style={{
                        fontSize: "0.7rem",
                        fontWeight: 700,
                        padding: "2px 8px",
                        borderRadius: "9999px",
                        background: previewModalData.status === "failed" ? "#fee2e2" : "#fef3c7",
                        color: previewModalData.status === "failed" ? "#b91c1c" : "#92400e",
                        textTransform: "uppercase",
                      }}
                    >
                      {previewModalData.status === "failed" ? "Failed Scan" : "Scan Review"}
                    </span>
                    <h3
                      style={{
                        margin: 0,
                        fontSize: "1rem",
                        fontWeight: 700,
                        color: "#111827",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {previewModalData.title}
                    </h3>
                  </div>
                  {previewModalData.reason && (
                    <p
                      style={{
                        margin: "4px 0 0",
                        fontSize: "0.775rem",
                        color: "#6b7280",
                        lineHeight: 1.35,
                      }}
                    >
                      {previewModalData.reason}
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setPreviewModalData(null)}
                  style={{
                    background: "#f3f4f6",
                    border: "none",
                    width: "32px",
                    height: "32px",
                    borderRadius: "50%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "#4b5563",
                    cursor: "pointer",
                    fontSize: "0.95rem",
                    flexShrink: 0,
                  }}
                  aria-label="Close image preview"
                >
                  <i className="fa-solid fa-xmark" />
                </button>
              </div>

              {/* Side Switcher (if back image exists) */}
              {previewModalData.backUrl && (
                <div style={{ display: "flex", gap: "8px", padding: "10px 20px 10px" }}>
                  <button
                    type="button"
                    onClick={() => setPreviewSide("front")}
                    style={{
                      flex: 1,
                      padding: "6px 12px",
                      borderRadius: "10px",
                      fontSize: "0.8rem",
                      fontWeight: 700,
                      border: "none",
                      background: previewSide === "front" ? "var(--accent, #4f4bc4)" : "#f3f4f6",
                      color: previewSide === "front" ? "#ffffff" : "#4b5563",
                      cursor: "pointer",
                    }}
                  >
                    Front Side
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewSide("back")}
                    style={{
                      flex: 1,
                      padding: "6px 12px",
                      borderRadius: "10px",
                      fontSize: "0.8rem",
                      fontWeight: 700,
                      border: "none",
                      background: previewSide === "back" ? "var(--accent, #4f4bc4)" : "#f3f4f6",
                      color: previewSide === "back" ? "#ffffff" : "#4b5563",
                      cursor: "pointer",
                    }}
                  >
                    Back Side
                  </button>
                </div>
              )}

              {/* Image Preview Box */}
              <div
                style={{
                  padding: "16px 20px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "#0f172a",
                  overflow: "hidden",
                }}
              >
                <img
                  src={
                    previewSide === "back" && previewModalData.backUrl
                      ? previewModalData.backUrl
                      : previewModalData.frontUrl
                  }
                  alt={previewModalData.title}
                  style={{
                    maxWidth: "100%",
                    maxHeight: "56vh",
                    objectFit: "contain",
                    borderRadius: "12px",
                    display: "block",
                    boxShadow: "0 10px 25px rgba(0,0,0,0.5)",
                  }}
                />
              </div>

              {/* Modal Footer Actions */}
              <div
                style={{
                  padding: "14px 20px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "flex-end",
                  gap: "10px",
                  background: "#ffffff",
                  borderTop: "1px solid #f3f4f6",
                }}
              >
                {previewModalData.status === "failed" && (
                  <>
                    {previewModalData.jobId && (
                      <button
                        type="button"
                        onClick={() => {
                          const jid = previewModalData.jobId!;
                          setPreviewModalData(null);
                          handleDeleteDraft(jid, undefined, previewModalData.status);
                        }}
                        style={{
                          padding: "8px 14px",
                          borderRadius: "10px",
                          border: "1px solid #e5e7eb",
                          background: "#ffffff",
                          color: "#6b7280",
                          fontSize: "0.82rem",
                          fontWeight: 600,
                          cursor: "pointer",
                        }}
                      >
                        Dismiss
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setPreviewModalData(null);
                        navigate("/scan", { state: { autoStart: true, mode: "camera" } });
                      }}
                      style={{
                        padding: "8px 16px",
                        borderRadius: "10px",
                        border: "none",
                        background: "linear-gradient(135deg, var(--accent, #4f4bc4), var(--accent-dark, #3b37a3))",
                        color: "var(--text-on-accent, #ffffff)",
                        fontSize: "0.82rem",
                        fontWeight: 700,
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        gap: "6px",
                      }}
                    >
                      <i className="fa-solid fa-camera" />
                      Retake Photo
                    </button>
                  </>
                )}

                {previewModalData.status === "review_required" && previewModalData.jobId && (
                  <button
                    type="button"
                    onClick={() => {
                      const jid = previewModalData.jobId;
                      setPreviewModalData(null);
                      navigate(`/review/${jid}`);
                    }}
                    style={{
                      padding: "8px 18px",
                      borderRadius: "10px",
                      border: "none",
                      background: "linear-gradient(135deg, var(--accent, #4f4bc4), var(--accent-dark, #3b37a3))",
                      color: "var(--text-on-accent, #ffffff)",
                      fontSize: "0.82rem",
                      fontWeight: 700,
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      gap: "6px",
                    }}
                  >
                    <i className="fa-solid fa-pen-to-square" />
                    Open Review
                  </button>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}