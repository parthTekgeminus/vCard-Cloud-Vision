import { useState, useEffect, useRef } from "react";
import { useAuth } from "../../context/AuthContext";
import { useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import OTPInput from "../../components/OTPInput";

type Step = "phone_entry" | "otp_verify" | "name_entry";

const OTP_SESSION_KEY = "bizscan_otp_challenge";

export function Login() {
  const { isAuthenticated, sendOtp, verifyOtp, updateProfile } = useAuth();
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

  // Auto-redirect on initial load if already logged in
  useEffect(() => {
    if (isAuthenticated && step === "phone_entry") {
      navigate("/", { replace: true });
    }
  }, [isAuthenticated, step, navigate]);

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
          if (parsed.devOtp) setDevOtp(parsed.devOtp);
          // Calculate remaining cooldown timer from challenge timestamp
          const elapsed = Math.floor((Date.now() - parsed.timestamp) / 1000);
          setInitialTimer(Math.max(0, 60 - elapsed));
          setStep("otp_verify");
          try {
            window.history.pushState({ authStep: "otp_verify" }, "");
          } catch {}
        } else {
          sessionStorage.removeItem(OTP_SESSION_KEY);
        }
      }
    } catch {
      sessionStorage.removeItem(OTP_SESSION_KEY);
    }
  }, []);

  // ── Browser & Hardware Back Button Navigation ──
  useEffect(() => {
    const handlePopState = () => {
      if (step === "otp_verify") {
        sessionStorage.removeItem(OTP_SESSION_KEY);
        setStep("phone_entry");
        setError(null);
      }
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [step]);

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
      try {
        window.history.pushState({ authStep: "otp_verify" }, "");
      } catch {}

      // Save to sessionStorage to survive refreshes
      sessionStorage.setItem(OTP_SESSION_KEY, JSON.stringify({
        challengeId: data.challenge_id,
        formattedPhone: fmtPhone,
        phone: cleanDigits,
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
      const res = await verifyOtp(challengeId, otp);
      // Clear OTP session storage upon successful login
      sessionStorage.removeItem(OTP_SESSION_KEY);

      // Check if user is new or hasn't configured a custom name yet
      const existingName = res.user?.full_name?.trim();
      const isPlaceholder = !existingName || /^User \d{4}$/i.test(existingName);
      if (res.is_new_user || isPlaceholder) {
        setStep("name_entry");
      } else {
        navigate("/", { replace: true });
      }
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

  // ── Step 3: Save Full Name ──
  const handleSaveName = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = fullName.trim();
    if (!trimmed) {
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      await updateProfile(trimmed);
      navigate("/", { replace: true });
    } catch (err: any) {
      setError(err.message || "Failed to update profile name.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleSkipName = () => {
    navigate("/", { replace: true });
  };

  const handleBackToSignIn = () => {
    sessionStorage.removeItem(OTP_SESSION_KEY);
    setError(null);
    if (window.history.state?.authStep === "otp_verify") {
      window.history.back();
    } else {
      setStep("phone_entry");
    }
  };

  const handleEditPhone = () => {
    handleBackToSignIn();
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
              <img src={`${import.meta.env.BASE_URL}Tekgeminus Logo.svg`} alt="TEKGEMINUS" className="auth-partner-logo auth-partner-logo-tekgeminus" />
              <div className="auth-logos-divider" style={{ height: "16px", background: "rgba(15, 23, 42, 0.14)" }} />
              <img src={`${import.meta.env.BASE_URL}LMIA-logo.png`} alt="LMIA" className="auth-partner-logo auth-partner-logo-lmia" />
            </div>
          </div>
        </motion.div>

        <AnimatePresence mode="wait">
          {step === "phone_entry" ? (
            /* ── STEP 1: Phone Entry (No Name) ── */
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
                      maxLength={10}
                      required
                      autoFocus
                    />
                  </div>
                </div>

                {/* Primary CTA Button */}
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
                    <i className="fa-solid fa-bolt" style={{ color: "var(--accent, #4f4bc4)" }} />
                    AI Card OCR
                  </span>
                  <span className="auth-feature-pill">
                    <i className="fa-solid fa-shield" style={{ color: "var(--accent-secondary, #a2333a)" }} />
                    Secure Auto-Sync
                  </span>
                  <span className="auth-feature-pill">
                    <i className="fa-solid fa-address-book" style={{ color: "var(--accent, #4f4bc4)" }} />
                    BizScan Export
                  </span>
                </div>
              </div>
            </motion.div>
          ) : step === "otp_verify" ? (
            /* ── STEP 2: WhatsApp OTP Verification ── */
            <motion.div
              key="step2"
              initial={{ opacity: 0, x: 16 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -16 }}
              transition={{ duration: 0.28, ease: "easeOut" }}
            >
              {/* Back to Sign In Navigation */}
              <div style={{ display: "flex", alignItems: "center", marginBottom: "16px" }}>
                <button
                  type="button"
                  className="auth-back-btn"
                  onClick={handleBackToSignIn}
                  aria-label="Back to Sign In"
                >
                  <i className="fa-solid fa-arrow-left" />
                  <span>Back</span>
                </button>
              </div>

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
          ) : (
            /* ── STEP 3: Name Entry (After OTP verified) ── */
            <motion.div
              key="step3"
              initial={{ opacity: 0, x: 16 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -16 }}
              transition={{ duration: 0.28, ease: "easeOut" }}
            >
              <div style={{ textAlign: "center", marginBottom: "24px" }}>
                <motion.div
                  className="auth-verify-avatar"
                  style={{ background: "var(--accent-surface, rgba(79, 75, 196, 0.12))", color: "var(--accent, #4f4bc4)" }}
                  initial={{ scale: 0.8, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ delay: 0.1, type: "spring", stiffness: 300, damping: 20 }}
                >
                  <i className="fa-regular fa-user" />
                </motion.div>

                <h1 className="auth-heading">
                  What's your full name?
                </h1>
                <p className="auth-subheading">
                  Let us know what to call you on BizScan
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

              <form onSubmit={handleSaveName} className="auth-form">
                <div className="auth-field">
                  <label className="auth-label">
                    <span>Full Name</span>
                  </label>
                  <div className="auth-input-wrapper">
                    <i className="fa-regular fa-user auth-input-icon" />
                    <input
                      type="text"
                      className="auth-input"
                      placeholder="e.g. Rahul Jain"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      autoFocus
                    />
                  </div>
                </div>

                <motion.button
                  className="auth-submit-btn"
                  whileHover={!isLoading && fullName.trim() ? { scale: 1.015, y: -2 } : {}}
                  whileTap={!isLoading && fullName.trim() ? { scale: 0.98, y: 1 } : {}}
                  type="submit"
                  disabled={isLoading || !fullName.trim()}
                  style={!fullName.trim() ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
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

                <button
                  type="button"
                  onClick={handleSkipName}
                  style={{
                    background: "none",
                    border: "none",
                    color: "#6b7280",
                    fontSize: "0.88rem",
                    fontWeight: 600,
                    cursor: "pointer",
                    padding: "10px",
                    marginTop: "6px",
                    textAlign: "center",
                    width: "100%",
                    transition: "color 0.2s ease"
                  }}
                  onMouseOver={(e) => (e.currentTarget.style.color = "#111827")}
                  onMouseOut={(e) => (e.currentTarget.style.color = "#6b7280")}
                >
                  Skip for now
                </button>
              </form>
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
          Version: 1.0.1 · LMIA by TekGeminus
        </span>
      </footer>
    </div>
  );
}

export default Login;
