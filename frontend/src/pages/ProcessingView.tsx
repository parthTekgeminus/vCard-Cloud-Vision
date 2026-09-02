import { useEffect, useState, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { pollJobWithSteps } from "../api";
import type { CardJob } from "../types";

interface ProcessingViewProps {
  frontPreviewUrl: string;
  backPreviewUrl: string | null;
  jobId: string;
  onComplete: (job: CardJob) => void;
  onError: (msg: string, isNotCard?: boolean) => void;
}

const PIPELINE_STEPS = [
  {
    key: "quality_check",
    label: "Validating Card Image",
    desc: "Analyzing clarity, lighting & orientation",
    icon: "fa-solid fa-magnifying-glass",
    overlay: "scan",
  },
  {
    key: "cropping",
    label: "Cropping Card",
    desc: "Detecting card edges & perspective",
    icon: "fa-solid fa-crop-simple",
    overlay: "crop",
  },
  {
    key: "ocr_processing",
    label: "Reading Text (OCR)",
    desc: "Extracting raw text from card images",
    icon: "fa-solid fa-font",
    overlay: "scan",
  },
  {
    key: "extracting",
    label: "AI Extraction",
    desc: "Structuring contact fields with AI model",
    icon: "fa-solid fa-wand-magic-sparkles",
    overlay: "fields",
  },
  {
    key: "review_required",
    label: "Extraction Complete!",
    desc: "Opening contact review form...",
    icon: "fa-solid fa-check",
    overlay: "none",
  },
] as const;

type StepStatus = "pending" | "active" | "complete" | "error";

function getStepStatuses(currentStatus: string): StepStatus[] {
  const stepKeys: string[] = PIPELINE_STEPS.map((s) => s.key);
  const currentIdx = stepKeys.indexOf(currentStatus);

  return PIPELINE_STEPS.map((_, idx) => {
    if (currentStatus === "failed") {
      if (idx <= currentIdx || currentIdx === -1) return "error";
      return "pending";
    }
    if (idx < currentIdx) return "complete";
    if (idx === currentIdx) return "active";
    return "pending";
  });
}

/** Positions for the field-highlight dots (percentage-based). */
const FIELD_DOT_POSITIONS = [
  { top: "18%", left: "15%", delay: 0 },
  { top: "18%", left: "60%", delay: 0.2 },
  { top: "35%", left: "12%", delay: 0.4 },
  { top: "50%", left: "14%", delay: 0.6 },
  { top: "50%", left: "55%", delay: 0.8 },
  { top: "68%", left: "12%", delay: 1.0 },
  { top: "75%", left: "50%", delay: 1.2 },
  { top: "85%", left: "15%", delay: 1.4 },
];

export default function ProcessingView({
  frontPreviewUrl,
  backPreviewUrl,
  jobId,
  onComplete,
  onError,
}: ProcessingViewProps) {
  const [currentStatus, setCurrentStatus] = useState("quality_check");
  const [isFinished, setIsFinished] = useState(false);

  const handleStep = useCallback((status: string) => {
    setCurrentStatus(status);
  }, []);

  useEffect(() => {
    if (!jobId || jobId === "uploading") return;

    let cancelled = false;

    pollJobWithSteps(jobId, handleStep)
      .then((job) => {
        if (cancelled) return;
        if (job.status === "failed") {
          const warning = job.warnings?.[0];
          const isNotCard = job.error === "not_a_card";
          onError(
            warning?.message ?? "Processing failed. Please try again.",
            isNotCard
          );
        } else {
          setIsFinished(true);
          setCurrentStatus("review_required");
          // Brief smooth delay before seamlessly opening form
          setTimeout(() => {
            if (!cancelled) onComplete(job);
          }, 900);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          onError(err instanceof Error ? err.message : "Something went wrong.");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [jobId, handleStep, onComplete, onError]);

  const stepStatuses = getStepStatuses(currentStatus);
  const activeStep = PIPELINE_STEPS.find((s) => s.key === currentStatus);
  const activeOverlay = activeStep?.overlay ?? "none";

  return (
    <div className="processing-view">
      <motion.div
        className="processing-header"
        initial={{ opacity: 0, y: -10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
      >
        <div className="processing-badge">
          <i className="fa-solid fa-bolt" />
          <span>Real-Time AI OCR</span>
        </div>
        <h1>{isFinished ? "Extraction Complete!" : "Processing Card Images…"}</h1>
        <p>{activeStep?.desc ?? "Extracting business information…"}</p>
      </motion.div>

      {/* Card Preview(s) with animated overlays */}
      <motion.div
        className={`processing-card-container ${!backPreviewUrl ? "single-card" : ""}`}
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.5, delay: 0.1 }}
      >
        {frontPreviewUrl ? (
          <CardPreview
            url={frontPreviewUrl}
            label="Front Side"
            overlayType={activeOverlay}
            isFinished={isFinished}
          />
        ) : null}
        {backPreviewUrl && (
          <CardPreview
            url={backPreviewUrl}
            label="Back Side"
            overlayType={activeOverlay}
            isFinished={isFinished}
          />
        )}
      </motion.div>

      {/* Step Timeline */}
      <motion.div
        className="processing-timeline"
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.2 }}
      >
        {PIPELINE_STEPS.map((step, idx) => (
          <div className="timeline-step" key={step.key}>
            <div className="timeline-icon-wrapper">
              <AnimatePresence mode="wait">
                <motion.div
                  key={`${step.key}-${stepStatuses[idx]}`}
                  className={`timeline-icon ${stepStatuses[idx]}`}
                  initial={{ scale: 0.8, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.8, opacity: 0 }}
                  transition={{ type: "spring", stiffness: 300, damping: 20 }}
                >
                  {stepStatuses[idx] === "complete" ? (
                    <i className="fa-solid fa-check" />
                  ) : stepStatuses[idx] === "error" ? (
                    <i className="fa-solid fa-xmark" />
                  ) : (
                    <i className={step.icon} />
                  )}
                </motion.div>
              </AnimatePresence>
              {idx < PIPELINE_STEPS.length - 1 && (
                <div
                  className={`timeline-connector ${
                    stepStatuses[idx] === "complete" ? "filled" : ""
                  }`}
                />
              )}
            </div>
            <div className="timeline-content">
              <div className={`timeline-step-label ${stepStatuses[idx]}`}>
                {step.label}
              </div>
              {stepStatuses[idx] === "active" && (
                <motion.div
                  className="timeline-step-desc"
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.3 }}
                >
                  {step.desc}
                </motion.div>
              )}
            </div>
          </div>
        ))}
      </motion.div>
    </div>
  );
}

/* ── Card Preview with overlays ── */
function CardPreview({
  url,
  label,
  overlayType,
  isFinished,
}: {
  url: string;
  label: string;
  overlayType: string;
  isFinished: boolean;
}) {
  return (
    <div className="processing-card-wrapper">
      <img src={url} alt={`${label} preview`} />
      <span className="processing-card-label">{label}</span>

      <AnimatePresence>
        {/* Scan Line */}
        {overlayType === "scan" && !isFinished && (
          <motion.div
            className="scan-line-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3 }}
          >
            <div className="scan-line" />
          </motion.div>
        )}

        {/* Crop Frame */}
        {overlayType === "crop" && !isFinished && (
          <motion.div
            className="crop-frame-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3 }}
          >
            <motion.div
              className="crop-frame"
              initial={{ width: "100%", height: "100%" }}
              animate={{ width: "88%", height: "85%" }}
              transition={{ duration: 1, ease: "easeInOut" }}
            />
          </motion.div>
        )}

        {/* Field Highlight Dots */}
        {overlayType === "fields" && !isFinished && (
          <div className="field-highlights-overlay">
            {FIELD_DOT_POSITIONS.map((pos, idx) => (
              <motion.div
                key={idx}
                className="field-highlight-dot"
                style={{ top: pos.top, left: pos.left }}
                initial={{ scale: 0, opacity: 0 }}
                animate={{ scale: [0, 1.4, 1], opacity: [0, 1, 0.8] }}
                transition={{
                  delay: pos.delay,
                  duration: 0.6,
                  repeat: Infinity,
                  repeatDelay: 1.6,
                }}
              />
            ))}
          </div>
        )}

        {/* Done checkmark in Purple / Yellow theme */}
        {isFinished && (
          <motion.div
            className="crop-frame-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.4 }}
            style={{ background: "rgba(124, 58, 237, 0.15)" }}
          >
            <motion.div
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              transition={{ type: "spring", stiffness: 200, damping: 15 }}
              style={{
                width: 56,
                height: 56,
                borderRadius: "50%",
                background: "linear-gradient(135deg, #7c3aed, #6d28d9)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#ffffff",
                fontSize: "1.5rem",
                boxShadow: "0 4px 20px rgba(124, 58, 237, 0.45)",
                border: "2px solid #FACE1D",
              }}
            >
              <i className="fa-solid fa-check" />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
