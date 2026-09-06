const DEFAULT_SHUTTER_URL = "/sounds/camera-shutter-sfx.wav";
let shutterBuffer: AudioBuffer | null = null;
let sharedAudioCtx: AudioContext | null = null;
let isPreloading = false;

function getAudioContext(): AudioContext | null {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === "suspended") {
      sharedAudioCtx.resume();
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

// Call this once, early (e.g. on app mount or first user interaction)
export async function preloadShutterSound(url = DEFAULT_SHUTTER_URL): Promise<void> {
  if (shutterBuffer || isPreloading) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  isPreloading = true;
  try {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to fetch sound: ${response.status}`);
    }
    const arrayBuffer = await response.arrayBuffer();
    shutterBuffer = await ctx.decodeAudioData(arrayBuffer);
  } catch (err) {
    console.warn("Could not preload shutter sound:", err);
  } finally {
    isPreloading = false;
  }
}

export function playShutterSound(url = DEFAULT_SHUTTER_URL): void {
  try {
    const ctx = getAudioContext();
    if (ctx && shutterBuffer) {
      if (ctx.state === "suspended") {
        ctx.resume();
      }
      const source = ctx.createBufferSource();
      source.buffer = shutterBuffer;
      source.connect(ctx.destination);
      source.start();
    } else {
      // Fallback: direct HTML5 Audio playback if buffer is still loading
      const audio = new Audio(url);
      audio.play().catch(() => {});
      if (!shutterBuffer) {
        preloadShutterSound(url);
      }
    }

    // Tactile haptic feedback on mobile devices
    if (typeof navigator !== "undefined" && "vibrate" in navigator) {
      try {
        navigator.vibrate([18, 30, 22]);
      } catch {
        // Silently ignore vibration permission issues
      }
    }
  } catch (err) {
    console.warn("Could not play camera shutter sound:", err);
  }
}

// Automatically initiate preload early so it's ready before first camera capture
if (typeof window !== "undefined") {
  if ("requestIdleCallback" in window) {
    (window as unknown as { requestIdleCallback: (cb: () => void) => void }).requestIdleCallback(() => {
      preloadShutterSound();
    });
  } else {
    setTimeout(() => preloadShutterSound(), 500);
  }
}