/* =========================================================================
 * 3E. BROWSER HARDWARE CUES (SCREEN WAKE LOCK & WEB AUDIO CHIME)
 * ========================================================================= */
let wakeLock = null;
let wakeLockPending = false;
async function acquireWakeLock(isActiveFn = () => true) {
  if (!isActiveFn() || document.hidden || wakeLock || wakeLockPending || !navigator.wakeLock?.request) return;
  wakeLockPending = true;
  try {
    const sentinel = await navigator.wakeLock.request('screen');
    if (!isActiveFn() || document.hidden || wakeLock) {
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
function releaseWakeLock() {
  if (!wakeLock) return;
  const ref = wakeLock;
  wakeLock = null;
  ref.release().catch(() => {});
}

let audioCtx = null;
function ensureAudioCtx(autoResume = true) {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx || audioCtx.state === 'closed') audioCtx = new Ctx();
    if (autoResume && (audioCtx.state === 'suspended' || audioCtx.state === 'interrupted')) {
      const p = audioCtx.resume?.();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    }
    return audioCtx;
  } catch (_err) { return null; }
}
function scheduleChimeTones(ctx, kind) {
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
function playChime(kind) {
  if (!state.device.chime) return;
  try {
    const ctx = ensureAudioCtx(false);
    if (!ctx || ctx.state === 'closed') return;
    if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
      const p = ctx.resume?.();
      if (p && typeof p.then === 'function') {
        p.then(() => { if (state.device.chime && ctx.state === 'running') scheduleChimeTones(ctx, kind); }).catch(() => {});
      }
      return;
    }
    scheduleChimeTones(ctx, kind);
  } catch (_err) { /* ignore */ }
}
