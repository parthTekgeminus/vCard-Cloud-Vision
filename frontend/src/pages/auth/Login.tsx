import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { parsePhoneNumberFromString } from "libphonenumber-js";
import {
  LockKeyhole,
  ArrowRight,
  MessageCircle,
  Phone,
  ScanLine,
  ShieldCheck,
  Check,
  LoaderCircle,
  RotateCw,
  ArrowLeft,
  IdCard,
} from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { Brand, Partners } from "@/components/AppShell";
import { useAuth } from "@/context/AuthContext";

const OTP_LENGTH = 6;
const OTP_RESEND_SECONDS = 30;
const OTP_SESSION_KEY = "bizscan_otp_challenge";

function normalizePhone(input: string): string | null {
  const parsed = parsePhoneNumberFromString(input.trim(), "IN");
  return parsed?.isValid() ? parsed.number : null;
}

export function Login({ signup = false }: { signup?: boolean }) {
  const { isAuthenticated, sendOtp, verifyOtp } = useAuth();
  const navigate = useNavigate();

  const [step, setStep] = useState<"phone" | "code">("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (isAuthenticated) {
      navigate("/", { replace: true });
    }
  }, [isAuthenticated, navigate]);

  // Restore any ongoing OTP challenge after refresh or mobile app switching
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(OTP_SESSION_KEY);
      if (!saved) return;
      const parsed = JSON.parse(saved) as {
        challengeId?: string;
        phone?: string;
        notice?: string;
        timestamp?: number;
      };
      if (parsed.challengeId && parsed.timestamp && Date.now() - parsed.timestamp < 300_000) {
        setChallengeId(parsed.challengeId);
        setPhone(parsed.phone || "");
        setNotice(parsed.notice || `We sent a ${OTP_LENGTH}-digit code to ${parsed.phone} on WhatsApp.`);
        const elapsed = Math.floor((Date.now() - parsed.timestamp) / 1000);
        setWait(Math.max(0, OTP_RESEND_SECONDS - elapsed));
        setStep("code");
      } else {
        sessionStorage.removeItem(OTP_SESSION_KEY);
      }
    } catch {
      sessionStorage.removeItem(OTP_SESSION_KEY);
    }
  }, []);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  useEffect(() => {
    const onPopState = () => {
      if (step === "code") {
        sessionStorage.removeItem(OTP_SESSION_KEY);
        setStep("phone");
        setError("");
        setNotice("");
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [step]);

  async function requestCode() {
    setError("");
    setNotice("");
    const normalized = normalizePhone(phone);
    if (!normalized) {
      setError("Enter a valid phone number with its country code.");
      return;
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setError("You appear to be offline. Please check your connection and try again.");
      return;
    }

    setBusy(true);
    try {
      const data = await sendOtp(normalized, "+91");
      const statusMsg =
        data.is_dev && data.dev_otp
          ? `Development mode active. Use OTP: ${data.dev_otp}`
          : `We sent a ${OTP_LENGTH}-digit code to ${normalized} on WhatsApp.`;
      setChallengeId(data.challenge_id);
      setPhone(normalized);
      setCode("");
      setStep("code");
      setWait(OTP_RESEND_SECONDS);
      setNotice(statusMsg);

      sessionStorage.setItem(
        OTP_SESSION_KEY,
        JSON.stringify({
          challengeId: data.challenge_id,
          phone: normalized,
          notice: statusMsg,
          timestamp: Date.now(),
        }),
      );
      try {
        window.history.pushState({ authStep: "code" }, "");
      } catch {}
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "We couldn't send the code. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (step === "phone") {
      await requestCode();
      return;
    }
    if (!challengeId || code.length !== OTP_LENGTH) {
      setError(`Enter the ${OTP_LENGTH}-digit code from WhatsApp.`);
      return;
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setError("You appear to be offline. Please check your connection and try again.");
      return;
    }

    setError("");
    setBusy(true);
    try {
      await verifyOtp(challengeId, code);
      sessionStorage.removeItem(OTP_SESSION_KEY);
      navigate("/", { replace: true });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "We couldn't sign you in. Please ask for a new code.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <MotionConfig reducedMotion="user">
      <main className="auth-page">
        <aside className="auth-aside">
          <span className="accent-bars" aria-hidden="true">
            <motion.span
              className="bar-blue"
              initial={{ scaleY: 0 }}
              animate={{ scaleY: 1 }}
              transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
            />
            <motion.span
              className="bar-red"
              initial={{ scaleY: 0 }}
              animate={{ scaleY: 1 }}
              transition={{ duration: 0.6, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
            />
          </span>
          <Brand />
          <div className="auth-aside-body">
            <motion.div
              className="auth-card-scene"
              aria-hidden="true"
              initial={{ opacity: 0, y: 28, rotate: -8 }}
              animate={{ opacity: 1, y: 0, rotate: -4 }}
              transition={{ duration: 0.8 }}
            >
              <div className="auth-sample-card">
                <div className="auth-sample-top">
                  <IdCard />
                  <span>BizScan</span>
                  <ScanLine />
                </div>
                <div className="auth-sample-name">Your next connection.</div>
                <div className="auth-sample-lines">
                  <span />
                  <span />
                  <span />
                </div>
                <div className="auth-sample-bottom">
                  <span>BUSINESS CONNECTIONS</span>
                  <ShieldCheck />
                </div>
              </div>
              <motion.span
                className="auth-card-seal"
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                transition={{ type: "spring", delay: 0.5 }}
              >
                <Check />
              </motion.span>
            </motion.div>
            <h2>
              Great connections.
              <br />
              <span>All in one place.</span>
            </h2>
          </div>
          <div className="auth-aside-foot">
            <LockKeyhole /> Your connections. Your space.
          </div>
        </aside>

        <div className="auth-main">
          <motion.div
            className="auth-content"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="auth-brand">
              <Brand />
            </div>
            <div className="auth-partners">
              <Partners />
            </div>
            <ol className="auth-steps" aria-label="Sign-in progress">
              <li
                className={step === "phone" ? "current" : "complete"}
                aria-current={step === "phone" ? "step" : undefined}
              >
                <span>{step === "code" ? <Check /> : "1"}</span>Phone number
              </li>
              <li className={step === "code" ? "current" : ""} aria-current={step === "code" ? "step" : undefined}>
                <span>2</span>Verification
              </li>
            </ol>

            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={`${step}-${signup}`}
                className="auth-intro"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.18 }}
              >
                <span className="auth-step-icon">
                  {step === "phone" ? <MessageCircle /> : <ShieldCheck />}
                </span>
                <h1>
                  {step === "phone"
                    ? signup
                      ? "Join BizScan"
                      : "Welcome to BizScan"
                    : "Check your WhatsApp"}
                </h1>
                <p className="muted">
                  {step === "phone"
                    ? "We'll send a one-time code to your WhatsApp."
                    : `Enter the ${OTP_LENGTH}-digit code for ${phone}.`}
                </p>
              </motion.div>
            </AnimatePresence>

            <form className="auth-form" onSubmit={submit} aria-busy={busy}>
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={step}
                  initial={{ opacity: 0, x: 18 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -18 }}
                  transition={{ duration: 0.22 }}
                >
                  {step === "phone" ? (
                    <div className="field">
                      <label htmlFor="phone">WhatsApp number</label>
                      <div className="input-icon">
                        <Phone />
                        <input
                          id="phone"
                          type="tel"
                          inputMode="tel"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="+91 98765 43210"
                          required
                          maxLength={30}
                          autoComplete="tel"
                          disabled={busy}
                          aria-invalid={!!error}
                          aria-describedby={error ? "auth-error" : undefined}
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="field">
                      <label htmlFor="otp">Verification code</label>
                      <InputOTP
                        id="otp"
                        containerClassName="auth-otp"
                        maxLength={OTP_LENGTH}
                        pattern="^[0-9]*$"
                        value={code}
                        onChange={setCode}
                        disabled={busy}
                        aria-invalid={!!error}
                        aria-describedby={error ? "auth-error" : undefined}
                        required
                        autoFocus
                        autoComplete="one-time-code"
                      >
                        <InputOTPGroup className="auth-otp-group">
                          {Array.from({ length: OTP_LENGTH }, (_, index) => (
                            <InputOTPSlot key={index} index={index} className="auth-otp-slot" />
                          ))}
                        </InputOTPGroup>
                      </InputOTP>
                    </div>
                  )}
                </motion.div>
              </AnimatePresence>

              {error && (
                <p className="error-notice" role="alert" id="auth-error">
                  {error}
                </p>
              )}
              {notice && !error && (
                <p className="info-notice" role="status">
                  <MessageCircle className="inline size-4 mr-2" />
                  {notice}
                </p>
              )}

              <Button type="submit" className="auth-submit" disabled={busy}>
                {busy && <LoaderCircle className="auth-busy-icon" />}
                {busy
                  ? "Please wait…"
                  : step === "phone"
                    ? "Send Code on WhatsApp"
                    : "Verify & Sign In"}
                {!busy && <ArrowRight />}
              </Button>
            </form>

            {step === "code" && (
              <div className="auth-footer">
                <Button
                  type="button"
                  variant="link"
                  disabled={busy || wait > 0}
                  onClick={requestCode}
                >
                  <RotateCw />
                  {wait > 0 ? `Resend code in ${wait}s` : "Resend code"}
                </Button>
                <br />
                <Button
                  type="button"
                  variant="link"
                  disabled={busy}
                  onClick={() => {
                    sessionStorage.removeItem(OTP_SESSION_KEY);
                    setStep("phone");
                    setError("");
                    setNotice("");
                  }}
                >
                  <ArrowLeft />
                  Use a different number
                </Button>
              </div>
            )}

            {step === "phone" && (
              <p className="auth-switch">
                {signup ? "Already have an account?" : "New to BizScan?"}{" "}
                <Link to={signup ? "/login" : "/signup"}>
                  {signup ? "Sign in" : "Get started"}
                  <ArrowRight />
                </Link>
              </p>
            )}

            <div className="secure-note">
              <LockKeyhole />
              Secure access to your business cards
            </div>
          </motion.div>
        </div>
      </main>
    </MotionConfig>
  );
}

export default Login;
