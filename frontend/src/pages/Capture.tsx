import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Camera, Upload, X, ScanLine, RotateCw, ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  createCardJob,
  pollJobWithSteps,
  saveCardSnapshot,
} from "@/api";
import { useAuth } from "@/context/AuthContext";
import { enqueueOfflineJob } from "@/services/offlineQueue";
import { notifyQueueChanged } from "@/services/syncEngine";
import { playShutterSound, preloadShutterSound } from "@/utils/audio";

const STAGE_LABELS: Record<string, string> = {
  queued: "Queued for scanning…",
  uploaded: "Preparing card images…",
  quality_check: "Checking card image quality…",
  cropping: "Aligning business card…",
  ocr_processing: "Reading text from card…",
  extracting: "Extracting contact details…",
};

async function verifyImageResolution(file: Blob): Promise<void> {
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width < 120 || bitmap.height < 120) {
      throw new Error("Image resolution is too low. Use a clearer photo.");
    }
  } finally {
    bitmap.close();
  }
}

export default function Capture() {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const state = (location.state as { mode?: "upload" | "camera"; uploadedFiles?: File[] } | null) || null;
  const queryMode = searchParams.get("mode");
  const initialMode =
    queryMode === "camera" || state?.mode === "camera" ? "camera" : "upload";

  const [files, setFiles] = useState<File[]>([]);
  const [urls, setUrls] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [camera, setCamera] = useState(initialMode === "camera");
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState("");

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const nativeCameraRef = useRef<HTMLInputElement>(null);
  const initialFilesHandled = useRef(false);

  useEffect(() => {
    preloadShutterSound();
  }, []);

  useEffect(() => {
    if (state?.uploadedFiles?.length && !initialFilesHandled.current) {
      initialFilesHandled.current = true;
      setFiles(state.uploadedFiles.slice(0, 2));
      setCamera(false);
    }
  }, [state]);

  useEffect(() => {
    const next = files.map((f) => URL.createObjectURL(f));
    setUrls(next);
    return () => next.forEach((u) => URL.revokeObjectURL(u));
  }, [files]);

  useEffect(() => {
    if (!camera) return;
    let active = true;

    const openCamera = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError("Camera access is unavailable. Choose a photo or use your device camera.");
        setCamera(false);
        return;
      }
      try {
        let s: MediaStream;
        try {
          s = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
            audio: false,
          });
        } catch {
          s = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }
        if (!active) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = s;
        if (videoRef.current) {
          videoRef.current.srcObject = s;
        }
      } catch {
        if (active) {
          setError("Camera access is unavailable. Choose a photo or use your device camera.");
          setCamera(false);
        }
      }
    };

    void openCamera();

    return () => {
      active = false;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [camera]);

  function fireSnapshot(file: File) {
    if (typeof navigator !== "undefined" && navigator.onLine) {
      void saveCardSnapshot(file);
    }
  }

  function choose(list: FileList | null) {
    if (!list) return;
    const selected = Array.from(list);
    if (files.length + selected.length > 2) {
      setError("Select at most two images for a single card.");
      return;
    }
    if (selected.some((f) => f.size > 10 * 1024 * 1024)) {
      setError("Use images smaller than 10 MB.");
      return;
    }
    selected.forEach((file) => fireSnapshot(file));
    setFiles((prev) => [...prev, ...selected]);
    setError("");
    setCamera(false);
  }

  function shutter() {
    playShutterSound();
    const v = videoRef.current;
    if (!v?.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    canvas.getContext("2d")?.drawImage(v, 0, 0);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `card_side_${files.length + 1}.jpg`, {
          type: "image/jpeg",
        });
        fireSnapshot(file);
        setFiles((prev) => [...prev, file]);
        setCamera(false);
      },
      "image/jpeg",
      0.95,
    );
  }

  async function rotate(index: number) {
    const f = files[index];
    if (!f) return;
    const bitmap = await createImageBitmap(f);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.height;
    canvas.height = bitmap.width;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      bitmap.close();
      return;
    }
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
    bitmap.close();

    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        setFiles((prev) =>
          prev.map((item, j) =>
            j === index ? new File([blob], item.name, { type: "image/jpeg" }) : item,
          ),
        );
      },
      "image/jpeg",
      0.95,
    );
  }

  async function submit() {
    if (!files.length || busy) return;
    setBusy(true);
    setError("");

    try {
      for (const file of files) {
        await verifyImageResolution(file);
      }

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        await enqueueOfflineJob(
          files[0],
          files[1] || null,
          files[0].name,
          files[1]?.name,
          user?.id,
        );
        notifyQueueChanged();
        toast.success("Scan saved on this device. It will sync when you’re online.");
        navigate("/");
        return;
      }

      setStage("Saving card images…");
      let job: { job_id: string; status: string };
      try {
        job = await createCardJob(files);
      } catch (uploadErr) {
        // Only fall back to offline outbox if network connectivity dropped mid-upload
        if (typeof navigator !== "undefined" && !navigator.onLine) {
          await enqueueOfflineJob(
            files[0],
            files[1] || null,
            files[0].name,
            files[1]?.name,
            user?.id,
          );
          notifyQueueChanged();
          toast.success("Connection lost — saved scan on this device for later sync.");
          navigate("/");
          return;
        }
        throw uploadErr;
      }

      setStage("Reading and extracting card details…");
      try {
        const result = await pollJobWithSteps(job.job_id, (status) => {
          setStage(STAGE_LABELS[status] || "Reading and extracting card details…");
        });
        if (result.status === "failed") {
          toast.error(
            result.warnings?.[0]?.message || result.error || "Scan needs attention",
          );
        }
      } catch (pollErr) {
        toast.error(pollErr instanceof Error ? pollErr.message : "Scan needs attention");
      }

      queryClient.invalidateQueries();
      navigate(`/review/${job.job_id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to scan card");
    } finally {
      setBusy(false);
      setStage("");
    }
  }

  return (
    <main className="page">
      <div className="page-heading">
        <div className="back-heading">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Back to dashboard"
            onClick={() => navigate("/")}
          >
            <ArrowLeft />
          </Button>
          <h1>Scan Business Card</h1>
        </div>
      </div>

      <p className="muted">{files.length ? "Front & back" : "Single-sided or double-sided"}</p>

      <input
        className="file-input"
        ref={inputRef}
        type="file"
        accept="image/*,image/heic,image/heif"
        multiple
        onChange={(e) => {
          choose(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        className="file-input"
        ref={nativeCameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => {
          choose(e.target.files);
          e.target.value = "";
        }}
      />

      {camera ? (
        <div className="capture-zone">
          <video ref={videoRef} autoPlay playsInline muted />
          <div className="capture-actions">
            <Button type="button" onClick={shutter} disabled={files.length >= 2}>
              <Camera />
              Capture Photo
            </Button>
            <Button type="button" variant="outline" onClick={() => setCamera(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : files.length === 0 ? (
        <div className="capture-zone">
          <ScanLine />
          <h2>Add a business card</h2>
          <div className="capture-actions">
            <Button type="button" onClick={() => setCamera(true)}>
              <Camera />
              Camera
            </Button>
            <Button type="button" variant="outline" onClick={() => inputRef.current?.click()}>
              <Upload />
              Upload Photos
            </Button>
          </div>
          <Button
            type="button"
            variant="link"
            size="sm"
            onClick={() => nativeCameraRef.current?.click()}
          >
            Use device camera
          </Button>
        </div>
      ) : (
        <>
          <div className="photo-grid">
            {urls.map((url, i) => (
              <div className="photo" key={url}>
                <img src={url} alt={i === 0 ? "Front image preview" : "Back image preview"} />
                <Button
                  type="button"
                  size="icon"
                  variant="outline"
                  aria-label="Remove image"
                  onClick={() => setFiles((prev) => prev.filter((_, j) => j !== i))}
                >
                  <X />
                </Button>
                <div className="toolbar">
                  <p>{i === 0 ? "Front" : "Back"}</p>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => rotate(i)}
                    title="Rotate image"
                    aria-label="Rotate image"
                  >
                    <RotateCw />
                  </Button>
                </div>
              </div>
            ))}
          </div>

          <div className="capture-actions">
            {files.length < 2 && (
              <>
                <Button type="button" variant="outline" onClick={() => setCamera(true)}>
                  <Camera />
                  Capture Back
                </Button>
                <Button type="button" variant="outline" onClick={() => inputRef.current?.click()}>
                  <Upload />
                  Add Back
                </Button>
              </>
            )}
            <Button type="button" disabled={busy} onClick={submit}>
              <ScanLine />
              {busy ? "Processing…" : "Scan Card"}
            </Button>
          </div>
        </>
      )}

      {error && (
        <p className="error-notice" role="alert">
          {error}
        </p>
      )}

      {busy && (
        <div className="loading-page">
          <div className="spinner" />
          <p className="muted" role="status">
            {stage}
          </p>
        </div>
      )}
    </main>
  );
}
