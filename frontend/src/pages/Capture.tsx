import { useState, useCallback, useEffect, useRef } from "react";
import { useLocation, useNavigate, Navigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { createCardJob, createBatchCardJobs } from "../api";

type SideType = "single" | "double";
type ScanMode = "camera" | "upload";
type Stage = "idle" | "double_camera_front_captured" | "uploading_batch" | "suggestion";

interface CardSide {
  file: File | null;
  previewUrl: string | null;
}

const emptySide: CardSide = { file: null, previewUrl: null };

export default function Capture() {
  const location = useLocation();
  const navigate = useNavigate();

  // Navigation state passed from App.tsx FAB menu
  const mode = (location.state?.mode as ScanMode) || "camera";
  const initialSideType = (location.state?.sideType as SideType) || "single";
  const autoStart = location.state?.autoStart as boolean | undefined;

  const [sideType] = useState<SideType>(initialSideType);
  const [front, setFront] = useState<CardSide>(emptySide);
  const [back, setBack] = useState<CardSide>(emptySide);
  const [stage, setStage] = useState<Stage>("idle");

  const [sessionCount, setSessionCount] = useState<number>(0);
  const [batchProgress, setBatchProgress] = useState<{ uploaded: number; total: number } | null>(null);
  const [showToast, setShowToast] = useState(false);
  const [lastScannedPreview, setLastScannedPreview] = useState<string | null>(null);

  // Input references
  const singleCameraInputRef = useRef<HTMLInputElement>(null);
  const doubleFrontCameraInputRef = useRef<HTMLInputElement>(null);
  const doubleBackCameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  // Helper to submit a single card (1 or 2 images)
  const submitSingleCard = useCallback(async (frontFile: File, backFile?: File) => {
    const previewToKeep = URL.createObjectURL(frontFile);
    setLastScannedPreview(previewToKeep);
    setSessionCount((prev) => prev + 1);
    setShowToast(true);
    setStage("suggestion");

    try {
      const filesToSend = backFile ? [frontFile, backFile] : [frontFile];
      await createCardJob(filesToSend);
    } catch (err) {
      console.error("Card queue error:", err);
    }
  }, []);

  // Helper to submit batch cards (single or double-sided pairs)
  const submitBatchCards = useCallback(
    async (files: File[], batchSideType: "single" | "double") => {
      if (files.length === 0) return;

      if (batchSideType === "double") {
        if (files.length <= 2) {
          submitSingleCard(files[0], files[1]);
          return;
        }
      } else {
        if (files.length === 1) {
          submitSingleCard(files[0]);
          return;
        }
      }

      setStage("uploading_batch");
      setBatchProgress({ uploaded: 0, total: files.length });

      try {
        const result = await createBatchCardJobs(
          files,
          batchSideType,
          (uploaded, total) => {
            setBatchProgress({ uploaded, total });
          }
        );
        setSessionCount((prev) => prev + result.total_queued);
        setShowToast(true);
        setStage("suggestion");
      } catch (err) {
        console.error("Batch upload error:", err);
        navigate("/", { replace: true });
      }
    },
    [submitSingleCard, navigate]
  );

  // Auto-start on mount based on mode & sideType
  useEffect(() => {
    if (autoStart) {
      if (mode === "camera") {
        if (initialSideType === "single") {
          singleCameraInputRef.current?.click();
        } else {
          doubleFrontCameraInputRef.current?.click();
        }
      } else if (mode === "upload") {
        // Direct gallery picker for both single & double-sided batch uploads
        galleryInputRef.current?.click();
      }
    }
  }, [autoStart, mode, initialSideType]);

  // If user cancels the camera/file dialog without selecting a photo, return to Dashboard
  useEffect(() => {
    if (autoStart && stage === "idle") {
      let timeoutId: ReturnType<typeof setTimeout>;
      const handleFocus = () => {
        timeoutId = setTimeout(() => {
          setStage((currentStage) => {
            if (currentStage === "idle" && !front.file) {
              navigate("/", { replace: true });
            }
            return currentStage;
          });
        }, 800);
      };

      window.addEventListener("focus", handleFocus, { once: true });
      return () => {
        window.removeEventListener("focus", handleFocus);
        clearTimeout(timeoutId);
      };
    }
  }, [autoStart, stage, front.file, navigate]);

  function resetCardBuffers() {
    if (front.previewUrl) URL.revokeObjectURL(front.previewUrl);
    if (back.previewUrl) URL.revokeObjectURL(back.previewUrl);
    setFront(emptySide);
    setBack(emptySide);
  }

  // ── Camera Handlers ──
  const handleSingleCameraCapture = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length > 0) {
      const f = files[0];
      setFront({ file: f, previewUrl: URL.createObjectURL(f) });
      submitSingleCard(f);
    }
    e.target.value = "";
  };

  const handleDoubleFrontCameraCapture = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length > 0) {
      const f = files[0];
      setFront({ file: f, previewUrl: URL.createObjectURL(f) });
      setStage("double_camera_front_captured");
    }
    e.target.value = "";
  };

  const handleDoubleBackCameraCapture = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length > 0 && front.file) {
      const backFile = files[0];
      setBack({ file: backFile, previewUrl: URL.createObjectURL(backFile) });
      submitSingleCard(front.file, backFile);
    }
    e.target.value = "";
  };

  // ── Gallery Upload Handler (Single & Double-Sided) ──
  const handleGalleryUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length > 0) {
      submitBatchCards(files, sideType);
    }
    e.target.value = "";
  };

  // ── VIEW: Double-Sided Camera (Front Captured → Prompt for Back) ──
  if (stage === "double_camera_front_captured" && front.previewUrl) {
    return (
      <div className="capture" style={{ maxWidth: "480px", margin: "0 auto", padding: "20px 16px 120px" }}>
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          style={{ textAlign: "center", marginBottom: "16px" }}
        >
          <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", background: "rgba(79, 70, 229, 0.1)", color: "var(--accent-secondary, #4f46e5)", padding: "4px 12px", borderRadius: "20px", fontSize: "0.8rem", fontWeight: 700, marginBottom: "8px" }}>
            <i className="fa-solid fa-clone" />
            Step 1 of 2 Complete
          </div>
          <h1 style={{ fontSize: "1.45rem", fontWeight: 800, letterSpacing: "-0.02em" }}>Front Side Ready</h1>
          <p className="subtle" style={{ margin: 0 }}>Now snap the back side of this card</p>
        </motion.div>

        {/* Front side preview */}
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.4 }}
          style={{
            borderRadius: "16px",
            overflow: "hidden",
            boxShadow: "0 8px 28px rgba(0,0,0,0.1)",
            marginBottom: "20px",
            maxWidth: "340px",
            margin: "0 auto 20px",
            border: "1px solid var(--border-color, #e5e7eb)",
            background: "#fff"
          }}
        >
          <img
            src={front.previewUrl}
            alt="Front side preview"
            style={{ width: "100%", maxHeight: "220px", objectFit: "contain", display: "block" }}
          />
        </motion.div>

        {/* Prompt to capture back side */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: "spring", damping: 25, stiffness: 300, delay: 0.1 }}
          style={{
            background: "var(--bg-primary, #ffffff)",
            borderRadius: "20px",
            padding: "22px 20px",
            boxShadow: "0 4px 20px rgba(0,0,0,0.06)",
            border: "1px solid var(--border-color, #e5e7eb)",
            textAlign: "center",
            maxWidth: "360px",
            margin: "0 auto",
          }}
        >
          <div style={{
            width: "48px",
            height: "48px",
            borderRadius: "50%",
            background: "linear-gradient(135deg, var(--accent-secondary, #4f46e5), #6366f1)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            margin: "0 auto 12px",
            fontSize: "1.2rem",
            color: "#fff",
          }}>
            <i className="fa-solid fa-camera" />
          </div>
          <h2 style={{ fontSize: "1.1rem", fontWeight: 700, marginBottom: "6px", color: "var(--text-primary, #111827)" }}>
            Snap the Back Side
          </h2>
          <p style={{ fontSize: "0.825rem", color: "var(--text-secondary, #6b7280)", marginBottom: "18px", lineHeight: 1.4 }}>
            Click below to open the camera for the back of this card.
          </p>

          <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            <button
              type="button"
              className="btn btn-primary btn-wide"
              onClick={() => doubleBackCameraInputRef.current?.click()}
              style={{ borderRadius: "12px", padding: "14px 20px", fontSize: "15px", fontWeight: 700 }}
            >
              <i className="fa-solid fa-camera" style={{ marginRight: "8px" }} />
              📸 Snap Back Side
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-wide"
              onClick={() => {
                if (front.file) submitSingleCard(front.file);
              }}
              style={{ borderRadius: "12px", padding: "12px 18px", fontSize: "14px", fontWeight: 600 }}
            >
              Skip & Submit Front Only
            </button>
          </div>
        </motion.div>

        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          capture="environment"
          style={{ display: "none" }}
          ref={doubleBackCameraInputRef}
          onChange={handleDoubleBackCameraCapture}
        />
      </div>
    );
  }

  // ── VIEW: Batch Uploading State ──
  if (stage === "uploading_batch" && batchProgress) {
    const percent = Math.round((batchProgress.uploaded / batchProgress.total) * 100);
    return (
      <div className="capture" style={{ maxWidth: "480px", margin: "0 auto", padding: "40px 16px 120px", textAlign: "center" }}>
        <motion.div
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          style={{
            background: "#fff",
            borderRadius: "24px",
            padding: "36px 24px",
            boxShadow: "0 8px 32px rgba(0,0,0,0.08)",
            border: "1px solid var(--border-color, #e5e7eb)",
          }}
        >
          <div className="spinner" style={{ margin: "0 auto 20px", width: "40px", height: "40px" }} />
          <h2 style={{ fontSize: "1.25rem", fontWeight: 800, color: "var(--text-primary, #111827)", marginBottom: "8px" }}>
            Uploading {batchProgress.total} Cards...
          </h2>
          <p style={{ fontSize: "0.85rem", color: "var(--text-secondary, #6b7280)", marginBottom: "20px" }}>
            Uploading card images to the background sequential queue ({batchProgress.uploaded}/{batchProgress.total})
          </p>

          <div style={{ width: "100%", height: "8px", background: "#f3f4f6", borderRadius: "999px", overflow: "hidden", marginBottom: "12px" }}>
            <div style={{ width: `${percent}%`, height: "100%", background: "linear-gradient(90deg, #4f46e5, #06b6d4)", transition: "width 0.3s ease" }} />
          </div>
          <div style={{ fontSize: "0.8rem", fontWeight: 700, color: "var(--accent-secondary, #4f46e5)" }}>
            {percent}% Completed
          </div>
        </motion.div>
      </div>
    );
  }

  // ── VIEW: Suggestion / Continuous Scan Hub View ──
  if (stage === "suggestion") {
    return (
      <div className="capture" style={{ maxWidth: "480px", margin: "0 auto", padding: "20px 16px 120px" }}>
        <AnimatePresence>
          {showToast && (
            <motion.div
              initial={{ opacity: 0, y: -20, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -20 }}
              transition={{ duration: 0.3 }}
              style={{
                background: "linear-gradient(135deg, #059669, #10b981)",
                color: "#ffffff",
                borderRadius: "16px",
                padding: "16px 20px",
                display: "flex",
                alignItems: "center",
                gap: "12px",
                boxShadow: "0 10px 25px -5px rgba(16, 185, 129, 0.4)",
                marginBottom: "20px"
              }}
            >
              <div style={{ width: "36px", height: "36px", borderRadius: "50%", background: "rgba(255, 255, 255, 0.25)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "1.2rem", flexShrink: 0 }}>
                <i className="fa-solid fa-circle-check" />
              </div>
              <div>
                <div style={{ fontWeight: 700, fontSize: "0.95rem" }}>
                  {sessionCount > 1 ? `${sessionCount} Cards Queued for Processing` : "Card Queued for Processing"}
                </div>
                <div style={{ fontSize: "0.8rem", opacity: 0.9 }}>
                  Processing in the background. Ready contacts will appear on your dashboard.
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.1 }}
          style={{
            background: "var(--bg-primary, #ffffff)",
            borderRadius: "24px",
            padding: "26px 22px",
            boxShadow: "0 8px 32px rgba(0, 0, 0, 0.08)",
            border: "1px solid var(--border-color, #e5e7eb)",
            textAlign: "center"
          }}
        >
          {lastScannedPreview && (
            <div style={{ width: "110px", height: "70px", borderRadius: "12px", overflow: "hidden", margin: "0 auto 14px", boxShadow: "0 4px 16px rgba(0,0,0,0.1)", border: "2px solid #ffffff" }}>
              <img src={lastScannedPreview} alt="Scanned preview" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
            </div>
          )}

          <div style={{ display: "inline-flex", alignItems: "center", gap: "8px", background: "rgba(250, 204, 21, 0.15)", color: "#854d0e", padding: "6px 14px", borderRadius: "20px", fontSize: "0.85rem", fontWeight: 700, marginBottom: "12px" }}>
            <i className="fa-solid fa-list-check" />
            Session Total: {sessionCount} {sessionCount === 1 ? "Card" : "Cards"} Queued
          </div>

          <h2 style={{ fontSize: "1.25rem", fontWeight: 800, color: "var(--text-primary, #111827)", marginBottom: "6px" }}>
            Want to scan more cards?
          </h2>
          <p style={{ fontSize: "0.85rem", color: "var(--text-secondary, #6b7280)", marginBottom: "22px", lineHeight: 1.45 }}>
            Snap another business card now or go to the dashboard to view your pending reviews.
          </p>

          <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            {sideType === "single" ? (
              <button
                type="button"
                onClick={() => {
                  resetCardBuffers();
                  setTimeout(() => singleCameraInputRef.current?.click(), 50);
                }}
                className="btn btn-primary btn-wide"
                style={{ borderRadius: "14px", padding: "13px 18px", fontSize: "0.95rem", fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", gap: "10px" }}
              >
                <i className="fa-solid fa-camera" />
                📸 Snap Next Single-Sided Card ({sessionCount + 1})
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  resetCardBuffers();
                  setTimeout(() => doubleFrontCameraInputRef.current?.click(), 50);
                }}
                className="btn btn-primary btn-wide"
                style={{ borderRadius: "14px", padding: "13px 18px", fontSize: "0.95rem", fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", gap: "10px" }}
              >
                <i className="fa-solid fa-clone" />
                📸 Snap Next Double-Sided Card ({sessionCount + 1})
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                resetCardBuffers();
                setTimeout(() => galleryInputRef.current?.click(), 50);
              }}
              className="btn btn-secondary btn-wide"
              style={{ borderRadius: "14px", padding: "13px 18px", fontSize: "0.9rem", fontWeight: 600, display: "flex", alignItems: "center", justifyContent: "center", gap: "10px" }}
            >
              <i className="fa-solid fa-images" />
              Upload Batch from Files (100+)
            </button>

            <button
              type="button"
              onClick={() => navigate("/", { replace: true })}
              style={{ borderRadius: "14px", padding: "13px 18px", fontSize: "0.9rem", fontWeight: 600, background: "var(--bg-secondary, #f3f4f6)", color: "var(--text-primary, #111827)", border: "none", display: "flex", alignItems: "center", justifyContent: "center", gap: "10px", cursor: "pointer" }}
            >
              <i className="fa-solid fa-chart-pie" />
              Done Scanning • Go to Dashboard
            </button>
          </div>
        </motion.div>

        {/* Hidden inputs */}
        <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" style={{ display: "none" }} ref={singleCameraInputRef} onChange={handleSingleCameraCapture} />
        <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" style={{ display: "none" }} ref={doubleFrontCameraInputRef} onChange={handleDoubleFrontCameraCapture} />
        <input type="file" accept="image/jpeg,image/png,image/webp" multiple style={{ display: "none" }} ref={galleryInputRef} onChange={handleGalleryUpload} />
      </div>
    );
  }

  // ── If stage is idle, render hidden inputs while autoStart launches native picker ──
  if (!autoStart) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="capture" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '60vh' }}>
      <div className="spinner" />
      {/* Hidden inputs always mounted during autoStart */}
      <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" style={{ display: "none" }} ref={singleCameraInputRef} onChange={handleSingleCameraCapture} />
      <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" style={{ display: "none" }} ref={doubleFrontCameraInputRef} onChange={handleDoubleFrontCameraCapture} />
      <input type="file" accept="image/jpeg,image/png,image/webp" multiple style={{ display: "none" }} ref={galleryInputRef} onChange={handleGalleryUpload} />
    </div>
  );
}
