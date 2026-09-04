/**
 * Audio synthesis utility for camera shutter sounds and tactile haptic feedback.
 * Uses Web Audio API directly — zero external dependencies, 0ms latency, 100% offline.
 */

let sharedAudioCtx: AudioContext | null = null;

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

/**
 * Synthesizes a realistic dual-curtain mechanical camera shutter click ("ka-chick")
 * with a low mechanical body resonance and accompanying subtle device haptics.
 */
export function playShutterSound(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;

    // Helper: generate a bandpass-filtered noise burst (shutter blade friction/snap)
    // Ramps in over ~1.5ms instead of jumping straight to peak gain, avoiding a
    // digital "tick" at the very start of the burst.
    const playNoiseBurst = (
      startTime: number,
      duration: number,
      centerFreq: number,
      q: number,
      peakGain: number
    ) => {
      const bufferSize = Math.max(1, Math.floor(ctx.sampleRate * duration));
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const output = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        output[i] = Math.random() * 2 - 1;
      }

      const noiseSource = ctx.createBufferSource();
      noiseSource.buffer = buffer;

      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(centerFreq, startTime);
      filter.Q.setValueAtTime(q, startTime);

      const gain = ctx.createGain();
      const rampIn = Math.min(0.0015, duration * 0.2);
      gain.gain.setValueAtTime(0.0001, startTime);
      gain.gain.linearRampToValueAtTime(peakGain, startTime + rampIn);
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

      noiseSource.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);

      noiseSource.start(startTime);
      noiseSource.stop(startTime + duration);
      noiseSource.onended = () => {
        noiseSource.disconnect();
        filter.disconnect();
        gain.disconnect();
      };
    };

    // Helper: generate an acoustic mechanical click/thud with rapid pitch decay
    const playMechanicalClack = (
      startTime: number,
      duration: number,
      startFreq: number,
      endFreq: number,
      peakGain: number,
      waveform: OscillatorType = "triangle"
    ) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = waveform;
      osc.frequency.setValueAtTime(startFreq, startTime);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + duration);

      gain.gain.setValueAtTime(peakGain, startTime);
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(startTime);
      osc.stop(startTime + duration);
      osc.onended = () => {
        osc.disconnect();
        gain.disconnect();
      };
    };

    // Stage 0: Low mechanical body resonance — the mirror box/mechanism thunk
    // that underlies both curtain clicks in a real SLR/mirrorless shutter.
    // Sits low and short so it reads as "body," not as a separate note.
    playMechanicalClack(now, 0.06, 180, 55, 0.35, "sine");

    // Stage 1: Front curtain releases (mirror flip & open click) — slightly
    // softer/duller than the second click, as if damped by the mirror mechanism.
    playMechanicalClack(now, 0.035, 620, 110, 0.6);
    playNoiseBurst(now, 0.03, 1600, 2.2, 0.65);

    // Stage 2: Rear curtain snaps shut (~52ms later) — sharper and slightly
    // louder, since a taut curtain snap is crisper than the initial release.
    const secondClickTime = now + 0.052;
    playMechanicalClack(secondClickTime, 0.028, 900, 170, 0.6);
    playNoiseBurst(secondClickTime, 0.032, 2500, 3, 0.9);

    // Subtle vibration haptics on supported mobile devices
    if (typeof navigator !== "undefined" && "vibrate" in navigator) {
      try {
        navigator.vibrate([18, 30, 22]);
      } catch {
        // Silently catch unsupported vibration states
      }
    }
  } catch (err) {
    console.warn("Could not play camera shutter sound:", err);
  }
}