import React, { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";

interface OTPInputProps {
  length?: number;
  onComplete: (otp: string) => void;
  onResend: () => Promise<boolean | void> | void;
  error?: string | null;
  isLoading?: boolean;
  initialTimer?: number;
}

export default function OTPInput({
  length = 6,
  onComplete,
  onResend,
  error = null,
  isLoading = false,
  initialTimer = 60,
}: OTPInputProps) {
  const [otp, setOtp] = useState<string[]>(Array(length).fill(""));
  const [timer, setTimer] = useState<number>(initialTimer);
  const [isResending, setIsResending] = useState<boolean>(false);
  const inputsRef = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    // Focus first input on mount
    inputsRef.current[0]?.focus();
  }, []);

  // Sync initialTimer if restored from sessionStorage
  useEffect(() => {
    if (initialTimer !== undefined) {
      setTimer(initialTimer);
    }
  }, [initialTimer]);

  // Clear OTP boxes on verification error so user can retype immediately
  useEffect(() => {
    if (error) {
      setOtp(Array(length).fill(""));
      inputsRef.current[0]?.focus();
    }
  }, [error, length]);

  // Countdown timer
  useEffect(() => {
    if (timer <= 0) return;
    const interval = setInterval(() => {
      setTimer((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(interval);
  }, [timer]);

  const handleChange = (index: number, value: string) => {
    if (isLoading) return;
    const cleanValue = value.replace(/\D/g, "");

    // 1. Cleared
    if (!cleanValue) {
      const newOtp = [...otp];
      newOtp[index] = "";
      setOtp(newOtp);
      return;
    }

    // 2. Single digit typed into an already filled box: replace with the newly typed character
    if (cleanValue.length === 2) {
      const nextChar = cleanValue.slice(-1);
      const newOtp = [...otp];
      newOtp[index] = nextChar;
      setOtp(newOtp);
      if (index < length - 1) {
        inputsRef.current[index + 1]?.focus();
        inputsRef.current[index + 1]?.select();
      }
      if (newOtp.every((digit) => digit !== "")) {
        onComplete(newOtp.join(""));
      }
      return;
    }

    // 3. Multi-digit paste or autofill (> 2 digits)
    if (cleanValue.length > 2) {
      const digits = cleanValue.slice(0, length).split("");
      const newOtp = [...otp];
      digits.forEach((d, idx) => {
        if (index + idx < length) {
          newOtp[index + idx] = d;
        }
      });
      setOtp(newOtp);
      const nextFocus = Math.min(index + digits.length, length - 1);
      inputsRef.current[nextFocus]?.focus();
      inputsRef.current[nextFocus]?.select();
      if (newOtp.every((digit) => digit !== "")) {
        onComplete(newOtp.join(""));
      }
      return;
    }

    // 4. Single digit typed into empty box
    const newOtp = [...otp];
    newOtp[index] = cleanValue;
    setOtp(newOtp);

    // Auto-advance to next box
    if (cleanValue && index < length - 1) {
      inputsRef.current[index + 1]?.focus();
      inputsRef.current[index + 1]?.select();
    }

    // If all digits filled, trigger onComplete
    if (newOtp.every((digit) => digit !== "")) {
      onComplete(newOtp.join(""));
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (isLoading) return;
    if (e.key === "Backspace" || e.keyCode === 8) {
      if (!otp[index] && index > 0) {
        inputsRef.current[index - 1]?.focus();
        const newOtp = [...otp];
        newOtp[index - 1] = "";
        setOtp(newOtp);
      } else {
        const newOtp = [...otp];
        newOtp[index] = "";
        setOtp(newOtp);
      }
    } else if (e.key === "ArrowLeft" && index > 0) {
      inputsRef.current[index - 1]?.focus();
      inputsRef.current[index - 1]?.select();
    } else if (e.key === "ArrowRight" && index < length - 1) {
      inputsRef.current[index + 1]?.focus();
      inputsRef.current[index + 1]?.select();
    }
  };

  // Android IME backspace support
  const handleBeforeInput = (index: number, e: any) => {
    if (e.inputType === "deleteContentBackward" && !otp[index] && index > 0) {
      inputsRef.current[index - 1]?.focus();
      const newOtp = [...otp];
      newOtp[index - 1] = "";
      setOtp(newOtp);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    if (isLoading) return;
    const pasted = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, length);
    if (pasted.length > 0) {
      const digits = pasted.split("");
      const newOtp = Array(length).fill("");
      digits.forEach((char, idx) => {
        if (idx < length) newOtp[idx] = char;
      });
      setOtp(newOtp);
      const nextFocus = Math.min(digits.length, length - 1);
      inputsRef.current[nextFocus]?.focus();
      inputsRef.current[nextFocus]?.select();

      if (newOtp.every((digit) => digit !== "")) {
        onComplete(newOtp.join(""));
      }
    }
  };

  const handleResendClick = async () => {
    if (timer > 0 || isLoading || isResending) return;
    setIsResending(true);
    try {
      const res = await onResend();
      // Only restart the timer if resend succeeded (didn't return false)
      if (res !== false) {
        setOtp(Array(length).fill(""));
        setTimer(60);
        inputsRef.current[0]?.focus();
      }
    } catch {
      // Error handled by parent
    } finally {
      setIsResending(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", width: "100%" }}>
      {/* 6-box Segmented Inputs */}
      <motion.div
        animate={error ? { x: [-8, 8, -6, 6, -3, 3, 0] } : {}}
        transition={{ duration: 0.4 }}
        style={{
          display: "flex",
          justifyContent: "center",
          gap: "min(8px, 2vw)",
          marginBottom: "16px",
          width: "100%",
          maxWidth: "340px",
        }}
      >
        {otp.map((digit, i) => (
          <input
            key={i}
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={6}
            autoComplete={i === 0 ? "one-time-code" : "off"}
            value={digit}
            disabled={isLoading || isResending}
            onChange={(e) => handleChange(i, e.target.value)}
            onKeyDown={(e) => handleKeyDown(i, e)}
            onBeforeInput={(e) => handleBeforeInput(i, e)}
            onPaste={handlePaste}
            ref={(el) => {
              inputsRef.current[i] = el;
            }}
            className={`otp-digit-input ${error ? "has-error" : digit ? "has-value" : ""}`}
            style={{
              width: "min(44px, 12vw)",
              height: "min(52px, 14vw)",
              borderRadius: "14px",
              padding: "0",
              margin: "0",
              border: error
                ? "2px solid #ef4444"
                : digit
                ? "2px solid #16a34a"
                : "1.5px solid #cbd5e1",
              background: error ? "#fef2f2" : digit ? "#f0fdf4" : "#f8fafc",
              textAlign: "center",
              fontSize: "1.35rem",
              fontWeight: 800,
              color: error ? "#b91c1c" : digit ? "#15803d" : "#0f172a",
              outline: "none",
              boxShadow: digit
                ? "0 3px 10px rgba(22, 163, 74, 0.15)"
                : "0 2px 5px rgba(0, 0, 0, 0.04)",
              transition: "all 0.2s cubic-bezier(0.4, 0, 0.2, 1)",
              lineHeight: "normal",
              boxSizing: "border-box",
            }}
            onFocus={(e) => {
              e.target.select();
              if (!error) {
                e.target.style.borderColor = "#22c55e";
                e.target.style.background = "#ffffff";
                e.target.style.boxShadow = "0 0 0 3.5px rgba(34, 197, 94, 0.2)";
              }
            }}
            onBlur={(e) => {
              if (!error) {
                e.target.style.borderColor = digit ? "#16a34a" : "#cbd5e1";
                e.target.style.background = digit ? "#f0fdf4" : "#f8fafc";
                e.target.style.boxShadow = digit
                  ? "0 3px 10px rgba(22, 163, 74, 0.15)"
                  : "0 2px 5px rgba(0, 0, 0, 0.04)";
              }
            }}
          />
        ))}
      </motion.div>

      {/* Error Message */}
      {error && (
        <p style={{ color: "#ef4444", fontSize: "0.85rem", fontWeight: 600, margin: "0 0 16px 0", textAlign: "center" }}>
          <i className="fa-solid fa-circle-exclamation" style={{ marginRight: "6px" }} />
          {error}
        </p>
      )}

      {/* Timer & Resend Button */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: "6px", fontSize: "0.88rem", color: "#64748b", marginTop: "6px" }}>
        {timer > 0 ? (
          <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", background: "rgba(241, 245, 249, 0.8)", padding: "6px 14px", borderRadius: "9999px", border: "1px solid #e2e8f0" }}>
            <i className="fa-regular fa-clock" style={{ fontSize: "0.8rem", color: "#94a3b8" }} />
            <span>Resend code in <strong style={{ color: "#0f172a" }}>0:{timer < 10 ? `0${timer}` : timer}</strong></span>
          </span>
        ) : (
          <motion.button
            whileHover={{ scale: 1.03, y: -1 }}
            whileTap={{ scale: 0.97 }}
            type="button"
            onClick={handleResendClick}
            disabled={isLoading || isResending}
            style={{
              background: "rgba(34, 197, 94, 0.1)",
              border: "1px solid rgba(34, 197, 94, 0.3)",
              color: "#16a34a",
              fontWeight: 700,
              cursor: isResending ? "default" : "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: "8px",
              padding: "8px 16px",
              borderRadius: "9999px",
              fontSize: "0.85rem",
              transition: "all 0.2s ease",
              opacity: isResending ? 0.7 : 1,
            }}
          >
            {isResending ? (
              <>
                <div className="spinner" style={{ width: "14px", height: "14px", borderWidth: "2px", borderColor: "rgba(22, 163, 74, 0.2)", borderTopColor: "#16a34a" }} />
                <span>Sending OTP…</span>
              </>
            ) : (
              <>
                <i className="fa-brands fa-whatsapp" style={{ color: "#22c55e", fontSize: "1.1rem" }} />
                <span>Resend OTP on WhatsApp</span>
              </>
            )}
          </motion.button>
        )}
      </div>
    </div>
  );
}

