/**
 * Tiny WebAudio sound effects. No asset files: each cue is a short oscillator
 * envelope. The enabled flag is persisted in localStorage and defaults to
 * **off**: sound is opt-in (docs/research/D04, D12 — avoid surprise audio).
 */

export type SoundCue = "select" | "open" | "enter" | "exit" | "error";

const STORAGE_KEY = "filequest.sound.enabled";

let context: AudioContext | null = null;

export function isSoundEnabled(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === "on";
  } catch {
    return false;
  }
}

export function setSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, enabled ? "on" : "off");
  } catch {
    /* storage is optional */
  }
}

function getContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!context) {
    context = new Ctor();
  }
  if (context.state === "suspended") {
    void context.resume().catch(() => undefined);
  }
  return context;
}

function tone(
  ctx: AudioContext,
  frequency: number,
  start: number,
  duration: number,
  type: OscillatorType,
  volume: number,
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(frequency, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + duration + 0.02);
}

/** Play one short UI cue. Safe to call often; failures are ignored. */
export function playSound(cue: SoundCue): void {
  if (!isSoundEnabled()) return;
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime + 0.01;
  switch (cue) {
    case "select":
      tone(ctx, 520, now, 0.07, "square", 0.03);
      break;
    case "open":
      tone(ctx, 440, now, 0.09, "square", 0.035);
      tone(ctx, 660, now + 0.08, 0.11, "square", 0.03);
      break;
    case "enter":
      tone(ctx, 392, now, 0.12, "triangle", 0.04);
      tone(ctx, 523, now + 0.1, 0.14, "triangle", 0.035);
      tone(ctx, 659, now + 0.2, 0.18, "triangle", 0.03);
      break;
    case "exit":
      tone(ctx, 523, now, 0.1, "triangle", 0.035);
      tone(ctx, 392, now + 0.08, 0.16, "triangle", 0.03);
      break;
    case "error":
      tone(ctx, 220, now, 0.16, "sawtooth", 0.03);
      tone(ctx, 165, now + 0.12, 0.2, "sawtooth", 0.025);
      break;
  }
}
