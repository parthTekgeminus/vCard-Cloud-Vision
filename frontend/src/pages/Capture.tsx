import { useState, useCallback, useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { createDraftJob, startJobScan, pollJobUntilReady } from "../api";
import type { CardJob } from "../types";
import ProcessingView from "./ProcessingView";
type Stage = "idle" | "processing" | "error" | "not_a_card";

/** Rotates an image file 90deg via canvas and returns a new File. */
async function rotateFile(file: File, degrees: number): Promise<File> {
  const bitmap = await createImageBitmap(file);
  const swap = Math.abs(degrees % 180) === 90;
  const canvas = document.createElement("canvas");
  canvas.width = swap ? bitmap.height : bitmap.width;
  canvas.height = swap ? bitmap.width : bitmap.height;
  const ctx = canvas.getContext("2d")!;
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((degrees * Math.PI) / 180);
  ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
  const blob: Blob = await new Promise((resolve) =>
    canvas.toBlob((b) => resolve(b!), file.type || "image/jpeg")
  );
  return new File([blob], file.name, { type: file.type || "image/jpeg" });
}

interface CardSide {
  file: File | null;
  previewUrl: string | null;
}

const emptySide: CardSide = { file: null, previewUrl: null };

export default function Capture() {
  const location = useLocation();
  const initialFiles = location.state?.files as File[] | undefined;

const [front, setFront] = useState<CardSide>(() => {
  const f = initialFiles?.[0];
  return f ? { file: f, previewUrl: URL.createObjectURL(f) } : emptySide;
});
const [back, setBack] = useState<CardSide>(() => {
  const f = initialFiles?.[1];
  return f ? { file: f, previewUrl: URL.createObjectURL(f) } : emptySide;
});
const [stage, setStage] = useState<Stage>("idle");
const [errorMsg, setErrorMsg] = useState<string | null>(null);
const [jobId, setJobId] = useState<string | null>(null);
const [draftJobId, setDraftJobId] = useState<string | null>(null);
const navigate = useNavigate();
const autoSubmit = location.state?.autoSubmit as boolean | undefined;

  const submitFile = useCallback(async (frontFile: File, backFile?: File, existingDraftId?: string | null) => {
    setStage("processing");
    setJobId("uploading"); // Truthy jobId so ProcessingView renders
    setErrorMsg(null);
    try {
      let finalJobId = existingDraftId;
      if (!finalJobId) {
        const filesToSend = backFile ? [frontFile, backFile] : [frontFile];
        const draft = await createDraftJob(filesToSend);
        finalJobId = draft.job_id;
      }
      const { job_id, status } = await startJobScan(finalJobId!);

      if (status === "failed") {
        const job = await pollJobUntilReady(job_id).catch(() => null);
        const warning = job?.warnings?.[0];
        const isNotCard = (job as any)?.error === "not_a_card";
        if (isNotCard) {
          setStage("not_a_card");
          setErrorMsg(warning?.message ?? "Not a card.");
        } else {
          throw new Error(warning?.message ?? "That image couldn't be processed.");
        }
        return;
      }

      setJobId(job_id);
    } catch (err) {
      setStage("error");
      setErrorMsg(err instanceof Error ? err.message : "Something went wrong.");
    }
  }, []);

  // Background draft sync
  useEffect(() => {
    if (autoSubmit || !front.file) return;
    
    let isSubscribed = true;
    const filesToSend = back.file ? [front.file, back.file] : [front.file];
    
    createDraftJob(filesToSend).then((draft) => {
      if (isSubscribed) {
        setDraftJobId(draft.job_id);
      }
    }).catch(err => {
      console.error("Draft sync failed:", err);
    });
    
    return () => {
      isSubscribed = false;
    };
  }, [front.file, back.file, autoSubmit]);

  useEffect(() => {
    if (initialFiles && initialFiles.length > 0) {
      const f1 = initialFiles[0];
      const f2 = initialFiles[1];

      setFront((prev) => {
        if (prev.previewUrl) URL.revokeObjectURL(prev.previewUrl);
        return f1 ? { file: f1, previewUrl: URL.createObjectURL(f1) } : emptySide;
      });
      setBack((prev) => {
        if (prev.previewUrl) URL.revokeObjectURL(prev.previewUrl);
        return f2 ? { file: f2, previewUrl: URL.createObjectURL(f2) } : emptySide;
      });

      if (autoSubmit) {
        submitFile(f1, f2);
      }

      // Clear location state so reloading doesn't re-trigger
      navigate('.', { replace: true, state: {} });
    }
  }, [initialFiles, autoSubmit, navigate, submitFile]);

function setSide(side: "front" | "back", f: File | null) {
  const setter = side === "front" ? setFront : setBack;
  const current = side === "front" ? front : back;
  setErrorMsg(null);
  if (current.previewUrl) URL.revokeObjectURL(current.previewUrl);
  setter({ file: f, previewUrl: f ? URL.createObjectURL(f) : null });
}

async function rotateSide(side: "front" | "back", direction: 1 | -1) {
  const current = side === "front" ? front : back;
  if (!current.file) return;
  const rotated = await rotateFile(current.file, direction * 90);
  setSide(side, rotated);
}

const hasAnyFile = front.file !== null;
const hasBothSides = front.file !== null && back.file !== null;

async function submit() {
  if (front.file) {
    await submitFile(front.file, back.file || undefined, draftJobId);
  }
}

const handleProcessingComplete = useCallback(
  (job: CardJob) => {
    navigate(`/review/${job.job_id}`);
  },
  [navigate]
);

const handleProcessingError = useCallback(
  (msg: string, isNotCard?: boolean) => {
    if (isNotCard) {
      setStage("not_a_card");
    } else {
      setStage("error");
    }
    setErrorMsg(msg);
  },
  []
);

function resetAll() {
  if (front.previewUrl) URL.revokeObjectURL(front.previewUrl);
  if (back.previewUrl) URL.revokeObjectURL(back.previewUrl);
  setFront(emptySide);
  setBack(emptySide);
  setErrorMsg(null);
  setJobId(null);
  setDraftJobId(null);
  setStage("idle");
}

// ── Not-a-Card Error View ──
if (stage === "not_a_card") {
  return (
    <div className="capture">
      <AnimatePresence>
        <motion.div
          className="not-a-card-error"
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ type: "spring", stiffness: 200, damping: 20 }}
        >
          <div className="not-a-card-icon">
            <i className="fa-solid fa-image-portrait" />
          </div>
          <h2>Not a Business Card</h2>
          <p>
            {errorMsg ||
              "The image uploaded does not seem like a business card. Please upload a clear photo of a visiting card."}
          </p>
          <button className="btn btn-primary btn-wide" onClick={resetAll}>
            <i className="fa-solid fa-arrow-rotate-left" /> Try Again
          </button>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

// ── Animated Processing View ──
if (stage === "processing" && jobId && front.previewUrl) {
  return (
    <div className="capture">
      <ProcessingView
        frontPreviewUrl={front.previewUrl}
        backPreviewUrl={back.previewUrl}
        jobId={jobId}
        onComplete={handleProcessingComplete}
        onError={handleProcessingError}
      />
    </div>
  );
}



// ── Default Upload View ──
return (
  <div className="capture">
    <h1 style={{ fontSize: '1.75rem', fontWeight: 800, letterSpacing: '-0.03em' }}>Scan a Card</h1>
    <p className="subtle">
      Upload front side, and optionally the back side for a more complete extraction.
    </p>

    <div className="card-sides">
      {/* FRONT SIDE */}
      <CardSideUpload
        label="Front Side"
        required
        side={front}
        onFile={(f) => setSide("front", f)}
        onRotate={(d) => rotateSide("front", d)}
        onClear={() => setSide("front", null)}
      />

      {/* BACK SIDE */}
      <CardSideUpload
        label="Back Side"
        required={false}
        side={back}
        onFile={(f) => setSide("back", f)}
        onRotate={(d) => rotateSide("back", d)}
        onClear={() => setSide("back", null)}
      />
    </div>

    {hasAnyFile && (
      <div className="capture-bottom">
        <button
          className="btn btn-primary btn-wide"
          onClick={submit}
        >
          {(stage === "idle" || stage === "error") &&
            (hasBothSides ? "Scan both sides" : "Scan front side only")}
        </button>
        <button className="btn btn-ghost btn-sm" onClick={resetAll} style={{ marginTop: 8 }}>
          Start over
        </button>
      </div>
    )}

    {stage === "error" && errorMsg && <p className="error-text">{errorMsg}</p>}
  </div>
  );
}

/** Reusable upload slot for a card side. */
function CardSideUpload({
  label,
  required,
  side,
  onFile,
  onRotate,
  onClear,
}: {
  label: string;
  required: boolean;
  side: CardSide;
  onFile: (f: File) => void;
  onRotate: (d: 1 | -1) => void;
  onClear: () => void;
}) {
  return (
    <div className={`card-side ${side.file ? "has-image" : ""}`}>
      <div className="card-side-label">
        {label}
        {required && <span className="required-badge">Required</span>}
        {!required && <span className="optional-badge">Optional</span>}
      </div>

      {!side.previewUrl ? (
        <div className="card-side-empty">
          <div className="upload-zone">
            <span className="upload-icon"><i className="fa-solid fa-camera"></i></span>
            <p className="upload-text">Drop image here or</p>
            <div className="capture-actions">
              <label className="btn btn-primary btn-sm">
                Take photo
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  capture="environment"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onFile(f);
                    e.target.value = "";
                  }}
                />
              </label>
              <label className="btn btn-secondary btn-sm">
                Upload file
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onFile(f);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>
          </div>
        </div>
      ) : (
        <div className="card-side-preview">
          <img src={side.previewUrl} alt={`${label} preview`} className="preview-img" />
          <div className="capture-actions">
            <button className="btn btn-ghost btn-sm" onClick={() => onRotate(-1)}><i className="fa-solid fa-rotate-left"></i> Rotate</button>
            <button className="btn btn-ghost btn-sm" onClick={() => onRotate(1)}><i className="fa-solid fa-rotate-right"></i> Rotate</button>
            <button className="btn btn-ghost btn-sm" onClick={onClear}><i className="fa-solid fa-xmark"></i> Remove</button>
          </div>
        </div>
      )}
    </div>
  );
}
