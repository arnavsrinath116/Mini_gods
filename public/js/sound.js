// Mini Gods: music, ambience and sound effects, all made in the browser with the Web Audio API.
// No audio files: every note, wave and chime is synthesised, so nothing has to load and nothing is licensed.
//
//   music     a slow generative score. Soft pads change chord every few seconds, a bass under them,
//             and now and then a plucked note through an echo. Its mood follows the planet: bright and
//             open while the world heals, darker and tense as warming climbs.
//   ambience  the sea washing in and out, wind over the world map, birds over a clean island.
//   effects   short sounds for what you do and what happens to you (trade, build, a disaster, a new year).
//
// The browser only lets sound start after a click or key press, so the engine waits for the first one.
// Settings (music on/off, effects on/off) are kept in localStorage.

const KEY = 'mg.sound';
const load = () => { try { return { music: true, sfx: true, ...JSON.parse(localStorage.getItem(KEY)) }; } catch { return { music: true, sfx: true }; } };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const hz = m => 440 * Math.pow(2, (m - 69) / 12);

// chords as intervals from their root, and four moods of four chords each (roots in semitones above C)
const CHORD = { maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10], add9: [0, 4, 7, 14], sus: [0, 5, 7, 12], m: [0, 3, 7, 12], maj: [0, 4, 7, 12], m9: [0, 3, 7, 14] };
const MOODS = {
  bright: { prog: [[0, 'maj7'], [9, 'm7'], [5, 'add9'], [7, 'sus']], scale: [0, 2, 4, 7, 9], cut: 2600, pluck: 0.55 },
  calm:   { prog: [[5, 'maj7'], [0, 'add9'], [9, 'm7'], [7, 'sus']], scale: [0, 2, 4, 7, 9], cut: 1800, pluck: 0.4 },
  dark:   { prog: [[9, 'm9'], [5, 'maj7'], [2, 'm7'], [4, 'sus']], scale: [9, 0, 2, 4, 7], cut: 1100, pluck: 0.28 },
  danger: { prog: [[9, 'm'], [10, 'maj'], [9, 'm'], [8, 'maj']], scale: [9, 11, 0, 4, 5], cut: 760, pluck: 0.16 },
};
const BAR = 6.4;          // seconds a chord lasts

class Engine {
  constructor() {
    this.pref = load();
    this.ctx = null; this.scene = 'home'; this.health = 0.6; this.danger = 0; this.zoom = 1;
    this.mood = 'calm'; this.step = 0; this.nextBar = 0; this.voices = [];
    const start = () => { this.unlock(); };
    addEventListener('pointerdown', start, { capture: true });
    addEventListener('keydown', start, { capture: true });
  }

