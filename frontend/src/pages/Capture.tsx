import { useState, useCallback, useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { createCardJob, createBatchCardJobs } from "../api";

type SideType = "single" | "double";
type Stage = "idle" | "double_camera_front_captured" | "uploading_batch" | "suggestion";

interface CardSide {
  file: File | null;
  previewUrl: string | null;
}

const emptySide: CardSide = { file: null, previewUrl: null };

export default function Capture() {
  const location = useLocation();
  const navigate = useNavigate();

  // Navigation state passed from App.tsx FAB menu or direct action
  const initialSideType = (location.state?.sideType as SideType) || "single";
  const initialFile = location.state?.initialFile as File | undefined;
  const initialFrontFile = location.state?.initialFrontFile as File | undefined;
  const initialBatch = location.state?.initialBatch as File[] | undefined;

  const [sideType] = useState<SideType>(initialSideType);
  const [front, setFront] = useState<CardSide>(emptySide);
  const [, setBack] = useState<CardSide>(emptySide);
  const [stage, setStage] = useState<Stage>("idle");

  const [sessionCount, setSessionCount] = useState<number>(0);
  const [batchProgress, setBatchProgress] = useState<{ uploaded: number; total: number } | null>(null);
  const [showToast, setShowToast] = useState(false);
  const [lastScannedPreview, setLastScannedPreview] = useState<string | null>(null);

  // Hidden native file inputs (invisible off-screen, accessible via direct tap)
  const singleCameraInputRef = useRef<HTMLInputElement>(null);
  const doubleFrontCameraInputRef = useRef<HTMLInputElement>(null);
  const doubleBackCameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  // Helper to submit a single card (1 or 2 images) without blocking client flow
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

  // Process initial files passed from App.tsx direct gesture
  useEffect(() => {
    if (initialFile) {
      setFront({ file: initialFile, previewUrl: URL.createObjectURL(initialFile) });
      submitSingleCard(initialFile);
    } else if (initialFrontFile) {
      setFront({ file: initialFrontFile, previewUrl: URL.createObjectURL(initialFrontFile) });
      setStage("double_camera_front_captured");
    } else if (initialBatch && initialBatch.length > 0) {
      submitBatchCards(initialBatch, initialSideType);
    }
  }, [initialFile, initialFrontFile, initialBatch, initialSideType, submitSingleCard, submitBatchCards]);

  function resetCardBuffers() {
    if (front.previewUrl) URL.revokeObjectURL(front.previewUrl);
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

  // ── Gallery Upload Handler ──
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
          <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", background: "rgba(124, 58, 237, 0.12)", color: "var(--accent-secondary, #7c3aed)", padding: "4px 12px", borderRadius: "20px", fontSize: "0.8rem", fontWeight: 700, marginBottom: "8px" }}>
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
            background: "linear-gradient(135deg, var(--accent-secondary, #7c3aed), #8b5cf6)",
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
              onClick={() => doubleBackCameraInputRef.current?.click()}
              className="btn btn-primary btn-wide"
              style={{
                borderRadius: "14px",
                padding: "14px 20px",
                fontSize: "1rem",
                fontWeight: 700,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "10px"
              }}
            >
              <i className="fa-solid fa-camera" />
              Open Camera for Back Side
            </button>

            <button
              type="button"
              onClick={() => {
                if (front.file) submitSingleCard(front.file);
              }}
              style={{
                background: "none",
                border: "none",
                color: "var(--text-secondary, #6b7280)",
                fontSize: "0.85rem",
                padding: "8px",
                cursor: "pointer",
                textDecoration: "underline"
              }}
            >
              Skip back side & submit front only
            </button>
          </div>
        </motion.div>

        {/* Hidden inputs */}
        <input type="file" accept="image/*,image/heic,image/heif" capture="environment" style={{ position: "fixed", top: "-1000px", left: "-1000px", opacity: 0 }} ref={doubleBackCameraInputRef} onChange={handleDoubleBackCameraCapture} />
      </div>
    );
  }

  // ── VIEW: Uploading Batch Progress ──
  if (stage === "uploading_batch" && batchProgress) {
    const percent = Math.round((batchProgress.uploaded / (batchProgress.total || 1)) * 100);
    return (
      <div className="capture" style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", minHeight: "65vh", padding: "24px", textAlign: "center" }}>
        <div style={{ width: "72px", height: "72px", borderRadius: "50%", background: "rgba(124, 58, 237, 0.12)", color: "#7c3aed", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "1.8rem", marginBottom: "18px" }}>
          <i className="fa-solid fa-cloud-arrow-up fa-bounce" />
        </div>
        <h2 style={{ fontSize: "1.3rem", fontWeight: 800, marginBottom: "8px" }}>Uploading Batch Cards</h2>
        <p style={{ color: "var(--text-secondary, #6b7280)", fontSize: "0.9rem", marginBottom: "20px" }}>
          Queuing {batchProgress.uploaded} of {batchProgress.total} images...
        </p>

        <div style={{ width: "100%", maxWidth: "320px", height: "10px", background: "var(--bg-secondary, #e5e7eb)", borderRadius: "99px", overflow: "hidden", marginBottom: "12px" }}>
          <div style={{ height: "100%", width: `${percent}%`, background: "linear-gradient(90deg, #7c3aed, #facc15)", transition: "width 0.25s ease" }} />
        </div>
        <span style={{ fontSize: "0.85rem", fontWeight: 700, color: "#7c3aed" }}>{percent}% Complete</span>
      </div>
    );
  }

  // ── VIEW: Suggestion Screen (Scan Next Card) ──
  if (stage === "suggestion") {
    return (
      <div className="capture" style={{ maxWidth: "440px", margin: "0 auto", padding: "24px 16px 120px" }}>
        <AnimatePresence>
          {showToast && (
            <motion.div
              initial={{ opacity: 0, y: -20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              style={{
                background: "linear-gradient(135deg, #10b981 0%, #059669 100%)",
                color: "#ffffff",
                padding: "12px 18px",
                borderRadius: "16px",
                boxShadow: "0 8px 24px rgba(16, 185, 129, 0.35)",
                display: "flex",
                alignItems: "center",
                gap: "10px",
                marginBottom: "20px",
                fontSize: "0.9rem",
                fontWeight: 700,
              }}
            >
              <i className="fa-solid fa-circle-check" style={{ fontSize: "1.2rem" }} />
              Card queued for extraction!
            </motion.div>
          )}
        </AnimatePresence>

        <motion.div
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          style={{
            background: "var(--bg-primary, #ffffff)",
            borderRadius: "24px",
            padding: "28px 22px",
            boxShadow: "0 8px 32px rgba(0, 0, 0, 0.08)",
            border: "1px solid var(--border-color, #e5e7eb)",
            textAlign: "center",
          }}
        >
          {lastScannedPreview && (
            <div style={{ width: "110px", height: "70px", borderRadius: "12px", overflow: "hidden", margin: "0 auto 14px", boxShadow: "0 4px 16px rgba(0,0,0,0.1)", border: "2px solid #ffffff" }}>
              <img src={lastScannedPreview} alt="Scanned preview" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
            </div>
          )}

          <div style={{ display: "inline-flex", alignItems: "center", gap: "8px", background: "rgba(124, 58, 237, 0.12)", color: "#7c3aed", padding: "6px 14px", borderRadius: "20px", fontSize: "0.85rem", fontWeight: 700, marginBottom: "12px" }}>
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
                  singleCameraInputRef.current?.click();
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
                  doubleFrontCameraInputRef.current?.click();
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
                galleryInputRef.current?.click();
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
        <input type="file" accept="image/*,image/heic,image/heif" capture="environment" style={{ position: "fixed", top: "-1000px", left: "-1000px", opacity: 0 }} ref={singleCameraInputRef} onChange={handleSingleCameraCapture} />
        <input type="file" accept="image/*,image/heic,image/heif" capture="environment" style={{ position: "fixed", top: "-1000px", left: "-1000px", opacity: 0 }} ref={doubleFrontCameraInputRef} onChange={handleDoubleFrontCameraCapture} />
        <input type="file" accept="image/*,image/heic,image/heif" multiple style={{ position: "fixed", top: "-1000px", left: "-1000px", opacity: 0 }} ref={galleryInputRef} onChange={handleGalleryUpload} />
      </div>
    );
  }

  // ── If visited directly, show explicit tap-to-capture buttons (iOS/Android compatible) ──
  return (
    <div className="capture" style={{ maxWidth: "440px", margin: "0 auto", padding: "40px 16px 120px", textAlign: "center" }}>
      <div style={{ width: "64px", height: "64px", borderRadius: "50%", background: "rgba(124, 58, 237, 0.12)", color: "#7c3aed", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "1.6rem", margin: "0 auto 16px" }}>
        <i className="fa-solid fa-camera" />
      </div>
      <h1 style={{ fontSize: "1.4rem", fontWeight: 800, marginBottom: "8px" }}>Start Card Scan</h1>
      <p style={{ color: "var(--text-secondary, #6b7280)", fontSize: "0.88rem", marginBottom: "28px" }}>
        Choose camera capture or upload cards from your photo library.
      </p>

      <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        <button
          type="button"
          onClick={() => singleCameraInputRef.current?.click()}
          className="btn btn-primary btn-wide"
          style={{ padding: "16px", borderRadius: "16px", fontSize: "1rem", fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", gap: "10px" }}
        >
          <i className="fa-solid fa-camera" />
          Open Camera
        </button>

        <button
          type="button"
          onClick={() => galleryInputRef.current?.click()}
          className="btn btn-secondary btn-wide"
          style={{ padding: "16px", borderRadius: "16px", fontSize: "1rem", fontWeight: 600, display: "flex", alignItems: "center", justifyContent: "center", gap: "10px" }}
        >
          <i className="fa-solid fa-images" />
          Upload from Photo Library
        </button>
      </div>

      {/* Hidden native inputs */}
      <input type="file" accept="image/*,image/heic,image/heif" capture="environment" style={{ position: "fixed", top: "-1000px", left: "-1000px", opacity: 0 }} ref={singleCameraInputRef} onChange={handleSingleCameraCapture} />
      <input type="file" accept="image/*,image/heic,image/heif" capture="environment" style={{ position: "fixed", top: "-1000px", left: "-1000px", opacity: 0 }} ref={doubleFrontCameraInputRef} onChange={handleDoubleFrontCameraCapture} />
      <input type="file" accept="image/*,image/heic,image/heif" multiple style={{ position: "fixed", top: "-1000px", left: "-1000px", opacity: 0 }} ref={galleryInputRef} onChange={handleGalleryUpload} />
    </div>
  );
}
