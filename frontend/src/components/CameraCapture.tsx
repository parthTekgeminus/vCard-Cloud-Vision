import { useEffect, useRef, useState } from "react";
import {
  Check,
  Images,
  RectangleHorizontal,
  RectangleVertical,
  X,
  Zap,
  ZapOff,
} from "lucide-react";
import { playShutterSound } from "@/utils/audio";

interface Props {
  side: "front" | "back";
  frontPreviewUrl?: string;
  onCapture: (file: File) => void;
  onGallery: () => void;
  onSkip?: () => void;
  onClose: () => void;
  onError: (message: string) => void;
}

export default function CameraCapture({
  side,
  frontPreviewUrl,
  onCapture,
  onGallery,
  onSkip,
  onClose,
  onError,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const busyRef = useRef(false);
  const torchBusyRef = useRef(false);
  const sessionRef = useRef(0);
  const flashTimerRef = useRef<number | null>(null);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const [ready, setReady] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [portraitFrame, setPortraitFrame] = useState(false);
  const [flash, setFlash] = useState(false);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (dlg && !dlg.open) {
      dlg.showModal();
    }

    sessionRef.current += 1;
    let active = true;

    const preventZoom = (e: Event) => e.preventDefault();
    const preventCtrlWheel = (e: WheelEvent) => {
      if (e.ctrlKey) e.preventDefault();
    };
    const gestureEvents = ["gesturestart", "gesturechange", "gestureend"] as const;
    if (dlg) {
      gestureEvents.forEach((type) =>
        dlg.addEventListener(type, preventZoom, { passive: false }),
      );
      dlg.addEventListener("wheel", preventCtrlWheel, { passive: false });
    }

    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        onErrorRef.current(
          "Camera access is unavailable. Choose a photo instead.",
        );
        return;
      }
      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: "environment" },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const track = stream.getVideoTracks()[0];
        const caps = (track.getCapabilities?.() ?? {}) as {
          torch?: boolean;
          focusMode?: string[];
        };
        setTorchSupported(Boolean(caps.torch));

        if (caps.focusMode?.includes("continuous")) {
          track
            .applyConstraints({
              advanced: [
                {
                  focusMode: "continuous",
                } as unknown as MediaTrackConstraintSet,
              ],
            })
            .catch(() => {
              /* ignore if device rejects focus constraint */
            });
        }

        if (videoRef.current) videoRef.current.srcObject = stream;
      } catch {
        if (active) {
          onErrorRef.current(
            "Camera access is unavailable. Choose a photo instead.",
          );
        }
      }
    })();

    return () => {
      active = false;
      sessionRef.current += 1;
      torchBusyRef.current = false;
      if (dlg) {
        gestureEvents.forEach((type) =>
          dlg.removeEventListener(type, preventZoom),
        );
        dlg.removeEventListener("wheel", preventCtrlWheel);
      }
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      if (dlg?.open) {
        dlg.close();
      }
    };
  }, []);

  interface CropBox {
    nx: number;
    ny: number;
    nw: number;
    nh: number;
    vidW: number;
    vidH: number;
  }

  function getNormalizedFrameBox(
    v: HTMLVideoElement,
    frame: HTMLDivElement | null,
    margin = 0.08,
  ): CropBox | null {
    if (!frame || !v.videoWidth || !v.videoHeight) return null;
    const vr = v.getBoundingClientRect();
    const fr = frame.getBoundingClientRect();
    if (!vr.width || !vr.height || !fr.width || !fr.height) return null;

    // Undo object-fit: cover scaling on <video>
    const scale = Math.max(vr.width / v.videoWidth, vr.height / v.videoHeight);
    const renderW = v.videoWidth * scale;
    const renderH = v.videoHeight * scale;
    const offsetX = (renderW - vr.width) / 2;
    const offsetY = (renderH - vr.height) / 2;

    const padW = fr.width * margin;
    const padH = fr.height * margin;

    const left = Math.max(0, fr.left - vr.left + offsetX - padW);
    const top = Math.max(0, fr.top - vr.top + offsetY - padH);
    const right = Math.min(renderW, fr.right - vr.left + offsetX + padW);
    const bottom = Math.min(renderH, fr.bottom - vr.top + offsetY + padH);

    return {
      nx: left / renderW,
      ny: top / renderH,
      nw: Math.max(0.05, (right - left) / renderW),
      nh: Math.max(0.05, (bottom - top) / renderH),
      vidW: v.videoWidth,
      vidH: v.videoHeight,
    };
  }

  function drawVideoFrameToCanvas(
    v: HTMLVideoElement,
    box: CropBox | null,
  ): HTMLCanvasElement | null {
    const rawSx = box ? Math.max(0, Math.round(box.nx * v.videoWidth)) : 0;
    const rawSy = box ? Math.max(0, Math.round(box.ny * v.videoHeight)) : 0;
    const rawSw = box
      ? Math.min(v.videoWidth - rawSx, Math.round(box.nw * v.videoWidth))
      : v.videoWidth;
    const rawSh = box
      ? Math.min(v.videoHeight - rawSy, Math.round(box.nh * v.videoHeight))
      : v.videoHeight;

    const useBox = Boolean(box) && rawSw >= 150 && rawSh >= 150;
    const sx = useBox ? rawSx : 0;
    const sy = useBox ? rawSy : 0;
    const sw = useBox ? rawSw : v.videoWidth;
    const sh = useBox ? rawSh : v.videoHeight;
    if (sw < 1 || sh < 1) return null;

    const canvas = document.createElement("canvas");
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(v, sx, sy, sw, sh, 0, 0, sw, sh);
    return canvas;
  }

  function closeSessionWith(cb: () => void) {
    sessionRef.current += 1;
    cb();
  }

  async function shutter() {
    const v = videoRef.current;
    if (!v?.videoWidth || busyRef.current) return;
    busyRef.current = true;
    const session = sessionRef.current;
    const box = getNormalizedFrameBox(v, frameRef.current);

    // Grab the rendered frame synchronously at tap time so delayed hardware
    // takePhoto() pipelines cannot snap after the user moves the phone.
    const canvas = drawVideoFrameToCanvas(v, box);
    if (!canvas) {
      busyRef.current = false;
      return;
    }

    v.pause();
    playShutterSound();
    setFlash(true);
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
    }
    flashTimerRef.current = window.setTimeout(() => setFlash(false), 160);

    try {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.94),
      );
      if (!blob || session !== sessionRef.current) {
        if (session === sessionRef.current) {
          v.play().catch(() => {});
        }
        return;
      }
      onCapture(
        new File([blob], `card_side_${side === "front" ? 1 : 2}.jpg`, {
          type: blob.type || "image/jpeg",
        }),
      );
      if (side === "front" && session === sessionRef.current) {
        v.play().catch(() => {});
      }
    } finally {
      busyRef.current = false;
    }
  }

  async function toggleTorch() {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || torchBusyRef.current) return;
    torchBusyRef.current = true;
    const session = sessionRef.current;
    const nextTorch = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: nextTorch } as unknown as MediaTrackConstraintSet],
      });
      if (session === sessionRef.current) {
        setTorchOn(nextTorch);
      }
    } catch {
      /* torch not actually available */
    } finally {
      torchBusyRef.current = false;
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="cam"
      aria-label={`Scan ${side} of the card`}
      onCancel={(e) => {
        e.preventDefault();
        closeSessionWith(onClose);
      }}
    >
      <video
        ref={videoRef}
        className="cam-video"
        autoPlay
        playsInline
        muted
        onPlaying={() => setReady(true)}
      />

      <div className="cam-stage">
        <div
          ref={frameRef}
          className={`cam-frame${portraitFrame ? " portrait" : ""}`}
          aria-hidden="true"
        >
          <i />
          <i />
          <i />
          <i />
        </div>
        {side === "back" && (
          <div className="cam-captured-pill" role="status" aria-live="polite">
            {frontPreviewUrl && (
              <img src={frontPreviewUrl} alt="" aria-hidden="true" />
            )}
            <Check aria-hidden="true" />
            <span>Front captured</span>
          </div>
        )}
        <p className="cam-hint">
          {side === "front"
            ? "Fit the front of the card inside the frame."
            : "Flip the card inside the frame for the back, or skip."}
        </p>
      </div>

      <header className="cam-top">
        <button
          type="button"
          className="cam-btn"
          onClick={() => closeSessionWith(onClose)}
          aria-label="Close camera"
        >
          <X aria-hidden="true" />
        </button>
        <span className="cam-title">
          {side === "front" ? "Front side (1/2)" : "Back side (2/2)"}
        </span>
        <div className="cam-top-actions">
          <button
            type="button"
            className="cam-btn"
            onClick={() => setPortraitFrame((v) => !v)}
            aria-pressed={portraitFrame}
            aria-label={
              portraitFrame
                ? "Switch to horizontal card frame"
                : "Switch to vertical card frame"
            }
            title={
              portraitFrame ? "Horizontal card frame" : "Vertical card frame"
            }
          >
            {portraitFrame ? (
              <RectangleHorizontal aria-hidden="true" />
            ) : (
              <RectangleVertical aria-hidden="true" />
            )}
          </button>
          {torchSupported && (
            <button
              type="button"
              className="cam-btn"
              onClick={toggleTorch}
              aria-pressed={torchOn}
              aria-label="Toggle light"
            >
              {torchOn ? (
                <Zap aria-hidden="true" />
              ) : (
                <ZapOff aria-hidden="true" />
              )}
            </button>
          )}
        </div>
      </header>

      <footer className="cam-bottom">
        <button
          type="button"
          className="cam-btn cam-gallery"
          onClick={() => closeSessionWith(onGallery)}
          aria-label="Choose from gallery"
        >
          <Images aria-hidden="true" />
        </button>
        <button
          type="button"
          className="cam-shutter"
          onClick={() => void shutter()}
          disabled={!ready}
          aria-label={
            side === "front" ? "Capture front photo" : "Capture back photo"
          }
        >
          <span />
        </button>
        {side === "back" ? (
          <button
            type="button"
            className="cam-skip"
            onClick={() => closeSessionWith(onSkip ?? onClose)}
            aria-label="Skip back side and use front photo only"
          >
            Skip
          </button>
        ) : (
          <span />
        )}
      </footer>

      {flash && <div className="cam-flash" />}
    </dialog>
  );
}
