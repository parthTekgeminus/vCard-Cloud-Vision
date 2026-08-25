import { useEffect, useState } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";

export function VerifyEmail() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token");
  const navigate = useNavigate();
  
  const [status, setStatus] = useState<"loading" | "success" | "error">("loading");
  const [message, setMessage] = useState("Verifying your email address...");

  useEffect(() => {
    if (!token) {
      setStatus("error");
      setMessage("No verification token provided in the URL.");
      return;
    }

    const verifyToken = async () => {
      try {
        const response = await fetch(`${import.meta.env.VITE_API_URL || "http://localhost:8000"}/auth/verify`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ token }),
        });

        if (response.ok) {
          setStatus("success");
          setMessage("Your email has been successfully verified!");
        } else {
          const data = await response.json();
          setStatus("error");
          setMessage(data.detail || "Verification failed. The token may be expired or invalid.");
        }
      } catch (error) {
        setStatus("error");
        setMessage("An error occurred while verifying your email.");
      }
    };

    verifyToken();
  }, [token]);

  return (
    <div className="auth-container">
      <div className="auth-card">
        <h1 className="auth-title">Email Verification</h1>
        
        <div style={{ textAlign: "center", margin: "24px 0" }}>
          {status === "loading" && (
            <div className="spinner" style={{ margin: "0 auto 16px" }} />
          )}
          
          {status === "success" && (
            <i className="fa-solid fa-circle-check" style={{ fontSize: "48px", color: "var(--success-color)", marginBottom: "16px" }}></i>
          )}
          
          {status === "error" && (
            <i className="fa-solid fa-circle-exclamation" style={{ fontSize: "48px", color: "var(--danger-color)", marginBottom: "16px" }}></i>
          )}
          
          <p style={{ color: "var(--text-secondary)" }}>{message}</p>
        </div>

        {status !== "loading" && (
          <button 
            className="auth-button primary" 
            onClick={() => navigate("/login")}
          >
            Go to Login
          </button>
        )}
      </div>
    </div>
  );
}
