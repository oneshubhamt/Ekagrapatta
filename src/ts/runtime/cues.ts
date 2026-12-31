/* =========================================================================
 * 3E. BROWSER HARDWARE CUES (SCREEN WAKE LOCK & WEB AUDIO CHIME)
 * ========================================================================= */
import { state } from '../core/store';
import type { AudioContextStateWithInterrupted, PlatformWindow } from '../types/index';

type ChimeKind = 'focus-done' | 'rest-done';

let wakeLock: WakeLockSentinel | null = null;
let wakeLockPending = false;
let cuesEpoch = 0;

export async function acquireWakeLock(isActiveFn: () => boolean = () => true): Promise<void> {
  if (!isActiveFn() || document.hidden || wakeLock || wakeLockPending || !navigator.wakeLock?.request) return;
  const startEpoch = cuesEpoch;
  wakeLockPending = true;
  try {
    const sentinel = await navigator.wakeLock.request('screen');
    if (startEpoch !== cuesEpoch || !isActiveFn() || document.hidden || wakeLock) {
      sentinel.release().catch(() => {});
      return;
    }
    wakeLock = sentinel;
    sentinel.addEventListener('release', () => {
      if (wakeLock === sentinel) wakeLock = null;
    });
  } catch (_err) {
    /* ignore */
  } finally {
    wakeLockPending = false;
  }
}

export function releaseWakeLock(): void {
  if (!wakeLock) return;
  const ref = wakeLock;
  wakeLock = null;
  ref.release().catch(() => {});
}

let audioCtx: AudioContext | null = null;

function getAudioState(ctx: AudioContext): AudioContextStateWithInterrupted {
  return ctx.state as AudioContextStateWithInterrupted;
}

export function ensureAudioCtx(autoResume = true): AudioContext | null {
  try {
    const win = window as PlatformWindow;
    const Ctx = window.AudioContext || win.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx || audioCtx.state === 'closed') audioCtx = new Ctx();
    const curState = getAudioState(audioCtx);
    if (autoResume && (curState === 'suspended' || curState === 'interrupted')) {
      const p = audioCtx.resume?.();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    }
    return audioCtx;
  } catch (_err) { return null; }
}

function scheduleChimeTones(ctx: AudioContext, kind: ChimeKind): void {
  try {
    const now = ctx.currentTime;
    (kind === 'focus-done' ? [523.25, 659.25] : [440]).forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.22);
      gain.gain.setValueAtTime(0.0001, now + i * 0.22);
      gain.gain.exponentialRampToValueAtTime(0.13, now + i * 0.22 + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.22 + 1.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.onended = () => { osc.disconnect(); gain.disconnect(); };
      osc.start(now + i * 0.22);
      osc.stop(now + i * 0.22 + 1.3);
    });
  } catch (_err) { /* ignore */ }
}

export function playChime(kind: ChimeKind): void {
  if (!state.device.chime) return;
  try {
    const ctx = ensureAudioCtx(false);
    if (!ctx || ctx.state === 'closed') return;
    const curState = getAudioState(ctx);
    if (curState === 'suspended' || curState === 'interrupted') {
      const p = ctx.resume?.();
      if (p && typeof p.then === 'function') {
        p.then(() => { if (state.device.chime && ctx.state === 'running') scheduleChimeTones(ctx, kind); }).catch(() => {});
      }
      return;
    }
    scheduleChimeTones(ctx, kind);
  } catch (_err) { /* ignore */ }
}

export function disposeCues(): void {
  cuesEpoch += 1;
  releaseWakeLock();
  if (audioCtx) {
    const ref = audioCtx;
    audioCtx = null;
    try {
      const p = ref.close?.();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (_err) { /* ignore */ }
  }
}
