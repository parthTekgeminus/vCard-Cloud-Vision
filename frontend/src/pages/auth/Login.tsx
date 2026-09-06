import { useState, useEffect, useRef } from "react";
import { useAuth } from "../../context/AuthContext";
import { useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import OTPInput from "../../components/OTPInput";

type Step = "phone_entry" | "otp_verify";

const OTP_SESSION_KEY = "bizscan_otp_challenge";

export function Login() {
  const { isAuthenticated, sendOtp, verifyOtp } = useAuth();
  const navigate = useNavigate();

  const [step, setStep] = useState<Step>("phone_entry");
  const [phone, setPhone] = useState("");
  const [fullName, setFullName] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [formattedPhone, setFormattedPhone] = useState("");

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [initialTimer, setInitialTimer] = useState<number>(60);
  const isVerifyingRef = useRef(false);

  // Auto-redirect if already logged in
  useEffect(() => {
    if (isAuthenticated) {
      navigate("/", { replace: true });
    }
  }, [isAuthenticated, navigate]);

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
          if (parsed.devOtp) setDevOtp(parsed.devOtp);
          // Calculate remaining cooldown timer from challenge timestamp
          const elapsed = Math.floor((Date.now() - parsed.timestamp) / 1000);
          setInitialTimer(Math.max(0, 60 - elapsed));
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
  const handleSendOtp = async (e?: React.FormEvent): Promise<boolean> => {
    if (e) e.preventDefault();
    setError(null);

    const cleanDigits = phone.replace(/\D/g, "");

    // ── Phone number validation ──
    if (!cleanDigits) {
      setError("Please enter your mobile number.");
      return false;
    }
    if (cleanDigits.length < 10) {
      setError("Mobile number is too short. Please enter a valid 10-digit number.");
      return false;
    }
    if (cleanDigits.length > 10) {
      setError("Mobile number is too long. Please enter exactly 10 digits (without country code).");
      return false;
    }
    if (!/^[6-9]/.test(cleanDigits)) {
      setError("Invalid mobile number. Indian numbers must start with 6, 7, 8, or 9.");
      return false;
    }
    if (/^(\d)\1{9}$/.test(cleanDigits)) {
      setError("Please enter a real mobile number.");
      return false;
    }

    // ── Connectivity check ──
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setError("You appear to be offline. Please check your internet connection and try again.");
      return false;
    }

    setIsLoading(true);
    try {
      const data = await sendOtp(cleanDigits, "+91");
      const fmtPhone = `+91 ${cleanDigits.slice(-10)}`;
      setChallengeId(data.challenge_id);
      setFormattedPhone(fmtPhone);
      if (data.dev_otp) setDevOtp(data.dev_otp);
      setInitialTimer(60);
      setStep("otp_verify");

      // Save to sessionStorage to survive refreshes
      sessionStorage.setItem(OTP_SESSION_KEY, JSON.stringify({
        challengeId: data.challenge_id,
        formattedPhone: fmtPhone,
        phone: cleanDigits,
        fullName: fullName.trim(),
        devOtp: data.dev_otp,
        timestamp: Date.now(),
      }));
      return true;
    } catch (err: any) {
      // Provide user-friendly error messages
      const msg = err.message || "";
      if (msg.includes("Failed to fetch") || msg.includes("NetworkError") || msg.includes("ERR_NETWORK")) {
        setError("Unable to reach server. Please check your internet connection and try again.");
      } else {
        setError(msg || "Failed to send WhatsApp OTP. Please try again.");
      }
      return false;
    } finally {
      setIsLoading(false);
    }
  };

  // ── Step 2: Verify OTP ──
  const handleVerifyOtp = async (otp: string) => {
    if (!challengeId || otp.length !== 6 || isVerifyingRef.current || isLoading) return;
    isVerifyingRef.current = true;
    setError(null);

    // ── Connectivity check ──
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setError("You appear to be offline. Please check your internet connection and try again.");
      return;
    }

    setIsLoading(true);

    try {
      await verifyOtp(challengeId, otp, fullName.trim() || undefined);
      // Clear OTP session storage upon successful login
      sessionStorage.removeItem(OTP_SESSION_KEY);
      // Seamlessly redirect to Dashboard upon success
      navigate("/", { replace: true });
    } catch (err: any) {
      const msg = err.message || "";
      if (msg.includes("Failed to fetch") || msg.includes("NetworkError") || msg.includes("ERR_NETWORK")) {
        setError("Unable to reach server. Please check your internet connection and try again.");
      } else if (msg.includes("expired")) {
        setError("This OTP has expired. Please request a new one.");
      } else {
        setError(msg || "Invalid or expired OTP. Please try again.");
      }
    } finally {
      isVerifyingRef.current = false;
      setIsLoading(false);
    }
  };

  const handleEditPhone = () => {
    sessionStorage.removeItem(OTP_SESSION_KEY);
    setStep("phone_entry");
    setError(null);
  };

  return (
    <div className="auth-page">
      {/* Main Container */}
      <div className="auth-container">
        {/* Header & Single-Row Unified Logos */}
        <motion.div
          className="auth-header"
          initial={{ opacity: 0, y: -16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: "easeOut" }}
        >
          <div className="auth-logos-row">
            {/* BizScan Brand */}
            <div className="auth-brand-badge">
              <img
                src={`${import.meta.env.BASE_URL}vcard-logo.svg`}
                alt="BizScan"
                className="auth-brand-icon"
                onError={(e) => {
                  (e.currentTarget as HTMLElement).style.display = "none";
                }}
              />
              <span className="auth-brand-title">BizScan</span>
            </div>

            <div className="auth-logos-divider" />

            {/* Partner Organization Logos */}
            <div className="auth-partner-logos-group">
              <img src={`${import.meta.env.BASE_URL}jsgif.png`} alt="JSGIF" className="auth-partner-logo" />
              <div className="auth-logos-divider" style={{ height: "16px" }} />
              <img src={`${import.meta.env.BASE_URL}jsgbnf.png`} alt="JSGBNF" className="auth-partner-logo" />
            </div>
          </div>
        </motion.div>

        <AnimatePresence mode="wait">
          {step === "phone_entry" ? (
            /* ── STEP 1: Phone Entry ── */
            <motion.div
              key="step1"
              initial={{ opacity: 0, x: -16 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 16 }}
              transition={{ duration: 0.28, ease: "easeOut" }}
            >
              <div style={{ textAlign: "center", marginBottom: "24px" }}>
                <h1 className="auth-heading">
                  Sign In to BizScan
                </h1>
                <p className="auth-subheading">
                  Instant AI extraction for your business cards
                </p>
              </div>

              {/* Error banner */}
              {error && (
                <motion.div
                  className="auth-error-banner"
                  initial={{ opacity: 0, y: -8 }}
                  animate={{ opacity: 1, y: 0 }}
                >
                  <i className="fa-solid fa-circle-exclamation" style={{ fontSize: "1.1rem" }} />
                  <span>{error}</span>
                </motion.div>
              )}

              <form onSubmit={handleSendOtp} className="auth-form">
                {/* Full Name Field (Optional) */}
                <div className="auth-field">
                  <label className="auth-label">
                    <span>Full Name</span>
                    <span className="auth-label-badge">Optional</span>
                  </label>
                  <div className="auth-input-wrapper">
                    <i className="fa-regular fa-user auth-input-icon" />
                    <input
                      type="text"
                      className="auth-input"
                      placeholder="e.g. Rahul Jain"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                    />
                  </div>
                </div>

                {/* WhatsApp Mobile Number Field */}
                <div className="auth-field">
                  <label className="auth-label">
                    <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>WhatsApp Mobile Number</span>
                  </label>
                  <div className="auth-input-wrapper">
                    <div className="auth-phone-prefix">
                      <i className="fa-brands fa-whatsapp" style={{ color: "#25D366", fontSize: "1.2rem" }} />
                      <span>IN</span>
                      <span>+91</span>
                    </div>
                    <input
                      type="tel"
                      className="auth-phone-input"
                      placeholder="98765 43210"
                      pattern="[6-9][0-9]{9}"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      maxLength={14}
                      required
                      autoFocus
                    />
                  </div>
                </div>

                {/* Primary CTA Button with interactive hover physics */}
                <motion.button
                  className="auth-submit-btn"
                  whileHover={!isLoading && phone.trim().length >= 10 ? { scale: 1.015, y: -2 } : {}}
                  whileTap={!isLoading && phone.trim().length >= 10 ? { scale: 0.98, y: 1 } : {}}
                  type="submit"
                  disabled={isLoading || phone.replace(/\D/g, "").length < 10}
                >
                  {isLoading ? (
                    <div className="spinner" style={{
                      width: "20px", height: "20px", borderColor: "rgba(255,255,255,0.3)", borderTopColor: "#fff"

                    }} />
                  ) : (
                    <>
                      <span>Continue</span>
                      <i className="fa-solid fa-arrow-right" style={{ fontSize: "0.9rem", marginLeft: "4px" }} />
                    </>
                  )}
                </motion.button>
              </form>

              {/* Trust Footer */}
              <div className="auth-trust-footer">
                <div className="auth-features-row flex justify-evenly w-100">
                  <span className="auth-feature-pill">
                    <i className="fa-solid fa-bolt" style={{ color: "#7C3AED" }} />
                    AI Card OCR
                  </span>
                  <span className="auth-feature-pill">
                    <i className="fa-solid fa-shield" style={{ color: "#7C3AED" }} />
                    Secure Auto-Sync
                  </span>
                  <span className="auth-feature-pill">
                    <i className="fa-solid fa-address-book" style={{ color: "#7C3AED" }} />
                    BizScan Export
                  </span>
                </div>
              </div>
            </motion.div>
          ) : (
            /* ── STEP 2: WhatsApp OTP Verification ── */
            <motion.div
              key="step2"
              initial={{ opacity: 0, x: 16 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -16 }}
              transition={{ duration: 0.28, ease: "easeOut" }}
            >
              <div style={{ textAlign: "center", marginBottom: "28px" }}>
                {/* Verified Avatar */}
                <motion.div
                  className="auth-verify-avatar"
                  initial={{ scale: 0.8, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ delay: 0.15, type: "spring", stiffness: 300, damping: 20 }}
                >
                  <i className="fa-brands fa-whatsapp" />
                </motion.div>

                <h1 className="auth-heading">
                  Verify WhatsApp OTP
                </h1>
                <p className="auth-subheading">
                  We've sent a 6-digit verification code to <strong style={{ color: "#0f172a" }}>{formattedPhone}</strong>
                </p>

                {/* Edit Phone Number Pill */}
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "8px" }}>
                  <button
                    type="button"
                    className="auth-edit-btn"
                    onClick={handleEditPhone}
                  >
                    <i className="fa-solid fa-pen-to-square" style={{ fontSize: "0.8rem" }} />
                    <span>Change Number</span>
                  </button>

                  {devOtp && (
                    <div
                      style={{
                        background: "#fef3c7",
                        border: "1px dashed #f59e0b",
                        borderRadius: "10px",
                        padding: "6px 14px",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "6px",
                        fontSize: "0.82rem",
                        color: "#92400e",
                      }}
                    >
                      <i className="fa-solid fa-code" />
                      <span>Local Dev Code: <strong style={{ letterSpacing: "1.5px" }}>{devOtp}</strong></span>
                    </div>
                  )}
                </div>
              </div>

              {/* 6-box OTP Input */}
              <OTPInput
                length={6}
                isLoading={isLoading}
                error={error}
                initialTimer={initialTimer}
                onComplete={handleVerifyOtp}
                onResend={() => handleSendOtp()}
              />

              {/* Loading Indicator during Verification */}
              <AnimatePresence>
                {isLoading && (
                  <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "10px",
                      marginTop: "24px",
                      color: "#16a34a",
                      fontSize: "0.92rem",
                      fontWeight: 600
                    }}
                  >
                    <div className="spinner" style={{ width: "18px", height: "18px", borderColor: "rgba(22,163,74,0.2)", borderTopColor: "#16a34a" }} />
                    Verifying OTP & Logging in...
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      {/* Version Footer — Centered at bottom of screen */}
      <footer
        className="auth-version-footer"
        style={{
          marginTop: "auto",
          paddingTop: "24px",
          paddingBottom: "8px",
          textAlign: "center",
          width: "100%",
        }}
      >
        <span style={{ fontSize: "0.75rem", color: "#9ca3af", letterSpacing: "0.025em" }}>
          Version: 1.0.1
        </span>
      </footer>
    </div>
  );
}

export default Login;

