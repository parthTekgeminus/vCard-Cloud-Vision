import { useState, useCallback, useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { createCardJob, saveCardSnapshot } from "../api";
import { enqueueOfflineJob } from "../services/offlineQueue";
import { notifyQueueChanged } from "../services/syncEngine";
import ProcessingView from "./ProcessingView";
import { playShutterSound, preloadShutterSound } from "../utils/audio";

interface CapturedPhoto {
  file: File;
  previewUrl: string;
  id: string;
}

type SourceMode = "camera" | "upload";
type CaptureStage = "camera" | "more_cards_prompt" | "processing";

export default function Capture() {
  const location = useLocation();
  const navigate = useNavigate();

  const initialMode = (location.state?.mode as SourceMode) || "camera";
  const initialPhoto = location.state?.initialPhoto as File | undefined;
  const uploadedFiles = location.state?.uploadedFiles as File[] | undefined;

  const [sourceMode, setSourceMode] = useState<SourceMode>(initialMode);
  const [stage, setStage] = useState<CaptureStage>("camera");
  const [photos, setPhotos] = useState<CapturedPhoto[]>([]);
  const [sessionCount, setSessionCount] = useState<number>(0);
  const [lastQueuedCard, setLastQueuedCard] = useState<{ count: number; previews: string[] } | null>(null);
  const [lastQueuedJobId, setLastQueuedJobId] = useState<string | null>(null);
  const [showPhotoPreviewModal, setShowPhotoPreviewModal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [offlineToastVisible, setOfflineToastVisible] = useState(false);

  // Live camera
  const [isCameraActive, setIsCameraActive] = useState(false);
  const [cameraPermissionState, setCameraPermissionState] = useState<"prompt" | "granted" | "denied" | "unsupported">("prompt");
  const [isShutterFlashing, setIsShutterFlashing] = useState(false);

  // Preload shutter sound on mount
  useEffect(() => {
    preloadShutterSound();
  }, []);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);

  // ── Start in-app camera stream ──
  const startCameraStream = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraPermissionState("unsupported");
      return;
    }
    try {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      streamRef.current = stream;
      setCameraPermissionState("granted");
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.onloadedmetadata = () => {
          videoRef.current?.play().then(() => setIsCameraActive(true)).catch(console.warn);
        };
      }
    } catch (err: any) {
      if (err.name === "NotAllowedError" || err.name === "PermissionDeniedError") {
        setCameraPermissionState("denied");
      } else {
        setCameraPermissionState("unsupported");
      }
      setIsCameraActive(false);
    }
  }, []);

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setIsCameraActive(false);
  }, []);

  useEffect(() => {
    if (stage === "camera") {
      startCameraStream();
    } else {
      stopCameraStream();
    }
    return () => stopCameraStream();
  }, [stage, startCameraStream, stopCameraStream]);

  const initialUploadProcessedRef = useRef(false);
  const initialPhotoProcessedRef = useRef(false);

  useEffect(() => {
    if (initialPhoto && !initialPhotoProcessedRef.current) {
      initialPhotoProcessedRef.current = true;
      window.history.replaceState({}, document.title);
      setSourceMode("camera");
      const pUrl = URL.createObjectURL(initialPhoto);
      setPhotos([{ file: initialPhoto, previewUrl: pUrl, id: "front-1" }]);
    }
  }, [initialPhoto]);

  // ── Submit card ──
  const submitCard = useCallback(
    async (photosToSubmit: CapturedPhoto[]) => {
      if (photosToSubmit.length === 0 || isSubmitting) return;
      stopCameraStream();
      setIsSubmitting(true);
      const files = photosToSubmit.map((p) => p.file).slice(0, 2);
      const previews = photosToSubmit.map((p) => p.previewUrl).slice(0, 2);
      setLastQueuedCard({ count: files.length, previews });
      setSessionCount((prev) => prev + 1);
      setSourceMode("camera");
      setStage("more_cards_prompt");
      setIsSubmitting(false);

      const isOffline = typeof navigator !== "undefined" && !navigator.onLine;
      if (isOffline) {
        try {
          const offlineId = await enqueueOfflineJob(
            files[0],
            files[1] || null,
            files[0].name,
            files[1]?.name
          );
          setLastQueuedJobId(offlineId);
          notifyQueueChanged();
          setOfflineToastVisible(true);
          setTimeout(() => setOfflineToastVisible(false), 4000);
        } catch (queueErr) {
          console.error("Failed to queue card offline:", queueErr);
        }
      } else {
        try {
          const res = await createCardJob(files);
          setLastQueuedJobId(res.job_id);
        } catch (err) {
          console.warn("Card upload failed, saving to offline queue:", err);
          try {
            const offlineId = await enqueueOfflineJob(
              files[0],
              files[1] || null,
              files[0].name,
              files[1]?.name
            );
            setLastQueuedJobId(offlineId);
            notifyQueueChanged();
            setOfflineToastVisible(true);
            setTimeout(() => setOfflineToastVisible(false), 4000);
          } catch (queueErr) {
            console.error("Failed to queue card offline:", queueErr);
          }
        }
      }
    },
    [isSubmitting, stopCameraStream]
  );

  const processUploadFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      stopCameraStream();
      const validFiles = files.slice(0, 2);
      const previews = validFiles.map((f) => URL.createObjectURL(f));
      setLastQueuedCard({ count: validFiles.length, previews });
      setSessionCount((prev) => prev + 1);
      setSourceMode("upload");
      setStage("more_cards_prompt");

      const isOffline = typeof navigator !== "undefined" && !navigator.onLine;
      if (isOffline) {
        try {
          const offlineId = await enqueueOfflineJob(
            validFiles[0],
            validFiles[1] || null,
            validFiles[0].name,
            validFiles[1]?.name
          );
          setLastQueuedJobId(offlineId);
          notifyQueueChanged();
          setOfflineToastVisible(true);
          setTimeout(() => setOfflineToastVisible(false), 4000);
        } catch (queueErr) {
          console.error("Failed to queue upload offline:", queueErr);
        }
      } else {
        try {
          const res = await createCardJob(validFiles);
          setLastQueuedJobId(res.job_id);
        } catch (err) {
          console.warn("Upload card queue error, saving to offline queue:", err);
          try {
            const offlineId = await enqueueOfflineJob(
              validFiles[0],
              validFiles[1] || null,
              validFiles[0].name,
              validFiles[1]?.name
            );
            setLastQueuedJobId(offlineId);
            notifyQueueChanged();
            setOfflineToastVisible(true);
            setTimeout(() => setOfflineToastVisible(false), 4000);
          } catch (queueErr) {
            console.error("Failed to queue upload offline:", queueErr);
          }
        }
      }
    },
    [stopCameraStream]
  );

  useEffect(() => {
    if (uploadedFiles && uploadedFiles.length > 0 && !initialUploadProcessedRef.current) {
      initialUploadProcessedRef.current = true;
      window.history.replaceState({}, document.title);
      processUploadFiles(uploadedFiles);
    }
  }, [uploadedFiles, processUploadFiles]);



  // ── Live shutter snap from video stream ──
  const handleLiveShutterSnap = () => {
    if (photos.length >= 2) return;
    // Guard: only allow capture when the live camera stream is fully ready.
    // This prevents the native camera app from opening if the user taps
    // the shutter before the video element has started playing.
    if (!isCameraActive || !videoRef.current || videoRef.current.videoWidth === 0) {
      return; // Stream not ready yet — ignore the tap instead of falling back to native camera
    }
    const video = videoRef.current;
    playShutterSound();
    setIsShutterFlashing(true);
    setTimeout(() => setIsShutterFlashing(false), 220);
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.drawImage(video, 0, 0);
      canvas.toBlob(
        (blob) => {
          if (blob) {
            const file = new File([blob], `card_side_${photos.length + 1}.jpg`, { type: "image/jpeg" });
            const pUrl = URL.createObjectURL(blob);
            setPhotos((prev) => (prev.length >= 2 ? prev : [...prev, { file, previewUrl: pUrl, id: `photo-${prev.length + 1}` }]));
            // Fire-and-forget: save snapshot to DB immediately
            saveCardSnapshot(file);
          }
        },
        "image/jpeg",
        0.95
      );
    }
  };

  const handleFallbackCameraCapture = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length > 0) {
      const f = files[0];
      const pUrl = URL.createObjectURL(f);
      setPhotos((prev) => (prev.length >= 2 ? prev : [...prev, { file: f, previewUrl: pUrl, id: `photo-${prev.length + 1}` }]));
      // Fire-and-forget: save snapshot to DB immediately
      saveCardSnapshot(f);
    }
    e.target.value = "";
  };

  const handleUploadChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawFiles = Array.from(e.target.files || []);
    if (rawFiles.length >= 1) {
      // Silently enforce max 2 images — take the first 2, ignore the rest
      processUploadFiles(rawFiles.slice(0, 2));
    }
    e.target.value = "";
  };

  const handleSnapNextCard = () => {
    photos.forEach((p) => URL.revokeObjectURL(p.previewUrl));
    setPhotos([]);
    setStage("camera");
  };

  const handleDeletePhoto = (index: number) => {
    setPhotos((prev) => {
      const updated = [...prev];
      URL.revokeObjectURL(updated[index].previewUrl);
      updated.splice(index, 1);
      return updated;
    });
    if (photos.length <= 1) setShowPhotoPreviewModal(false);
  };

  const handleDoneScanning = () => {
    const isOfflineJob = lastQueuedJobId?.startsWith("offline-");
    const isDeviceOffline = typeof navigator !== "undefined" && !navigator.onLine;

    if (sessionCount <= 1 && (lastQueuedJobId || lastQueuedCard) && !isOfflineJob && !isDeviceOffline) {
      // Single card session online: Show real-time loading screen, then directly open form!
      setStage("processing");
    } else {
      // Multiple cards session OR offline: Redirect to dashboard for batch review / sync!
      navigate("/", { replace: true });
    }
  };

  // ═══════════════════════════════════════════════════════════
  // VIEW 1 — Real-time Loading & Processing Screen (Single Card)
  // ═══════════════════════════════════════════════════════════
  if (stage === "processing") {
    return (
      <ProcessingView
        frontPreviewUrl={lastQueuedCard?.previews[0] || ""}
        backPreviewUrl={lastQueuedCard?.previews[1] || null}
        jobId={lastQueuedJobId || "uploading"}
        onComplete={(job) => {
          // Extraction complete: directly open the form!
          navigate(`/review/${job.job_id}`, { replace: true });
        }}
        onError={(msg) => {
          console.error("Processing failed:", msg);
          navigate("/", { replace: true });
        }}
        onScanAnother={() => {
          setPhotos([]);
          setStage("camera");
          setSessionCount(0);
          setLastQueuedCard(null);
          setLastQueuedJobId(null);
        }}
      />
    );
  }

  // ═══════════════════════════════════════════════════════════
  // VIEW 2 — "Want to scan more cards?" prompt
  // ═══════════════════════════════════════════════════════════
  if (stage === "more_cards_prompt" && lastQueuedCard) {
    return (
      <div className="camscanner-container prompt-mode">
        {/* Offline Queued Notification Toast */}
        <AnimatePresence>
          {offlineToastVisible && (
            <motion.div
              initial={{ opacity: 0, y: -12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              style={{
                background: "linear-gradient(135deg, #1e1b4b, #312e81)",
                color: "#ffffff",
                padding: "10px 16px",
                borderRadius: "14px",
                fontSize: "0.85rem",
                fontWeight: 700,
                display: "flex",
                alignItems: "center",
                gap: "8px",
                marginBottom: "16px",
                boxShadow: "0 8px 24px rgba(49, 46, 129, 0.35)",
                border: "1px solid rgba(255, 255, 255, 0.15)",
              }}
            >
              <i className="fa-solid fa-cloud-arrow-up" style={{ color: "var(--accent-bright, #818cf8)" }} />
              <span>Offline: Saved to device outbox. Uploads when online!</span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Header */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "start", gap: "45px" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "20px" }}>
            <button
              type="button"
              onClick={() => navigate("/", { replace: true })}
              style={{ background: "none", border: "none", color: "var(--text-secondary, #6b7280)", cursor: "pointer", fontSize: "14px", display: "flex", alignItems: "center", gap: "6px", fontWeight: 600 }}
            >
              <i className="fa-solid fa-arrow-left" /> Back
            </button>
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-start", marginBottom: "20px" }}>
            <div style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: "6px", background: "var(--accent-surface, rgba(79, 75, 196, 0.12))", color: "var(--accent-text, #3b37a3)", padding: "4px 12px", borderRadius: "20px", fontSize: "0.8rem", fontWeight: 700 }}>
              <i className="fa-solid fa-circle-check" />
              {lastQueuedCard.count === 1 ? "Single-Sided Queued" : "Double-Sided Queued"}
            </div>
          </div>
        </div>

        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ type: "spring", damping: 25, stiffness: 300 }}
          className="more-cards-card"
        >
          <div style={{ display: "flex", justifyContent: "center", gap: "10px", marginBottom: "16px" }}>
            {lastQueuedCard.previews.map((url, idx) => (
              <div key={idx} style={{ width: lastQueuedCard.previews.length === 1 ? "140px" : "110px", height: "80px", borderRadius: "12px", overflow: "hidden", boxShadow: "0 4px 16px rgba(0,0,0,0.1)", border: "2px solid #ffffff", position: "relative" }}>
                <img src={url} alt={`Side ${idx + 1}`} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                <div style={{ position: "absolute", bottom: "4px", left: "4px", background: "rgba(0,0,0,0.7)", color: "#fff", fontSize: "9px", fontWeight: 700, padding: "2px 6px", borderRadius: "4px" }}>
                  {idx === 0 ? "Front" : "Back"}
                </div>
              </div>
            ))}
          </div>

          <div style={{ display: "inline-flex", alignItems: "center", gap: "8px", background: "var(--accent-surface, rgba(79, 75, 196, 0.12))", color: "var(--accent-text, #3b37a3)", padding: "6px 14px", borderRadius: "20px", fontSize: "0.85rem", fontWeight: 700, marginBottom: "12px" }}>
            <i className="fa-solid fa-layer-group" />
            Session: {sessionCount} {sessionCount === 1 ? "Card" : "Cards"} Queued
          </div>

          <h2 style={{ fontSize: "1.35rem", fontWeight: 800, color: "var(--text-primary, #111827)", marginBottom: "6px" }}>
            Want to scan more cards?
          </h2>
          <p style={{ fontSize: "0.85rem", color: "var(--text-secondary, #6b7280)", marginBottom: "24px", lineHeight: 1.45 }}>
            {sourceMode === "camera"
              ? "Snap another business card with your camera or finish scanning."
              : "Upload another business card from your files or finish scanning."}
          </p>

          <div style={{ display: "flex", flexDirection: "column" }}>
            {sourceMode === "camera" ? (
              <button
                type="button"
                onClick={handleSnapNextCard}
                className="btn btn-secondary btn-wide"
                style={{
                  borderRadius: "16px",
                  padding: "14px 20px",
                  fontSize: "0.95rem",
                  fontWeight: 600,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "10px",
                  background: "var(--bg-secondary, #f3f4f6)",
                  color: "var(--text-primary, #111827)",
                  border: "1.5px solid #e5e7eb",
                  cursor: "pointer",
                }}
              >
                <i className="fa-solid fa-camera" /> Snap Next Card
              </button>
            ) : (
              <button
                type="button"
                onClick={() => uploadInputRef.current?.click()}
                className="btn btn-secondary btn-wide"
                style={{
                  borderRadius: "16px",
                  padding: "14px 20px",
                  fontSize: "0.95rem",
                  fontWeight: 600,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "10px",
                  background: "var(--bg-secondary, #f3f4f6)",
                  color: "var(--text-primary, #111827)",
                  border: "1.5px solid #e5e7eb",
                  cursor: "pointer",
                }}
              >
                <i className="fa-solid fa-images" /> Upload Next Card
              </button>
            )}

            <button
              type="button"
              onClick={handleDoneScanning}
              className="btn btn-primary btn-wide"
              style={{
                borderRadius: "16px",
                padding: "15px 20px",
                fontSize: "1rem",
                fontWeight: 700,
                border: "none",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "10px",
                cursor: "pointer",
                background:
                  sourceMode === "camera"
                    ? "linear-gradient(135deg, var(--accent, #4f4bc4), var(--accent-dark, #3b37a3))"
                    : "linear-gradient(135deg, var(--accent-secondary, #a2333a), var(--accent-secondary-dark, #85262c))",
                color: "var(--text-on-accent, #ffffff)",
                boxShadow:
                  sourceMode === "camera"
                    ? "0 6px 20px rgba(79, 75, 196, 0.38)"
                    : "0 6px 20px rgba(162, 51, 58, 0.32)",
              }}
            >
              <i className="fa-solid fa-chart-pie" /> Done Scanning
            </button>
          </div>
        </motion.div>

        <input type="file" accept="image/*,image/heic,image/heif" capture="environment" ref={cameraInputRef} onChange={handleFallbackCameraCapture} style={{ position: "fixed", top: "-1000px", left: "-1000px", opacity: 0, pointerEvents: "none" }} />
        <input type="file" accept="image/*,image/heic,image/heif" multiple ref={uploadInputRef} onChange={handleUploadChange} style={{ position: "fixed", top: "-1000px", left: "-1000px", opacity: 0, pointerEvents: "none" }} />
      </div>
    );
  }

  // ═══════════════════════════════════════════════════════════
  // VIEW 2 — Full-screen live scanner camera
  // ═══════════════════════════════════════════════════════════
  return (
    <div className="camscanner-container">
      {/* ── Frosted top bar ── */}
      <div className="camscanner-header">
        <button
          type="button"
          className="camscanner-close-btn"
          onClick={() => { stopCameraStream(); navigate("/", { replace: true }); }}
          aria-label="Close scanner"
        >
          <i className="fa-solid fa-xmark" />
        </button>

        <div className={`camscanner-status-pill ready-${photos.length}`}>
          <i className={photos.length === 0 ? "fa-solid fa-id-card" : photos.length === 1 ? "fa-solid fa-rotate" : "fa-solid fa-check-double"} />
          {photos.length === 0 && "Align Front Side"}
          {photos.length === 1 && "Front ✓ — Now Snap Back"}
          {photos.length === 2 && "Both Sides Ready"}
        </div>
      </div>

      {/* ── Full-screen viewfinder ── */}
      <div
        className="viewfinder-card-wrapper"
        onClick={photos.length < 2 && isCameraActive ? handleLiveShutterSnap : undefined}
        style={{ cursor: photos.length < 2 && isCameraActive ? "pointer" : "default" }}
      >
        {/* Live video stream — always visible */}
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className="viewfinder-video"
          style={{ display: isCameraActive ? "block" : "none" }}
        />

        {/* Shutter flash */}
        {isShutterFlashing && <div className="viewfinder-flash" />}

        {/* Vignette overlay */}
        <div className="viewfinder-vignette" />

        {/* Card alignment frame with animated glow border */}
        <div className="viewfinder-frame">
          <div className="viewfinder-corners">
            <div className="viewfinder-corner-bl" />
            <div className="viewfinder-corner-br" />
          </div>
        </div>

        {/* Laser scan line */}
        {photos.length < 2 && isCameraActive && <div className="viewfinder-scan-line" />}

        {/* Bottom instruction chip */}
        {isCameraActive && (
          <div className="viewfinder-instruction">
            {photos.length === 0
              ? "Tap anywhere or press the shutter to capture"
              : photos.length === 1
                ? "Front saved — tap to snap the back side"
                : "2/2 captured — tap ✓ to submit"}
          </div>
        )}
      </div>

      {/* ── Bottom controls bar ── */}
      <div className="camscanner-bottom-bar">
        {/* Thumbnail */}
        <button
          type="button"
          className="thumbnail-stack-btn"
          onClick={() => { if (photos.length > 0) setShowPhotoPreviewModal(true); }}
          disabled={photos.length === 0}
          style={{ opacity: photos.length === 0 ? 0.35 : 1 }}
        >
          {photos.length > 0 ? (
            <>
              <img src={photos[photos.length - 1].previewUrl} alt="Preview" />
              <div className="thumbnail-stack-badge">{photos.length}</div>
            </>
          ) : (
            <i className="fa-regular fa-image" style={{ color: "rgba(255,255,255,0.3)", fontSize: "1.2rem" }} />
          )}
        </button>

        {/* Shutter */}
        <button
          type="button"
          className={`shutter-btn ${photos.length >= 2 || !isCameraActive ? "disabled" : ""} ${photos.length === 1 ? "has-one" : ""}`}
          onClick={handleLiveShutterSnap}
          disabled={photos.length >= 2 || !isCameraActive}
        >
          <div className="shutter-btn-inner">
            <i className={photos.length === 1 ? "fa-solid fa-camera-rotate" : "fa-solid fa-camera"} />
          </div>
        </button>

        {/* Submit tick */}
        <button
          type="button"
          className={`tick-submit-btn ${photos.length >= 1 ? "active" : ""}`}
          onClick={() => { if (photos.length >= 1) submitCard(photos); }}
          disabled={photos.length === 0 || isSubmitting}
        >
          {isSubmitting ? (
            <div className="spinner" style={{ width: "20px", height: "20px", borderWidth: "2px" }} />
          ) : (
            <>
              <i className="fa-solid fa-check" />
              {photos.length >= 1 && <div className="tick-submit-badge">{photos.length}</div>}
            </>
          )}
        </button>
      </div>

      {/* ── Photo preview modal ── */}
      <AnimatePresence>
        {showPhotoPreviewModal && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              style={{ position: "fixed", inset: 0, zIndex: 200, background: "rgba(0,0,0,0.7)", backdropFilter: "blur(6px)", WebkitBackdropFilter: "blur(6px)" }}
              onClick={() => setShowPhotoPreviewModal(false)}
            />
            {/* Centering wrapper — avoids framer-motion overwriting translateX */}
            <div style={{ position: "fixed", bottom: "20px", left: 0, right: 0, zIndex: 210, display: "flex", justifyContent: "center", pointerEvents: "none" }}>
              <motion.div
                initial={{ opacity: 0, y: 60 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 60 }}
                transition={{ type: "spring", damping: 28, stiffness: 350 }}
                style={{
                  width: "min(440px, 92vw)",
                  background: "#ffffff",
                  borderRadius: "24px",
                  padding: "22px",
                  boxShadow: "0 24px 60px rgba(0,0,0,0.35)",
                  pointerEvents: "auto",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "16px" }}>
                  <h3 style={{ margin: 0, fontSize: "1.05rem", fontWeight: 800, color: "#111827" }}>
                    Captured ({photos.length}/2)
                  </h3>
                  <button type="button" onClick={() => setShowPhotoPreviewModal(false)} style={{ background: "none", border: "none", color: "#6b7280", fontSize: "1.1rem", cursor: "pointer", padding: "4px" }}>
                    <i className="fa-solid fa-xmark" />
                  </button>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: photos.length === 1 ? "1fr" : "1fr 1fr", gap: "12px", marginBottom: "16px" }}>
                  {photos.map((p, idx) => (
                    <div key={p.id} style={{ position: "relative", borderRadius: "14px", overflow: "hidden", border: "1px solid #e5e7eb", background: "#f9fafb" }}>
                      <img src={p.previewUrl} alt={`Side ${idx + 1}`} style={{ width: "100%", height: "130px", objectFit: "contain", display: "block" }} />
                      <div style={{ position: "absolute", top: "6px", left: "6px", background: "rgba(0,0,0,0.72)", color: "#fff", fontSize: "10px", fontWeight: 700, padding: "2px 8px", borderRadius: "6px" }}>
                        {idx === 0 ? "Front" : "Back"}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeletePhoto(idx)}
                        style={{ position: "absolute", top: "6px", right: "6px", background: "#ef4444", color: "#fff", border: "none", borderRadius: "50%", width: "24px", height: "24px", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", fontSize: "10px" }}
                      >
                        <i className="fa-solid fa-trash-can" />
                      </button>
                    </div>
                  ))}
                </div>

                <div style={{ display: "flex", gap: "10px" }}>
                  {photos.length < 2 && (
                    <button type="button" onClick={() => setShowPhotoPreviewModal(false)} className="btn btn-secondary flex items-center justify-center" style={{ flex: 1, borderRadius: "14px", padding: "12px", fontSize: "0.88rem", fontWeight: 600 }}>
                      <i className="fa-solid fa-camera" /> Snap Back
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => { setShowPhotoPreviewModal(false); submitCard(photos); }}
                    className="btn btn-primary flex items-center justify-center"
                    style={{ flex: 1, borderRadius: "14px", padding: "12px", fontSize: "0.88rem", fontWeight: 700 }}
                  >
                    <i className="fa-solid fa-check" /> Submit {photos.length === 1 ? "Single" : "Double"}
                  </button>
                </div>
              </motion.div>
            </div>
          </>
        )}
      </AnimatePresence>



      {/* Floating Offline Notification Toast for Camera Mode */}
      <AnimatePresence>
        {offlineToastVisible && (
          <div style={{ position: "fixed", top: "24px", left: 0, right: 0, display: "flex", justifyContent: "center", zIndex: 1000, pointerEvents: "none" }}>
            <motion.div
              initial={{ opacity: 0, y: -20, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -20, scale: 0.95 }}
              style={{
                pointerEvents: "auto",
                background: "linear-gradient(135deg, #1e1b4b, #312e81)",
                color: "#ffffff",
                padding: "12px 20px",
                borderRadius: "16px",
                fontSize: "0.88rem",
                fontWeight: 700,
                display: "flex",
                alignItems: "center",
                gap: "10px",
                boxShadow: "0 10px 30px rgba(49, 46, 129, 0.45)",
                border: "1px solid rgba(255, 255, 255, 0.2)",
              }}
            >
              <i className="fa-solid fa-cloud" style={{ color: "var(--accent-bright, #818cf8)" }} />
              <span>Offline: Saved to device outbox. Uploads when online!</span>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Hidden fallback input */}
      <input type="file" accept="image/*,image/heic,image/heif" capture="environment" ref={cameraInputRef} onChange={handleFallbackCameraCapture} style={{ position: "fixed", top: "-1000px", left: "-1000px", opacity: 0, pointerEvents: "none" }} />
    </div>
  );
}
