import { useState, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import { updatePassword as apiUpdatePassword, getDashboardStats } from "../api";
import { useNavigate, Link } from "react-router-dom";
import type { DashboardStats } from "../types";

export default function Account() {
  const { user, deleteAccount, logout } = useAuth();
  const navigate = useNavigate();
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [updating, setUpdating] = useState(false);

  useEffect(() => {
    getDashboardStats()
      .then(setStats)
      .catch(() => { });
  }, []);

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setUpdating(true);
    setError("");
    setMsg("");
    try {
      await apiUpdatePassword({ old_password: oldPassword, new_password: newPassword });
      setMsg("Password updated successfully.");
      setOldPassword("");
      setNewPassword("");
    } catch (err: any) {
      setError(err.message || "Failed to update password.");
    } finally {
      setUpdating(false);
    }
  };

  const handleDelete = async () => {
    if (confirm("Are you sure you want to delete your account? This action cannot be undone.")) {
      await deleteAccount();
      navigate("/login");
    }
  };

  const userInitial = user?.full_name?.[0]?.toUpperCase() || user?.email?.[0]?.toUpperCase() || "U";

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
          background: "linear-gradient(135deg, var(--accent-secondary, #4f46e5), #6366f1)",
          color: "#ffffff",
          fontSize: "2rem",
          fontWeight: 800,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          marginBottom: "12px",
          boxShadow: "0 8px 24px rgba(79, 70, 229, 0.25)",
          border: "4px solid #ffffff",
          position: "relative",
          zIndex: 1
        }}>
          {userInitial}
        </div>

        <h1 style={{ fontSize: "1.5rem", fontWeight: 800, color: "var(--text-primary, #111827)", marginBottom: "4px" }}>
          {user?.full_name || "BizScan User"}
        </h1>
        <p style={{ fontSize: "0.9rem", color: "var(--text-secondary, #6b7280)", marginBottom: "16px" }}>
          {user?.email}
        </p>

        <div style={{
          display: "inline-flex",
          alignItems: "center",
          gap: "6px",
          padding: "4px 12px",
          background: "rgba(250, 204, 21, 0.15)",
          color: "#854d0e",
          borderRadius: "9999px",
          fontSize: "0.75rem",
          fontWeight: 700,
          textTransform: "uppercase",
          letterSpacing: "0.05em"
        }}>
          <i className="fa-solid fa-shield-halved" style={{ fontSize: "0.7rem" }} />
          Active Account
        </div>
      </div>
      
      {/* Password Management */}
      <div style={{
        background: "#ffffff",
        borderRadius: "20px",
        padding: "24px",
        border: "1px solid var(--border-color, #e5e7eb)",
        boxShadow: "0 2px 12px rgba(0,0,0,0.04)",
        marginBottom: "20px"
      }}>
        <h3 style={{ fontSize: "1.1rem", fontWeight: 700, color: "var(--text-primary, #111827)", marginBottom: "16px", display: "flex", alignItems: "center", gap: "8px" }}>
          <i className="fa-solid fa-lock" style={{ color: "var(--accent-secondary, #4f46e5)", fontSize: "0.95rem" }} />
          Security & Password
        </h3>

        {error && (
          <div style={{ padding: "12px", borderRadius: "12px", background: "#fef2f2", color: "#dc2626", fontSize: "0.875rem", marginBottom: "16px", border: "1px solid #fee2e2" }}>
            {error}
          </div>
        )}
        {msg && (
          <div style={{ padding: "12px", borderRadius: "12px", background: "#f0fdf4", color: "#16a34a", fontSize: "0.875rem", marginBottom: "16px", border: "1px solid #dcfce7" }}>
            {msg}
          </div>
        )}

        <form onSubmit={handleUpdatePassword} style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
          <div>
            <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 600, color: "var(--text-secondary, #4b5563)", marginBottom: "6px" }}>
              Current Password
            </label>
            <input
              type="password"
              placeholder="Enter current password"
              value={oldPassword}
              onChange={(e) => setOldPassword(e.target.value)}
              required
              style={{
                width: "100%",
                padding: "12px 16px",
                borderRadius: "12px",
                border: "1px solid #d1d5db",
                background: "#f9fafb",
                fontSize: "0.95rem"
              }}
            />
          </div>

          <div>
            <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 600, color: "var(--text-secondary, #4b5563)", marginBottom: "6px" }}>
              New Password
            </label>
            <input
              type="password"
              placeholder="Enter new password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
              style={{
                width: "100%",
                padding: "12px 16px",
                borderRadius: "12px",
                border: "1px solid #d1d5db",
                background: "#f9fafb",
                fontSize: "0.95rem"
              }}
            />
          </div>

          <button
            type="submit"
            disabled={updating}
            className="btn btn-primary"
            style={{ marginTop: "4px", padding: "12px 20px", borderRadius: "12px", fontWeight: 600 }}
          >
            {updating ? "Updating..." : "Update Password"}
          </button>
        </form>
      </div>

      {/* Sign Out Button */}
      <button
        onClick={() => {
          logout();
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
          boxShadow: "0 2px 8px rgba(220, 38, 38, 0.06)",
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
