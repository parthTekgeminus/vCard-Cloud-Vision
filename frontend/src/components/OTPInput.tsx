import React, { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";

interface OTPInputProps {
  length?: number;
  onComplete: (otp: string) => void;
  onResend: () => void;
  error?: string | null;
  isLoading?: boolean;
}

export default function OTPInput({
  length = 6,
  onComplete,
  onResend,
  error = null,
  isLoading = false,
}: OTPInputProps) {
  const [otp, setOtp] = useState<string[]>(Array(length).fill(""));
  const [timer, setTimer] = useState<number>(60);
  const inputsRef = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    // Focus first input on mount
    inputsRef.current[0]?.focus();
  }, []);

  // 60-second countdown timer
  useEffect(() => {
    if (timer === 0) return;
    const interval = setInterval(() => {
      setTimer((prev) => prev - 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [timer]);

  const handleChange = (index: number, value: string) => {
    if (isLoading) return;
    const cleanValue = value.replace(/\D/g, "");
    if (!cleanValue && value !== "") return;

    // Handle multi-digit input (e.g. mobile keyboard autofill or paste into input)
    if (cleanValue.length > 1) {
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
      if (newOtp.every((digit) => digit !== "")) {
        onComplete(newOtp.join(""));
      }
      return;
    }

    const newOtp = [...otp];
    newOtp[index] = cleanValue;
    setOtp(newOtp);

    // Auto-advance to next box
    if (cleanValue && index < length - 1) {
      inputsRef.current[index + 1]?.focus();
    }

    // If all digits filled, trigger onComplete
    if (newOtp.every((digit) => digit !== "")) {
      onComplete(newOtp.join(""));
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (isLoading) return;
    if (e.key === "Backspace") {
      if (!otp[index] && index > 0) {
        inputsRef.current[index - 1]?.focus();
      } else {
        const newOtp = [...otp];
        newOtp[index] = "";
        setOtp(newOtp);
      }
    } else if (e.key === "ArrowLeft" && index > 0) {
      inputsRef.current[index - 1]?.focus();
    } else if (e.key === "ArrowRight" && index < length - 1) {
      inputsRef.current[index + 1]?.focus();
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

      if (newOtp.every((digit) => digit !== "")) {
        onComplete(newOtp.join(""));
      }
    }
  };

  const handleResendClick = () => {
    if (timer > 0 || isLoading) return;
    setOtp(Array(length).fill(""));
    setTimer(60);
    onResend();
    inputsRef.current[0]?.focus();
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
            disabled={isLoading}
            onChange={(e) => handleChange(i, e.target.value)}
            onKeyDown={(e) => handleKeyDown(i, e)}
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
            disabled={isLoading}
            style={{
              background: "rgba(34, 197, 94, 0.1)",
              border: "1px solid rgba(34, 197, 94, 0.3)",
              color: "#16a34a",
              fontWeight: 700,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: "8px",
              padding: "8px 16px",
              borderRadius: "9999px",
              fontSize: "0.85rem",
              transition: "all 0.2s ease",
            }}
          >
            <i className="fa-brands fa-whatsapp" style={{ color: "#22c55e", fontSize: "1.1rem" }} />
            <span>Resend OTP on WhatsApp</span>
          </motion.button>
        )}
      </div>
    </div>
  );
}
