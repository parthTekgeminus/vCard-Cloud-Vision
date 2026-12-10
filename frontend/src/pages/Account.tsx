import { useState, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import { useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";

export default function Account() {
  const { user, deleteAccount, logout, updateProfile } = useAuth();
  const navigate = useNavigate();
  const [isEditingName, setIsEditingName] = useState(false);
  const [editedName, setEditedName] = useState(user?.full_name || "");
  const [isUpdating, setIsUpdating] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);

  // Custom Delete Account Modal state (replacing native browser confirm/alert)
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Body scroll lock & ESC key listener for the custom modal
  useEffect(() => {
    if (!showDeleteModal) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isDeleting) {
        setShowDeleteModal(false);
      }
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [showDeleteModal, isDeleting]);

  const confirmDeleteAccount = async () => {
    try {
      setIsDeleting(true);
      setDeleteError(null);
      await deleteAccount();
      setShowDeleteModal(false);
      navigate("/login", { replace: true });
    } catch (err: any) {
      console.error("Failed to delete account:", err);
      setDeleteError(err.message || "Failed to delete account. Please try again.");
    } finally {
      setIsDeleting(false);
    }
  };

  const handleSaveName = async () => {
    const trimmed = editedName.trim();
    if (!trimmed || trimmed === user?.full_name) {
      setIsEditingName(false);
      setNameError(null);
      return;
    }
    try {
      setIsUpdating(true);
      setNameError(null);
      await updateProfile(trimmed);
      setIsEditingName(false);
    } catch (error: any) {
      console.error("Failed to update name", error);
      setNameError(error.message || "Failed to update name. Please try again.");
    } finally {
      setIsUpdating(false);
    }
  };

  const displayPhone = user?.phone ? (user.phone.startsWith("+") ? user.phone : `+${user.phone}`) : "No phone linked";

  return (
    <div style={{ maxWidth: "640px", margin: "0 auto", padding: "20px 16px 120px" }}>
      {/* Page Heading */}
      <div style={{ marginBottom: "20px" }}>
        <h1 style={{
          fontSize: "1.75rem",
          fontWeight: 800,
          color: "var(--text-primary, #0f172a)",
          letterSpacing: "-0.03em",
          marginBottom: "4px"
        }}>
          Account
        </h1>
        <p style={{ margin: 0, fontSize: "0.9rem", color: "var(--text-secondary, #64748b)" }}>
          Manage your profile and settings
        </p>
      </div>

      {/* Profile Card */}
      <div style={{
        background: "var(--bg-primary, #ffffff)",
        borderRadius: "24px",
        padding: "32px 24px 28px",
        boxShadow: "0 4px 24px rgba(0,0,0,0.06)",
        border: "1px solid var(--border-color, #e5e7eb)",
        marginBottom: "20px",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        textAlign: "center",
        position: "relative",
        overflow: "hidden"
      }}>
        {/* Top Decorative Banner */}
        <div style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: "80px",
          background: "linear-gradient(135deg, var(--accent, #4f4bc4), var(--accent-secondary, #a2333a))",
          opacity: 0.14
        }} />

        {/* User Profile Edit Icon Button */}
        <button
          type="button"
          onClick={() => {
            setEditedName(user?.full_name || "");
            setNameError(null);
            setIsEditingName(true);
          }}
          disabled={isEditingName}
          title="Edit Profile Name"
          aria-label="Edit Profile Name"
          style={{
            width: "84px",
            height: "84px",
            borderRadius: "50%",
            background: "linear-gradient(135deg, var(--accent, #4f4bc4), var(--accent-dark, #3b37a3))",
            color: "var(--text-on-accent, #ffffff)",
            fontSize: "2rem",
            fontWeight: 800,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            marginBottom: "14px",
            boxShadow: "0 8px 24px rgba(79, 75, 196, 0.32)",
            border: "4px solid #ffffff",
            position: "relative",
            zIndex: 1,
            cursor: isEditingName ? "default" : "pointer",
            transition: "all 0.2s cubic-bezier(0.4, 0, 0.2, 1)",
            padding: 0,
            outline: "none"
          }}
          onMouseOver={(e) => {
            if (!isEditingName) {
              e.currentTarget.style.transform = "scale(1.05)";
              e.currentTarget.style.boxShadow = "0 10px 28px rgba(79, 75, 196, 0.42)";
            }
          }}
          onMouseOut={(e) => {
            if (!isEditingName) {
              e.currentTarget.style.transform = "scale(1)";
              e.currentTarget.style.boxShadow = "0 8px 24px rgba(79, 75, 196, 0.32)";
            }
          }}
          onFocus={(e) => {
            e.currentTarget.style.boxShadow = "0 0 0 3px rgba(79, 75, 196, 0.45), 0 8px 24px rgba(79, 75, 196, 0.32)";
          }}
          onBlur={(e) => {
            e.currentTarget.style.boxShadow = "0 8px 24px rgba(79, 75, 196, 0.32)";
          }}
        >
          {/* Main User Profile Icon */}
          <i className="fa-solid fa-user-pen" style={{ fontSize: "1.9rem" }} />

          {/* Floating Pencil Badge */}
          <span
            style={{
              position: "absolute",
              bottom: "-2px",
              right: "-2px",
              width: "28px",
              height: "28px",
              borderRadius: "50%",
              background: "#ffffff",
              border: "2px solid #f1f5f9",
              boxShadow: "0 2px 8px rgba(0, 0, 0, 0.12)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "#0f172a",
              fontSize: "11px"
            }}
          >
            <i className="fa-solid fa-pen" />
          </span>
        </button>

        {/* Name Row — Flexible & Adaptive */}
        <div style={{ width: "100%", marginBottom: "6px", display: "flex", flexDirection: "column", alignItems: "center" }}>
          {isEditingName ? (
            <div style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "8px",
              width: "100%",
              maxWidth: "340px"
            }}>
              <input
                type="text"
                maxLength={40}
                value={editedName}
                onChange={(e) => setEditedName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleSaveName();
                  if (e.key === "Escape") {
                    setEditedName(user?.full_name || "");
                    setNameError(null);
                    setIsEditingName(false);
                  }
                }}
                autoFocus
                disabled={isUpdating}
                placeholder="Enter your name"
                style={{
                  flex: 1,
                  minWidth: 0,
                  fontSize: "1.05rem",
                  fontWeight: 700,
                  color: "var(--text-primary, #0f172a)",
                  background: "var(--bg-primary, #ffffff)",
                  border: "1.5px solid var(--accent, #4f4bc4)",
                  borderRadius: "12px",
                  padding: "8px 12px",
                  textAlign: "center",
                  outline: "none",
                  boxShadow: "0 0 0 3px rgba(79, 75, 196, 0.2)"
                }}
              />
              <button
                type="button"
                onClick={handleSaveName}
                disabled={isUpdating}
                style={{
                  background: "linear-gradient(135deg, var(--accent, #4f4bc4), var(--accent-dark, #3b37a3))",
                  color: "var(--text-on-accent, #ffffff)",
                  border: "none",
                  borderRadius: "12px",
                  width: "36px",
                  height: "36px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: isUpdating ? "wait" : "pointer",
                  boxShadow: "0 2px 8px rgba(79, 75, 196, 0.35)",
                  flexShrink: 0
                }}
                title="Save name"
              >
                {isUpdating ? (
                  <i className="fa-solid fa-spinner fa-spin" style={{ fontSize: "14px" }} />
                ) : (
                  <i className="fa-solid fa-check" style={{ fontSize: "14px", fontWeight: 900 }} />
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditedName(user?.full_name || "");
                  setNameError(null);
                  setIsEditingName(false);
                }}
                disabled={isUpdating}
                style={{
                  background: "var(--bg-secondary, #f1f5f9)",
                  color: "var(--text-secondary, #64748b)",
                  border: "1px solid var(--border-color, #e2e8f0)",
                  borderRadius: "12px",
                  width: "36px",
                  height: "36px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                  flexShrink: 0
                }}
                title="Cancel"
              >
                <i className="fa-solid fa-xmark" style={{ fontSize: "14px" }} />
              </button>
            </div>
          ) : (
            <div style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              maxWidth: "100%"
            }}>
              <h2 style={{
                fontSize: "1.45rem",
                fontWeight: 800,
                color: "var(--text-primary, #0f172a)",
                margin: 0,
                letterSpacing: "-0.02em",
                wordBreak: "break-word",
                textAlign: "center"
              }}>
                {user?.full_name || "BizScan Member"}
              </h2>
            </div>
          )}

          {/* Inline Name Error Banner */}
          {nameError && (
            <div style={{
              color: "#dc2626",
              fontSize: "0.82rem",
              marginTop: "6px",
              fontWeight: 600,
              display: "flex",
              alignItems: "center",
              gap: "4px"
            }}>
              <i className="fa-solid fa-circle-exclamation" />
              <span>{nameError}</span>
            </div>
          )}
        </div>

        {/* WhatsApp Mobile Row */}
        <div style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: "6px",
          color: "var(--text-secondary, #64748b)",
          fontSize: "0.92rem",
          fontWeight: 500,
          margin: "4px 0 16px"
        }}>
          <i className="fa-brands fa-whatsapp" style={{ color: "#25D366", fontSize: "1.15rem" }} />
          <span>{displayPhone}</span>
        </div>

        {/* Verified Badge */}
        <div style={{
          display: "inline-flex",
          alignItems: "center",
          gap: "6px",
          padding: "5px 14px",
          background: "rgba(37, 211, 102, 0.12)",
          color: "#15803d",
          borderRadius: "9999px",
          fontSize: "0.76rem",
          fontWeight: 700,
          textTransform: "uppercase",
          letterSpacing: "0.05em"
        }}>
          <i className="fa-solid fa-circle-check" style={{ fontSize: "0.72rem" }} />
          Verified WhatsApp Account
        </div>
      </div>

      {/* Settings / Sign Out Card */}
      <div style={{
        background: "var(--bg-primary, #ffffff)",
        borderRadius: "18px",
        padding: "6px",
        border: "1px solid var(--border-color, #e2e8f0)",
        boxShadow: "0 2px 8px rgba(0,0,0,0.03)",
        marginBottom: "20px"
      }}>
        <button
          type="button"
          onClick={async () => {
            await logout();
            navigate("/login");
          }}
          style={{
            width: "100%",
            padding: "14px 16px",
            borderRadius: "12px",
            background: "transparent",
            border: "none",
            color: "#dc2626",
            fontSize: "0.95rem",
            fontWeight: 700,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            cursor: "pointer",
            transition: "background 0.15s ease"
          }}
          onMouseOver={(e) => (e.currentTarget.style.background = "rgba(239, 68, 68, 0.06)")}
          onMouseOut={(e) => (e.currentTarget.style.background = "transparent")}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <div style={{
              width: "32px",
              height: "32px",
              borderRadius: "8px",
              background: "rgba(239, 68, 68, 0.1)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center"
            }}>
              <i className="fa-solid fa-arrow-right-from-bracket" style={{ fontSize: "0.85rem" }} />
            </div>
            <span>Sign Out</span>
          </div>
          <i className="fa-solid fa-chevron-right" style={{ fontSize: "0.78rem", color: "#f87171" }} />
        </button>
      </div>

      {/* Danger Zone Card */}
      <div style={{
        background: "#fff5f5",
        borderRadius: "18px",
        padding: "22px 20px",
        border: "1px solid #fed7d7",
        textAlign: "center"
      }}>
        <div style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: "6px",
          color: "#b91c1c",
          fontWeight: 700,
          fontSize: "0.92rem",
          marginBottom: "4px"
        }}>
          <i className="fa-solid fa-triangle-exclamation" style={{ fontSize: "0.85rem" }} />
          <span>Danger Zone</span>
        </div>
        <p style={{ fontSize: "0.82rem", color: "#742a2a", margin: "0 0 16px", lineHeight: 1.45 }}>
          Permanently delete your account and all associated card scans.
        </p>
        <button
          type="button"
          onClick={() => {
            setDeleteError(null);
            setShowDeleteModal(true);
          }}
          style={{
            padding: "9px 20px",
            borderRadius: "10px",
            background: "#ffffff",
            color: "#dc2626",
            border: "1.5px solid #fca5a5",
            fontSize: "0.84rem",
            fontWeight: 700,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: "8px",
            transition: "all 0.15s ease",
            boxShadow: "0 2px 6px rgba(220, 38, 38, 0.08)"
          }}
          onMouseOver={(e) => {
            e.currentTarget.style.background = "#dc2626";
            e.currentTarget.style.color = "#ffffff";
          }}
          onMouseOut={(e) => {
            e.currentTarget.style.background = "#ffffff";
            e.currentTarget.style.color = "#dc2626";
          }}
        >
          <i className="fa-regular fa-trash-can" />
          <span>Delete Account</span>
        </button>
      </div>

      {/* Custom Delete Account Confirmation Modal */}
      <AnimatePresence>
        {showDeleteModal && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-modal-title"
            aria-describedby="delete-modal-desc"
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 1000,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "16px"
            }}
          >
            {/* Backdrop */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => {
                if (!isDeleting) setShowDeleteModal(false);
              }}
              style={{
                position: "absolute",
                inset: 0,
                background: "rgba(15, 23, 42, 0.6)",
                backdropFilter: "blur(6px)",
                WebkitBackdropFilter: "blur(6px)"
              }}
            />

            {/* Modal Card */}
            <motion.div
              initial={{ opacity: 0, scale: 0.92, y: 16 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, y: 16 }}
              transition={{ type: "spring", damping: 26, stiffness: 320 }}
              style={{
                position: "relative",
                width: "min(400px, 100%)",
                background: "#ffffff",
                borderRadius: "24px",
                padding: "28px 24px 24px",
                boxShadow: "0 20px 50px rgba(0, 0, 0, 0.25)",
                border: "1px solid var(--border-color, #e2e8f0)",
                textAlign: "center",
                zIndex: 1001
              }}
            >
              {/* Close Button (Cross Icon) */}
              <button
                type="button"
                onClick={() => {
                  if (!isDeleting) setShowDeleteModal(false);
                }}
                disabled={isDeleting}
                aria-label="Close"
                style={{
                  position: "absolute",
                  top: "16px",
                  right: "16px",
                  width: "32px",
                  height: "32px",
                  borderRadius: "50%",
                  background: "var(--bg-secondary, #f1f5f9)",
                  border: "none",
                  color: "#64748b",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: isDeleting ? "not-allowed" : "pointer",
                  fontSize: "14px",
                  transition: "all 0.15s ease"
                }}
                onMouseOver={(e) => {
                  if (!isDeleting) {
                    e.currentTarget.style.background = "#e2e8f0";
                    e.currentTarget.style.color = "#0f172a";
                  }
                }}
                onMouseOut={(e) => {
                  if (!isDeleting) {
                    e.currentTarget.style.background = "var(--bg-secondary, #f1f5f9)";
                    e.currentTarget.style.color = "#64748b";
                  }
                }}
              >
                <i className="fa-solid fa-xmark" />
              </button>

              {/* Warning Icon Badge */}
              <div style={{
                width: "60px",
                height: "60px",
                borderRadius: "50%",
                background: "rgba(239, 68, 68, 0.12)",
                color: "#dc2626",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: "1.6rem",
                margin: "0 auto 16px"
              }}>
                <i className="fa-solid fa-triangle-exclamation" />
              </div>

              {/* Heading */}
              <h3
                id="delete-modal-title"
                style={{
                  fontSize: "1.25rem",
                  fontWeight: 800,
                  color: "#0f172a",
                  marginBottom: "8px",
                  letterSpacing: "-0.02em"
                }}
              >
                Delete Account?
              </h3>

              {/* Body */}
              <p
                id="delete-modal-desc"
                style={{
                  fontSize: "0.88rem",
                  color: "#64748b",
                  lineHeight: 1.5,
                  margin: "0 0 20px"
                }}
              >
                Are you sure you want to delete your account? This action cannot be undone.
              </p>

              {/* Error Banner */}
              {deleteError && (
                <div style={{
                  background: "#fef2f2",
                  border: "1px solid #fecaca",
                  borderRadius: "12px",
                  padding: "10px 14px",
                  color: "#991b1b",
                  fontSize: "0.84rem",
                  marginBottom: "16px",
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                  textAlign: "left"
                }}>
                  <i className="fa-solid fa-circle-exclamation" style={{ flexShrink: 0 }} />
                  <span>{deleteError}</span>
                </div>
              )}

              {/* Action Buttons */}
              <div style={{ display: "flex", gap: "10px" }}>
                <button
                  type="button"
                  onClick={() => setShowDeleteModal(false)}
                  disabled={isDeleting}
                  style={{
                    flex: 1,
                    padding: "13px 18px",
                    borderRadius: "14px",
                    background: "var(--bg-secondary, #f1f5f9)",
                    border: "1px solid var(--border-color, #e2e8f0)",
                    color: "#475569",
                    fontWeight: 700,
                    fontSize: "0.92rem",
                    cursor: isDeleting ? "not-allowed" : "pointer",
                    transition: "all 0.15s ease"
                  }}
                  onMouseOver={(e) => {
                    if (!isDeleting) {
                      e.currentTarget.style.background = "#e2e8f0";
                      e.currentTarget.style.color = "#0f172a";
                    }
                  }}
                  onMouseOut={(e) => {
                    if (!isDeleting) {
                      e.currentTarget.style.background = "var(--bg-secondary, #f1f5f9)";
                      e.currentTarget.style.color = "#475569";
                    }
                  }}
                >
                  Cancel
                </button>

                <button
                  type="button"
                  onClick={confirmDeleteAccount}
                  disabled={isDeleting}
                  style={{
                    flex: 1,
                    padding: "13px 18px",
                    borderRadius: "14px",
                    background: "#dc2626",
                    border: "none",
                    color: "#ffffff",
                    fontWeight: 700,
                    fontSize: "0.92rem",
                    cursor: isDeleting ? "wait" : "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: "8px",
                    boxShadow: "0 4px 14px rgba(220, 38, 38, 0.35)",
                    transition: "all 0.15s ease"
                  }}
                  onMouseOver={(e) => {
                    if (!isDeleting) e.currentTarget.style.background = "#b91c1c";
                  }}
                  onMouseOut={(e) => {
                    if (!isDeleting) e.currentTarget.style.background = "#dc2626";
                  }}
                >
                  {isDeleting ? (
                    <>
                      <i className="fa-solid fa-spinner fa-spin" style={{ fontSize: "14px" }} />
                      <span>Deleting…</span>
                    </>
                  ) : (
                    <>
                      <i className="fa-solid fa-trash-can" style={{ fontSize: "13px" }} />
                      <span>Delete</span>
                    </>
                  )}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
