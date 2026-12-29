// Synthesized cricket & UI sound effects via Web Audio API (zero external audio files)
window.SFX = (() => {
  let ctx = null;
  let masterGain = null;
  let muted = false;

  function ensure() {
    if (muted) return null;
    try {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        ctx = new AC();
        masterGain = ctx.createGain();
        masterGain.gain.value = muted ? 0 : 1;
        masterGain.connect(ctx.destination);
      }
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      return ctx;
    } catch {
      return null;
    }
  }

  // Unlock AudioContext on first user interaction
  const unlock = () => {
    if (muted) return;
    ensure();
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });

  function tone(freq, dur, type = 'triangle', gainVal = 0.12, delay = 0) {
    const c = ensure();
    if (!c || !masterGain || c.state !== 'running') return;
    try {
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = type;
      const start = c.currentTime + delay;
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(gainVal, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
      osc.connect(gain);
      gain.connect(masterGain);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    } catch {
      // fail silently on restricted audio devices
    }
  }

  return {
    isMuted: () => muted,
    toggleMute: () => {
      muted = !muted;
      try {
        if (masterGain && ctx) {
          masterGain.gain.setValueAtTime(muted ? 0 : 1, ctx.currentTime);
        }
        if (!muted) {
          ensure();
        }
      } catch {
        // ignore
      }
      return muted;
    },
    click: () => tone(520, 0.06, 'sine', 0.09),
    tick: (step = 0) => tone(360 + step * 95, 0.075, 'triangle', 0.09),
    whoosh: () => tone(280, 0.14, 'sine', 0.06),
    lock: () => {
      tone(440, 0.07, 'triangle', 0.1);
      tone(660, 0.09, 'triangle', 0.1, 0.05);
    },
    run: (runs) => {
      tone(220 + runs * 22, 0.09, 'square', 0.05);
      tone(520 + runs * 50, 0.12, 'triangle', 0.1, 0.02);
    },
    four: () => {
      [523, 659, 784].forEach((f, i) => tone(f, 0.16, 'triangle', 0.12, i * 0.06));
    },
    six: () => {
      [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.22, 'triangle', 0.14, i * 0.06));
    },
    out: () => {
      tone(260, 0.18, 'sawtooth', 0.11, 0);
      tone(190, 0.25, 'sawtooth', 0.11, 0.1);
      tone(130, 0.35, 'sawtooth', 0.12, 0.2);
    },
    win: () => {
      [523, 659, 784, 1047, 1318].forEach((f, i) => tone(f, 0.28, 'triangle', 0.13, i * 0.09));
    },
    lose: () => {
      [392, 349, 311, 261].forEach((f, i) => tone(f, 0.26, 'sine', 0.12, i * 0.11));
    },
  };
})();
