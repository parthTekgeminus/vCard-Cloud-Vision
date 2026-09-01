import { useState, useEffect } from "react";
import { useAuth } from "../../context/AuthContext";
import { useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import OTPInput from "../../components/OTPInput";

type Step = "phone_entry" | "otp_verify";

const OTP_SESSION_KEY = "bizscan_otp_challenge";

export function Login() {
  const { sendOtp, verifyOtp } = useAuth();
  const navigate = useNavigate();

  const [step, setStep] = useState<Step>("phone_entry");
  const [phone, setPhone] = useState("");
  const [fullName, setFullName] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [formattedPhone, setFormattedPhone] = useState("");
  
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Restore any ongoing OTP challenge on mount (protects against browser refresh or app switching)
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(OTP_SESSION_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        // Challenge is valid for 5 minutes (300,000 ms)
        if (parsed.challengeId && parsed.timestamp && (Date.now() - parsed.timestamp < 300000)) {
          setChallengeId(parsed.challengeId);
          setFormattedPhone(parsed.formattedPhone || "");
          setPhone(parsed.phone || "");
          if (parsed.fullName) setFullName(parsed.fullName);
          setStep("otp_verify");
        } else {
          sessionStorage.removeItem(OTP_SESSION_KEY);
        }
      }
    } catch {
      sessionStorage.removeItem(OTP_SESSION_KEY);
    }
  }, []);

  // ── Step 1: Request WhatsApp OTP ──
  const handleSendOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setError(null);

    const cleanDigits = phone.replace(/\D/g, "");
    if (!cleanDigits || cleanDigits.length < 10) {
      setError("Please enter a valid 10-digit mobile number.");
      return;
    }

    setIsLoading(true);
    try {
      const data = await sendOtp(cleanDigits, "+91");
      const fmtPhone = `+91 ${cleanDigits.slice(-10)}`;
      setChallengeId(data.challenge_id);
      setFormattedPhone(fmtPhone);
      setStep("otp_verify");

      // Save to sessionStorage to survive refreshes
      sessionStorage.setItem(OTP_SESSION_KEY, JSON.stringify({
        challengeId: data.challenge_id,
        formattedPhone: fmtPhone,
        phone: cleanDigits,
        fullName: fullName.trim(),
        timestamp: Date.now(),
      }));
    } catch (err: any) {
      setError(err.message || "Failed to send WhatsApp OTP. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  // ── Step 2: Verify OTP ──
  const handleVerifyOtp = async (otp: string) => {
    if (!challengeId || otp.length !== 6) return;
    setError(null);
    setIsLoading(true);

    try {
      await verifyOtp(challengeId, otp, fullName.trim() || undefined);
      // Clear OTP session storage upon successful login
      sessionStorage.removeItem(OTP_SESSION_KEY);
      // Seamlessly redirect to Dashboard upon success
      navigate("/", { replace: true });
    } catch (err: any) {
      setError(err.message || "Invalid or expired OTP. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleEditPhone = () => {
    sessionStorage.removeItem(OTP_SESSION_KEY);
    setStep("phone_entry");
    setError(null);
  };

  return (
    <div style={{
      minHeight: "100vh",
      background: "linear-gradient(180deg, #fbfbfe 0%, #f4f4f8 100%)",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      padding: "24px 16px",
      fontFamily: "var(--font-sans, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif)",
    }}>
      {/* Container Card */}
      <motion.div
        initial={{ opacity: 0, y: 15 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35 }}
        style={{
          width: "100%",
          maxWidth: "420px",
          background: "#ffffff",
          borderRadius: "28px",
          padding: "36px 28px",
          boxShadow: "0 12px 40px rgba(0, 0, 0, 0.06)",
          border: "1px solid rgba(0, 0, 0, 0.05)",
        }}
      >
        {/* Logos Header */}
        <div style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: "12px",
          marginBottom: "28px",
        }}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", fontWeight: 800, fontSize: "1.35rem", color: "#111827", letterSpacing: "-0.02em" }}>
            <i className="fa-solid fa-id-card" style={{ color: "#facc15", fontSize: "1.4rem" }}></i>
            BizScan
          </div>
          <div style={{ width: "1px", height: "24px", background: "#e5e7eb" }}></div>
          <img src={`${import.meta.env.BASE_URL}jsgif.png`} alt="JSGIF" style={{ height: "30px", objectFit: "contain" }} />
          <div style={{ width: "1px", height: "24px", background: "#e5e7eb" }}></div>
          <img src={`${import.meta.env.BASE_URL}jsgbnf.png`} alt="JSGBNF" style={{ height: "30px", objectFit: "contain" }} />
        </div>

        <AnimatePresence mode="wait">
          {step === "phone_entry" ? (
            /* ── STEP 1: Phone Entry ── */
            <motion.div
              key="step1"
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 20 }}
              transition={{ duration: 0.25 }}
            >
              <div style={{ textAlign: "center", marginBottom: "24px" }}>
                <h1 style={{ fontSize: "1.5rem", fontWeight: 800, color: "#111827", marginBottom: "6px", letterSpacing: "-0.02em" }}>
                  One-Time Sign In
                </h1>
                <p style={{ fontSize: "0.875rem", color: "#6b7280", margin: 0, lineHeight: 1.45 }}>
                  Enter your mobile number to receive a verification OTP on WhatsApp.
                </p>
              </div>

              {error && (
                <div style={{
                  background: "rgba(239, 68, 68, 0.08)",
                  border: "1px solid rgba(239, 68, 68, 0.2)",
                  color: "#dc2626",
                  padding: "10px 14px",
                  borderRadius: "12px",
                  fontSize: "0.85rem",
                  fontWeight: 600,
                  marginBottom: "18px",
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                }}>
                  <i className="fa-solid fa-circle-exclamation" />
                  {error}
                </div>
              )}

              <form onSubmit={handleSendOtp} style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
                {/* Full Name (Optional) */}
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#374151", marginBottom: "6px", textTransform: "uppercase", letterSpacing: "0.04em" }}>
                    Your Name <span style={{ color: "#9ca3af", fontWeight: 500 }}>(Optional)</span>
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Rahul Jain"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    style={{
                      width: "100%",
                      padding: "12px 14px",
                      borderRadius: "12px",
                      border: "1.5px solid #e5e7eb",
                      background: "#f9fafb",
                      fontSize: "0.95rem",
                      color: "#111827",
                      outline: "none",
                      boxSizing: "border-box",
                      transition: "border-color 0.2s",
                    }}
                  />
                </div>

                {/* Phone Number with +91 Prefix */}
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#374151", marginBottom: "6px", textTransform: "uppercase", letterSpacing: "0.04em" }}>
                    WhatsApp Mobile Number
                  </label>
                  <div style={{
                    display: "flex",
                    alignItems: "center",
                    border: "1.5px solid #e5e7eb",
                    borderRadius: "12px",
                    background: "#f9fafb",
                    overflow: "hidden",
                    transition: "border-color 0.2s",
                  }}>
                    <div style={{
                      padding: "12px 12px",
                      background: "#f3f4f6",
                      color: "#374151",
                      fontWeight: 700,
                      fontSize: "0.95rem",
                      borderRight: "1px solid #e5e7eb",
                      display: "flex",
                      alignItems: "center",
                      gap: "6px",
                    }}>
                      <span>🇮🇳</span>
                      <span>+91</span>
                    </div>
                    <input
                      type="tel"
                      placeholder="98765 43210"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      maxLength={14}
                      required
                      autoFocus
                      style={{
                        flex: 1,
                        padding: "12px 14px",
                        border: "none",
                        background: "transparent",
                        fontSize: "1.05rem",
                        fontWeight: 600,
                        letterSpacing: "0.03em",
                        color: "#111827",
                        outline: "none",
                        boxSizing: "border-box",
                      }}
                    />
                  </div>
                </div>

                {/* Submit Button */}
                <button
                  type="submit"
                  disabled={isLoading || !phone.trim()}
                  style={{
                    width: "100%",
                    padding: "14px",
                    borderRadius: "14px",
                    border: "none",
                    background: "linear-gradient(135deg, #25D366 0%, #128C7E 100%)",
                    color: "#ffffff",
                    fontSize: "1rem",
                    fontWeight: 700,
                    cursor: isLoading ? "not-allowed" : "pointer",
                    boxShadow: "0 6px 20px rgba(37, 211, 102, 0.35)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: "10px",
                    marginTop: "8px",
                    transition: "transform 0.15s, box-shadow 0.15s",
                    opacity: isLoading ? 0.7 : 1,
                  }}
                >
                  {isLoading ? (
                    <div className="spinner" style={{ width: "20px", height: "20px", borderColor: "rgba(255,255,255,0.3)", borderTopColor: "#fff" }} />
                  ) : (
                    <>
                      <i className="fa-brands fa-whatsapp" style={{ fontSize: "1.25rem" }} />
                      Get OTP on WhatsApp
                    </>
                  )}
                </button>
              </form>

              {/* One-time Login Note */}
              <div style={{
                marginTop: "24px",
                padding: "12px 14px",
                background: "rgba(124, 58, 237, 0.06)",
                borderRadius: "14px",
                border: "1px solid rgba(124, 58, 237, 0.12)",
                display: "flex",
                alignItems: "flex-start",
                gap: "10px",
              }}>
                <i className="fa-solid fa-shield-halved" style={{ color: "#7c3aed", marginTop: "2px", fontSize: "0.95rem" }} />
                <p style={{ margin: 0, fontSize: "0.78rem", color: "#4b5563", lineHeight: 1.4 }}>
                  <strong style={{ color: "#111827" }}>Permanent Sign-In:</strong> Once verified, your device stays logged in automatically so you won't be asked again.
                </p>
              </div>
            </motion.div>
          ) : (
            /* ── STEP 2: WhatsApp OTP Verification ── */
            <motion.div
              key="step2"
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              transition={{ duration: 0.25 }}
            >
              <div style={{ textAlign: "center", marginBottom: "22px" }}>
                <div style={{
                  width: "52px",
                  height: "52px",
                  borderRadius: "50%",
                  background: "rgba(37, 211, 102, 0.12)",
                  color: "#25D366",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  margin: "0 auto 12px",
                  fontSize: "1.5rem",
                }}>
                  <i className="fa-brands fa-whatsapp" />
                </div>
                <h1 style={{ fontSize: "1.45rem", fontWeight: 800, color: "#111827", marginBottom: "6px" }}>
                  Verify OTP
                </h1>
                <p style={{ fontSize: "0.85rem", color: "#6b7280", margin: 0 }}>
                  Enter the 6-digit code sent to{" "}
                  <strong style={{ color: "#111827" }}>{formattedPhone}</strong>
                </p>
                <button
                  type="button"
                  onClick={handleEditPhone}
                  style={{
                    background: "none",
                    border: "none",
                    color: "#7c3aed",
                    fontSize: "0.8rem",
                    fontWeight: 700,
                    cursor: "pointer",
                    marginTop: "4px",
                    padding: 0,
                  }}
                >
                  ✏️ Edit Phone Number
                </button>
              </div>

              {/* 6-box OTP Input */}
              <OTPInput
                length={6}
                isLoading={isLoading}
                error={error}
                onComplete={handleVerifyOtp}
                onResend={() => handleSendOtp()}
              />

              {/* Loading Indicator when verifying */}
              {isLoading && (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: "8px", marginTop: "16px", color: "#7c3aed", fontSize: "0.85rem", fontWeight: 600 }}>
                  <div className="spinner" style={{ width: "16px", height: "16px" }} />
                  Verifying code & logging in...
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}

export default Login;