  // ---------- set-up ----------
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const c = this.ctx = new AC();
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 3; comp.connect(c.destination);
    this.master = c.createGain(); this.master.gain.value = 0.9; this.master.connect(comp);
    // a room: a long soft reverb that everything can send a little of itself into
    this.reverb = c.createConvolver(); this.reverb.buffer = this.impulse(3.2, 2.6);
    const wet = c.createGain(); wet.gain.value = 0.5; this.reverb.connect(wet); wet.connect(this.master);
    this.musicBus = c.createGain(); this.musicBus.gain.value = 0; this.musicBus.connect(this.master);
    this.sfxBus = c.createGain(); this.sfxBus.gain.value = this.pref.sfx ? 0.85 : 0; this.sfxBus.connect(this.master);
    this.ambBus = c.createGain(); this.ambBus.gain.value = 0; this.ambBus.connect(this.master);
    // the pad's filter opens and closes with the planet's health
    this.padFilter = c.createBiquadFilter(); this.padFilter.type = 'lowpass'; this.padFilter.frequency.value = 1600; this.padFilter.Q.value = 0.4;
    this.padFilter.connect(this.musicBus);
    const padSend = c.createGain(); padSend.gain.value = 0.55; this.padFilter.connect(padSend); padSend.connect(this.reverb);
    // plucked notes go through a soft echo
    this.echo = c.createDelay(2); this.echo.delayTime.value = BAR / 8 * 1.5;
    const fb = c.createGain(); fb.gain.value = 0.38; const tone = c.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 2400;
    this.echo.connect(tone); tone.connect(fb); fb.connect(this.echo); tone.connect(this.musicBus);
    this.pluckBus = c.createGain(); this.pluckBus.gain.value = 0.9; this.pluckBus.connect(this.musicBus); this.pluckBus.connect(this.echo);
    const pluckSend = c.createGain(); pluckSend.gain.value = 0.4; this.pluckBus.connect(pluckSend); pluckSend.connect(this.reverb);
    this.noise = this.noiseBuffer(4);
    this.startAmbience();
    this.nextBar = c.currentTime + 0.1;
    this.timer = setInterval(() => this.schedule(), 250);
    this.applyLevels(1.5);
  }
  impulse(sec, decay) {
    const c = this.ctx, n = Math.round(c.sampleRate * sec), b = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, decay); }
    return b;
  }
  noiseBuffer(sec) {
    // soft "pink-ish" noise: white noise through a running average, which is easier on the ear
    const c = this.ctx, n = Math.round(c.sampleRate * sec), b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < n; i++) { const w = Math.random() * 2 - 1; b0 = 0.997 * b0 + w * 0.029; b1 = 0.985 * b1 + w * 0.032; b2 = 0.95 * b2 + w * 0.048; d[i] = (b0 + b1 + b2 + w * 0.02) * 2.2; }
    return b;
  }

  // ---------- what the game tells us ----------
  /** home, lobby, world or island: each has its own balance of music and ambience. */
  setScene(s) { if (s === this.scene) return; this.scene = s; this.applyLevels(2); }
  /** health 0–1 (how well the planet is doing), danger 0–1 (an emergency), zoom on the island. */
  setMood({ health, danger, zoom } = {}) {
    if (health != null) this.health = clamp(health, 0, 1);
    if (danger != null) this.danger = clamp(danger, 0, 1);
    if (zoom != null) this.zoom = zoom;
    if (this.ctx) this.padFilter.frequency.setTargetAtTime(MOODS[this.pickMood()].cut, this.ctx.currentTime, 3);
  }
  pickMood() { return this.danger > 0.5 || this.health < 0.2 ? 'danger' : this.health < 0.42 ? 'dark' : this.health < 0.68 ? 'calm' : 'bright'; }
  get musicOn() { return this.pref.music; }
  get sfxOn() { return this.pref.sfx; }
  toggle(which) {
    this.pref[which] = !this.pref[which];
    localStorage.setItem(KEY, JSON.stringify(this.pref));
    this.unlock(); this.applyLevels(0.6);
    if (this.sfxBus) this.sfxBus.gain.setTargetAtTime(this.pref.sfx ? 0.85 : 0, this.ctx.currentTime, 0.1);
    return this.pref[which];
  }
  applyLevels(tc) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, M = { home: 0.42, lobby: 0.38, world: 0.32, island: 0.28 }, A = { home: 0.5, lobby: 0.35, world: 0.85, island: 1 };
    this.musicBus.gain.setTargetAtTime(this.pref.music ? M[this.scene] ?? 0.3 : 0, t, tc / 3);
    this.ambBus.gain.setTargetAtTime(this.pref.sfx ? A[this.scene] ?? 0.6 : 0, t, tc / 3);
  }

  // ---------- music ----------
  schedule() {
    const c = this.ctx; if (!c || c.state !== 'running') return;
    while (this.nextBar < c.currentTime + 0.6) {
      if (this.step % 4 === 0) this.mood = this.pickMood();       // moods change on the phrase, never mid-way
      const M = MOODS[this.mood], [root, q] = M.prog[this.step % 4], t = this.nextBar;
      const base = 48 + root;                                       // around C3
      CHORD[q].forEach((iv, n) => this.pad(hz(base + iv + (n === 0 ? 12 : 0)), t, BAR + 1.6, n));
      this.bass(hz(base - 12), t, BAR);
      // plucked notes, sparse, from the mood's scale, an octave or two up
      const slots = 8;
      for (let s = 0; s < slots; s++) {
        if (Math.random() > M.pluck * (s % 2 ? 0.6 : 1)) continue;
        const deg = M.scale[(Math.random() * M.scale.length) | 0], oct = Math.random() < 0.3 ? 84 : 72;
        this.pluck(hz(oct + deg + (Math.random() < 0.15 ? 12 : 0) - (oct === 84 ? 12 : 0)), t + s * BAR / slots + Math.random() * 0.04, 0.12 + Math.random() * 0.06);
      }
      // the sea and the birds are timed with the music, so they never crowd it
      this.wave(t + Math.random() * 2);
      if (this.scene === 'island' && this.health > 0.45 && Math.random() < 0.75) this.birds(t + 1 + Math.random() * 4);
      this.nextBar += BAR; this.step++;
    }
  }
  pad(f, t, dur, n) {
    const c = this.ctx, g = c.createGain(), lvl = 0.05 - n * 0.006;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(lvl, t + 2.4); g.gain.setValueAtTime(lvl, t + dur - 2.2); g.gain.linearRampToValueAtTime(0, t + dur);
    g.connect(this.padFilter);
    for (const [type, cents, k] of [['triangle', -5, 1], ['sawtooth', 6, 0.32], ['sine', 0, 0.8]]) {
      const o = c.createOscillator(), og = c.createGain(); o.type = type; o.frequency.value = f; o.detune.value = cents; og.gain.value = k;
      o.connect(og); og.connect(g); o.start(t); o.stop(t + dur + 0.1);
    }
  }
  bass(f, t, dur) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain(); o.type = 'sine'; o.frequency.value = f;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.09, t + 1.2); g.gain.linearRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.musicBus); o.start(t); o.stop(t + dur + 0.1);
  }
  pluck(f, t, v) {
    const c = this.ctx, g = c.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
    g.connect(this.pluckBus);
    for (const [type, mult, k] of [['triangle', 1, 1], ['sine', 2, 0.35], ['sine', 3, 0.12]]) {
      const o = c.createOscillator(), og = c.createGain(); o.type = type; o.frequency.value = f * mult; og.gain.value = k;
      o.connect(og); og.connect(g); o.start(t); o.stop(t + 1.7);
    }
  }

  // ---------- ambience ----------
  startAmbience() {
    const c = this.ctx;
    // the sea: a bed of filtered noise, swelled by wave() now and then
    const src = c.createBufferSource(); src.buffer = this.noise; src.loop = true;
    const bp = c.createBiquadFilter(); bp.type = 'lowpass'; bp.frequency.value = 900;
    this.seaGain = c.createGain(); this.seaGain.gain.value = 0.05;
    src.connect(bp); bp.connect(this.seaGain); this.seaGain.connect(this.ambBus); src.start();
    // wind, faint, a little stronger over the world map
    const w = c.createBufferSource(); w.buffer = this.noise; w.loop = true; w.playbackRate.value = 0.5;
    const lp = c.createBiquadFilter(); lp.type = 'bandpass'; lp.frequency.value = 380; lp.Q.value = 0.6;
    this.windGain = c.createGain(); this.windGain.gain.value = 0.02;
    w.connect(lp); lp.connect(this.windGain); this.windGain.connect(this.ambBus); w.start();
    const lfo = c.createOscillator(), lg = c.createGain(); lfo.frequency.value = 0.07; lg.gain.value = 180; lfo.connect(lg); lg.connect(lp.frequency); lfo.start();
  }
  wave(t) {
    const g = this.seaGain.gain, peak = this.scene === 'island' ? 0.16 : this.scene === 'world' ? 0.12 : 0.08;
    g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(peak, t + 1.8 + Math.random()); g.linearRampToValueAtTime(0.04, t + 5.5);
    this.windGain.gain.setTargetAtTime(this.scene === 'world' ? 0.05 : 0.018, t, 2);
  }
  birds(t) {
    const c = this.ctx, n = 2 + ((Math.random() * 4) | 0), f0 = 2600 + Math.random() * 1400;
    for (let m = 0; m < n; m++) {
      const s = t + m * (0.09 + Math.random() * 0.08), o = c.createOscillator(), g = c.createGain();
      o.type = 'sine'; o.frequency.setValueAtTime(f0 * (0.9 + Math.random() * 0.2), s); o.frequency.exponentialRampToValueAtTime(f0 * (1.25 + Math.random() * 0.3), s + 0.05);
      o.frequency.exponentialRampToValueAtTime(f0 * 0.85, s + 0.1);
      g.gain.setValueAtTime(0, s); g.gain.linearRampToValueAtTime(0.025, s + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, s + 0.12);
      const pan = c.createStereoPanner ? c.createStereoPanner() : null;
      o.connect(g); if (pan) { pan.pan.value = Math.random() * 1.6 - 0.8; g.connect(pan); pan.connect(this.ambBus); } else g.connect(this.ambBus);
      o.start(s); o.stop(s + 0.14);
    }
  }

  // ---------- effects ----------
  /** Play one named effect: click, open, close, coin, trade, build, ally, alert, disaster, year, lock, tick, chat, whoosh-down, whoosh-up, win, lose, info. */
  play(name, opt = {}) {
    if (!this.pref.sfx) return;
    this.unlock();
    const c = this.ctx; if (!c || c.state !== 'running') return;
    const t = c.currentTime + 0.01, f = this.fx[name]; if (f) f.call(this, t, opt);
  }
  tone(t, f, dur, { type = 'sine', v = 0.2, a = 0.005, to = null, rev = 0.2, dest = this.sfxBus } = {}) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(f, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(dest); if (rev) { const s = c.createGain(); s.gain.value = rev; g.connect(s); s.connect(this.reverb); }
    o.start(t); o.stop(t + dur + 0.05);
  }
  bell(t, f, dur = 2, v = 0.14) {
    // a bell: inharmonic partials that die away at different speeds
    for (const [m, k, d] of [[1, 1, 1], [2.01, 0.5, 0.7], [3.0, 0.28, 0.5], [4.2, 0.16, 0.35], [5.4, 0.1, 0.25]]) this.tone(t, f * m, dur * d, { v: v * k, a: 0.004, rev: 0.35 });
  }
  hiss(t, dur, { from = 400, to = 2000, v = 0.2, q = 1.2, type = 'bandpass' } = {}) {
    const c = this.ctx, s = c.createBufferSource(); s.buffer = this.noise;
    const bp = c.createBiquadFilter(); bp.type = type; bp.Q.value = q; bp.frequency.setValueAtTime(from, t); bp.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + dur * 0.35); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(bp); bp.connect(g); g.connect(this.sfxBus); const r = c.createGain(); r.gain.value = 0.25; g.connect(r); r.connect(this.reverb);
    s.start(t, Math.random() * 2); s.stop(t + dur + 0.05);
  }
  fx = {
    click(t) { this.tone(t, 1500, 0.05, { v: 0.05, to: 1100, rev: 0 }); },
    info(t) { this.tone(t, 880, 0.25, { v: 0.06, rev: 0.3 }); this.tone(t + 0.07, 1320, 0.3, { v: 0.05, rev: 0.3 }); },
    open(t) { this.hiss(t, 0.28, { from: 500, to: 2400, v: 0.07 }); this.tone(t + 0.05, 740, 0.18, { v: 0.05, type: 'triangle' }); },
    close(t) { this.hiss(t, 0.24, { from: 2000, to: 500, v: 0.06 }); },
    chat(t) { this.tone(t, 420, 0.09, { v: 0.12, to: 940, rev: 0.1 }); this.tone(t + 0.09, 900, 0.12, { v: 0.06, rev: 0.2 }); },
    coin(t) { this.tone(t, 1319, 0.12, { type: 'triangle', v: 0.12 }); this.tone(t + 0.075, 1976, 0.5, { type: 'triangle', v: 0.12, rev: 0.3 }); this.bell(t + 0.075, 3951, 0.6, 0.03); },
    trade(t) { for (const [d, m] of [[0, 76], [0.1, 83], [0.2, 88]]) this.tone(t + d, hz(m), 0.6, { type: 'triangle', v: 0.1, rev: 0.3 }); },
    build(t) {
      this.tone(t, 140, 0.22, { v: 0.3, to: 55, rev: 0.1 });                                       // the thump of the foundation
      for (let n = 0; n < 3; n++) this.hiss(t + 0.12 + n * 0.11, 0.06, { from: 2500, to: 1800, v: 0.12, q: 4 });   // hammer taps
      [72, 76, 79, 84].forEach((m, n) => this.bell(t + 0.5 + n * 0.09, hz(m), 1.6, 0.06));       // and a bright chime
    },
    ally(t) { [60, 64, 67, 72].forEach((m, n) => this.tone(t + n * 0.06, hz(m), 1.6, { type: 'triangle', v: 0.07, a: 0.25, rev: 0.5 })); },
    alert(t) { this.tone(t, hz(69), 0.18, { type: 'square', v: 0.05, rev: 0.1 }); this.tone(t + 0.16, hz(65), 0.3, { type: 'square', v: 0.05, rev: 0.2 }); },
    disaster(t) {
      this.hiss(t, 2.4, { from: 160, to: 60, v: 0.45, q: 0.7, type: 'lowpass' });
      this.tone(t, 62, 2.2, { v: 0.22, to: 40, rev: 0.3 }); this.tone(t + 0.05, hz(57), 1.8, { type: 'sawtooth', v: 0.03, to: hz(56), rev: 0.4 });
    },
    year(t) { this.hiss(t, 1.2, { from: 300, to: 1600, v: 0.08 }); this.bell(t + 0.25, hz(55), 3.6, 0.16); this.bell(t + 0.3, hz(62), 3, 0.08); },
    lock(t) { this.tone(t, 220, 0.18, { v: 0.25, to: 110, rev: 0.1 }); this.tone(t + 0.02, hz(76), 0.8, { type: 'triangle', v: 0.07, rev: 0.4 }); this.tone(t + 0.02, hz(83), 0.8, { type: 'triangle', v: 0.05, rev: 0.4 }); },
    tick(t, o) { this.tone(t, o.last ? 1320 : 990, 0.06, { v: o.last ? 0.12 : 0.07, rev: 0.05 }); },
    'whoosh-down'(t) { this.hiss(t, 1.5, { from: 2600, to: 260, v: 0.18, q: 0.8 }); this.tone(t + 1.1, 90, 0.5, { v: 0.12, to: 50, rev: 0.2 }); },
    'whoosh-up'(t) { this.hiss(t, 1.3, { from: 260, to: 2600, v: 0.16, q: 0.8 }); },
    win(t) {
      [60, 64, 67, 72, 76, 79, 84].forEach((m, n) => this.bell(t + n * 0.14, hz(m), 2.6, 0.07));
      [48, 55, 60, 64].forEach(m => this.tone(t + 0.9, hz(m), 4, { type: 'triangle', v: 0.06, a: 0.6, rev: 0.6 }));
    },
    lose(t) {
      [69, 67, 65, 64].forEach((m, n) => this.tone(t + n * 0.45, hz(m), 1.4, { type: 'triangle', v: 0.08, a: 0.05, rev: 0.6 }));
      this.tone(t, hz(33), 4, { v: 0.15, a: 0.8, rev: 0.4 }); this.hiss(t, 3, { from: 200, to: 80, v: 0.2, type: 'lowpass', q: 0.5 });
    },
  };
}

export const sound = new Engine();
