import { useState, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import { getDashboardStats } from "../api";
import { useNavigate } from "react-router-dom";
import type { DashboardStats } from "../types";

export default function Account() {
  const { user, deleteAccount, logout } = useAuth();
  const navigate = useNavigate();
  const [stats, setStats] = useState<DashboardStats | null>(null);

  useEffect(() => {
    getDashboardStats()
      .then(setStats)
      .catch(() => {});
  }, []);

  const handleDelete = async () => {
    if (confirm("Are you sure you want to delete your account? This action cannot be undone and will remove your saved business cards.")) {
      await deleteAccount();
      navigate("/login");
    }
  };

  const userInitial = user?.full_name?.[0]?.toUpperCase() || user?.phone?.[user.phone.length - 1] || "U";
  const displayPhone = user?.phone ? (user.phone.startsWith("+") ? user.phone : `+${user.phone}`) : "No phone linked";

  return (
    <div style={{ maxWidth: "680px", margin: "0 auto", padding: "20px 16px 120px" }}>
      {/* Profile Card Header */}
      <div style={{
        background: "var(--bg-primary, #ffffff)",
        borderRadius: "24px",
        padding: "28px 24px",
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
        <div style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: "80px",
          background: "linear-gradient(135deg, var(--accent, #facc15), #eab308)",
          opacity: 0.15
        }} />

        <div style={{
          width: "80px",
          height: "80px",
          borderRadius: "50%",
          background: "linear-gradient(135deg, var(--accent-secondary, #7c3aed), #8b5cf6)",
          color: "#ffffff",
          fontSize: "2rem",
          fontWeight: 800,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          marginBottom: "12px",
          boxShadow: "0 8px 24px rgba(124, 58, 237, 0.25)",
          border: "4px solid #ffffff",
          position: "relative",
          zIndex: 1
        }}>
          {userInitial}
        </div>

        <h1 style={{ fontSize: "1.5rem", fontWeight: 800, color: "var(--text-primary, #111827)", marginBottom: "4px" }}>
          {user?.full_name || "BizScan Member"}
        </h1>
        <div style={{ display: "flex", alignItems: "center", gap: "6px", color: "var(--text-secondary, #6b7280)", fontSize: "0.95rem", marginBottom: "16px" }}>
          <i className="fa-brands fa-whatsapp" style={{ color: "#25D366", fontSize: "1.1rem" }} />
          <span>{displayPhone}</span>
        </div>

        <div style={{
          display: "inline-flex",
          alignItems: "center",
          gap: "6px",
          padding: "4px 12px",
          background: "rgba(37, 211, 102, 0.12)",
          color: "#15803d",
          borderRadius: "9999px",
          fontSize: "0.75rem",
          fontWeight: 700,
          textTransform: "uppercase",
          letterSpacing: "0.05em"
        }}>
          <i className="fa-solid fa-circle-check" style={{ fontSize: "0.7rem" }} />
          Verified WhatsApp Account
        </div>
      </div>

      {/* Account Info Box */}
      <div style={{
        background: "#ffffff",
        borderRadius: "20px",
        padding: "22px 20px",
        border: "1px solid var(--border-color, #e5e7eb)",
        boxShadow: "0 2px 12px rgba(0,0,0,0.04)",
        marginBottom: "20px"
      }}>
        <h3 style={{ fontSize: "1.05rem", fontWeight: 700, color: "var(--text-primary, #111827)", marginBottom: "14px", display: "flex", alignItems: "center", gap: "8px" }}>
          <i className="fa-solid fa-shield-halved" style={{ color: "#7c3aed" }} />
          Authentication & Session
        </h3>

        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 12px", background: "#f9fafb", borderRadius: "12px" }}>
            <span style={{ fontSize: "0.85rem", color: "#6b7280", fontWeight: 600 }}>Login Method</span>
            <span style={{ fontSize: "0.85rem", color: "#111827", fontWeight: 700, display: "flex", alignItems: "center", gap: "6px" }}>
              <i className="fa-brands fa-whatsapp" style={{ color: "#25D366" }} />
              WhatsApp OTP
            </span>
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 12px", background: "#f9fafb", borderRadius: "12px" }}>
            <span style={{ fontSize: "0.85rem", color: "#6b7280", fontWeight: 600 }}>Session Persistence</span>
            <span style={{ fontSize: "0.85rem", color: "#059669", fontWeight: 700, display: "flex", alignItems: "center", gap: "6px" }}>
              <i className="fa-solid fa-infinity" />
              Permanent (1 Year)
            </span>
          </div>

          {stats && (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 12px", background: "#f9fafb", borderRadius: "12px" }}>
              <span style={{ fontSize: "0.85rem", color: "#6b7280", fontWeight: 600 }}>Total Cards Stored</span>
              <span style={{ fontSize: "0.85rem", color: "#111827", fontWeight: 700 }}>
                {stats.total_contacts} Contacts
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Sign Out Button */}
      <button
        onClick={async () => {
          await logout();
          navigate("/login");
        }}
        style={{
          width: "100%",
          padding: "14px",
          borderRadius: "16px",
          background: "#ffffff",
          color: "#dc2626",
          border: "1px solid #fecaca",
          fontSize: "0.95rem",
          fontWeight: 700,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: "8px",
          cursor: "pointer",
          marginBottom: "20px",
          boxShadow: "0 2px 8px rgba(220, 38, 26, 0.06)",
          transition: "all 0.2s"
        }}
      >
        <i className="fa-solid fa-arrow-right-from-bracket" />
        Sign Out
      </button>

      {/* Danger Zone */}
      <div style={{
        background: "#fff5f5",
        borderRadius: "16px",
        padding: "20px",
        border: "1px solid #fed7d7",
        textAlign: "center"
      }}>
        <h4 style={{ fontSize: "0.9rem", fontWeight: 700, color: "#c53030", marginBottom: "4px" }}>Danger Zone</h4>
        <p style={{ fontSize: "0.8rem", color: "#742a2a", marginBottom: "12px" }}>
          Permanently delete your account and all associated card scans.
        </p>
        <button
          onClick={handleDelete}
          style={{
            padding: "8px 16px",
            borderRadius: "10px",
            background: "#ffffff",
            color: "#e53e3e",
            border: "1px solid #feb2b2",
            fontSize: "0.8rem",
            fontWeight: 600,
            cursor: "pointer"
          }}
        >
          Delete Account
        </button>
      </div>
    </div>
  );
}
