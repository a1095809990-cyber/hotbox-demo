/* Procedural Web Audio SFX Engine — Zero external assets */
window.SFX = (() => {
  let ctx = null;
  let noiseBuf = null;
  let muted = false;

  function ensure() {
    if (muted) return null;
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      const sr = ctx.sampleRate;
      noiseBuf = ctx.createBuffer(1, sr * 1.2, sr);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }

  function tone(freq, endFreq, dur, type = 'triangle', vol = 0.14, delay = 0) {
    const c = ensure();
    if (!c) return;
    const t = c.currentTime + delay;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (endFreq !== freq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(c.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  function noise(dur, freq = 1000, vol = 0.16, filterType = 'lowpass', delay = 0) {
    const c = ensure();
    if (!c || !noiseBuf) return;
    const t = c.currentTime + delay;
    const src = c.createBufferSource();
    src.buffer = noiseBuf;
    const f = c.createBiquadFilter();
    f.type = filterType;
    f.frequency.setValueAtTime(freq, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(80, freq * 0.25), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f);
    f.connect(g);
    g.connect(c.destination);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  return {
    unlock() { ensure(); },
    pistol() {
      noise(0.08, 2200, 0.12, 'bandpass');
      tone(220, 70, 0.07, 'square', 0.08);
    },
    uzi() {
      noise(0.05, 2900, 0.09, 'bandpass');
      tone(300, 110, 0.045, 'sawtooth', 0.055);
    },
    shotgun() {
      noise(0.22, 1300, 0.28, 'lowpass');
      tone(150, 42, 0.16, 'triangle', 0.22);
    },
    rail(bounces = 0) {
      const pitch = 1 + Math.min(bounces, 4) * 0.22;
      tone(980 * pitch, 240 * pitch, 0.22, 'sawtooth', 0.13);
      tone(1560 * pitch, 420 * pitch, 0.14, 'sine', 0.1, 0.01);
      noise(0.12, 3400, 0.12, 'highpass');
    },
    railBounce(idx = 1) {
      const f = 560 * Math.pow(1.22, idx);
      tone(f, f * 1.15, 0.11, 'sine', 0.12);
    },
    arc() {
      tone(620, 180, 0.09, 'sawtooth', 0.09);
      noise(0.08, 4200, 0.1, 'highpass');
    },
    goldShot() {
      tone(880, 320, 0.12, 'sawtooth', 0.11);
      tone(1320, 660, 0.08, 'triangle', 0.08);
    },
    explode(chain = 0) {
      const p = Math.min(chain, 10);
      noise(0.45, 780, 0.34, 'lowpass');
      tone(115, 28, 0.38, 'sine', 0.28);
      // Rising harmonic combo chime
      const chime = 330 * Math.pow(1.06, p);
      tone(chime, chime * 1.02, 0.18, 'triangle', 0.075, 0.02);
    },
    fuseTick(urgency = 0.5) {
      tone(620 + urgency * 760, 520 + urgency * 760, 0.045, 'square', 0.06);
    },
    kick() {
      tone(190, 65, 0.1, 'triangle', 0.22);
      noise(0.09, 900, 0.18, 'bandpass');
    },
    parry() {
      tone(1180, 1760, 0.16, 'triangle', 0.2);
      tone(880, 1320, 0.12, 'square', 0.08);
    },
    placeBarrel() {
      tone(140, 80, 0.07, 'sine', 0.12);
    },
    placeWall() {
      noise(0.1, 600, 0.14, 'lowpass');
      tone(120, 55, 0.11, 'square', 0.1);
    },
    wallSlide() {
      noise(0.14, 520, 0.12, 'bandpass');
    },
    crush() {
      noise(0.16, 480, 0.2, 'lowpass');
      tone(95, 36, 0.14, 'triangle', 0.18);
    },
    dash() {
      noise(0.12, 1600, 0.11, 'bandpass');
      tone(280, 120, 0.1, 'sine', 0.07);
    },
    hurt() {
      tone(160, 60, 0.18, 'sawtooth', 0.18);
      noise(0.12, 700, 0.16, 'lowpass');
    },
    zombieDie() {
      tone(140 + Math.random() * 60, 55, 0.06, 'triangle', 0.06);
    },
    devilFire() {
      noise(0.18, 1200, 0.14, 'bandpass');
      tone(340, 140, 0.15, 'sawtooth', 0.1);
    },
    trainWarn() {
      tone(440, 440, 0.22, 'sawtooth', 0.1);
      tone(554, 554, 0.22, 'sawtooth', 0.1, 0.26);
    },
    trainPass() {
      noise(0.65, 900, 0.26, 'bandpass');
      tone(80, 50, 0.6, 'sawtooth', 0.1);
    },
    zap() {
      tone(920, 320, 0.07, 'square', 0.06);
      noise(0.06, 4500, 0.07, 'highpass');
    },
    pick() {
      tone(440, 660, 0.11, 'triangle', 0.12);
      tone(660, 990, 0.14, 'triangle', 0.1, 0.06);
    },
    cashout() {
      tone(523, 523, 0.09, 'triangle', 0.11);
      tone(659, 659, 0.09, 'triangle', 0.11, 0.07);
      tone(784, 1046, 0.18, 'triangle', 0.13, 0.14);
    },
    waveStart() {
      tone(196, 146, 0.28, 'sawtooth', 0.11);
      tone(293, 220, 0.34, 'triangle', 0.1, 0.14);
    },
    victory() {
      [523, 659, 784, 1046].forEach((f, i) => tone(f, f * 1.01, 0.28, 'triangle', 0.12, i * 0.1));
    },
  };
})();
