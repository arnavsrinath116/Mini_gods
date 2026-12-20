// Mini Gods: the sky swoop between the world map and your island.
//
// Going down (descend), on one clock:
//   0.00–0.35 s  the world camera punches in toward your capital, gathering speed, while banks of cloud
//                rush in from the edges, drifting on the wind, lit on top with soft shadows below
//   0.35–0.55 s  the clouds close completely; behind them the page swaps the world map for the close-up
//   0.55–1.25 s  three drops, each a quick burst that eases out and hangs for ~100 ms while the wisps part:
//                1 the island's outline, 2 its districts and roads, 3 the playable view, as the panels slide in
// Going up (ascend) runs it the other way: climb into the clouds, swap behind full cover, drop out over the map.
//
// The controller only draws clouds and keeps time. The page passes hooks that move the cameras and swap
// the views, so this knows nothing about the game, and a seed or a server update can't be touched by it.
// With reduced motion it is a short soft fade instead, with the same hooks at the same points.

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The descent's beats, in ms. Kept together so the page and the clouds agree. */
export const SWOOP = { punch: 350, cover: 430, drops: [550, 783, 1016], burst: 135, end: 1250, up: { rise: 360, cover: 430, drop: 560, dropMs: 620, end: 1180 } };

export class SkySwoop {
  constructor(canvas) {
    this.cv = canvas; this.g = canvas.getContext('2d');
    this.run = null; this.puffs = null;
  }
  get busy() { return !!this.run; }

  /** World → island. hooks: punch(ms), cover(), drop(n, ms) for n = 0, 1, 2, ui() at the last drop. */
  descend(hooks) { return this.play('down', hooks); }
  /** Island → world. hooks: rise(ms), cover(), drop(ms). */
  ascend(hooks) { return this.play('up', hooks); }

  play(dir, hooks) {
    this.stop();
    const run = this.run = { dir, hooks, t0: performance.now(), fired: new Set(), banks: this.makeBanks(dir), wind: (Math.random() < 0.5 ? -1 : 1) * (0.04 + Math.random() * 0.03) };
    this.cv.classList.add('on');
    return new Promise(done => {
      run.done = done;
      const tick = now => {
        if (this.run !== run) return;
        const t = now - run.t0;
        const finished = reduced() ? this.stepFade(run, t) : this.step(run, t);
        if (finished) { this.stop(); return; }
        run.raf = requestAnimationFrame(tick);
      };
      run.raf = requestAnimationFrame(tick);
    });
  }
  stop() {
    const r = this.run; if (!r) return;
    cancelAnimationFrame(r.raf); this.run = null;
    this.cv.classList.remove('on');
    this.g.setTransform(1, 0, 0, 1, 0, 0); this.g.clearRect(0, 0, this.cv.width, this.cv.height);
    // whatever was still to happen happens now, in order, so the page always ends in a whole state
    for (const [key, fn] of this.events(r)) if (!r.fired.has(key)) { r.fired.add(key); fn(0); }
    r.done();
  }
  /** The hooks to fire, keyed, in the order they fire. */
  events(r) {
    const h = r.hooks;
    if (r.dir === 'down') return [['punch', ms => h.punch?.(ms)], ['cover', () => h.cover?.()], ['d0', ms => h.drop?.(0, ms)], ['d1', ms => h.drop?.(1, ms)], ['d2', ms => { h.drop?.(2, ms); h.ui?.(); }]];
    return [['rise', ms => h.rise?.(ms)], ['cover', () => h.cover?.()], ['drop', ms => h.drop?.(ms)]];
  }
  fire(r, key, ms) { if (r.fired.has(key)) return; r.fired.add(key); this.events(r).find(e => e[0] === key)[1](ms); }

  // ---------- the timeline ----------
  step(r, t) {
    let cover;
    if (r.dir === 'down') {
      if (t >= 0) this.fire(r, 'punch', SWOOP.punch);
      if (t >= SWOOP.cover) this.fire(r, 'cover');
      SWOOP.drops.forEach((at, n) => { if (t >= at) this.fire(r, 'd' + n, SWOOP.burst); });
      // in with the punch; closed through the swap; then each drop parts them a step further
      const [a, b, c] = SWOOP.drops;
      cover = t < SWOOP.punch ? Math.pow(t / SWOOP.punch, 1.6) * 0.92
        : t < a ? 0.92 + 0.08 * smooth(SWOOP.punch, SWOOP.punch + 60, t)
        : t < b ? 1 - 0.42 * smooth(a, a + SWOOP.burst, t)
        : t < c ? 0.58 - 0.3 * smooth(b, b + SWOOP.burst, t)
        : 0.28 * (1 - smooth(c, SWOOP.end, t));
    } else {
      const U = SWOOP.up;
      if (t >= 0) this.fire(r, 'rise', U.rise);
      if (t >= U.cover) this.fire(r, 'cover');
      if (t >= U.drop) this.fire(r, 'drop', U.dropMs);
      cover = t < U.rise ? Math.pow(t / U.rise, 1.5) * 0.94 : t < U.drop ? 0.94 + 0.06 * smooth(U.rise, U.rise + 50, t) : 1 - smooth(U.drop, U.end, t);
    }
    this.draw(r, t, cover);
    return t >= (r.dir === 'down' ? SWOOP.end : SWOOP.up.end);
  }
  /** Reduced motion: no flight, a soft fade through cloud-white with the swap in the middle. */
  stepFade(r, t) {
    const T = 320;
    const cover = t < T / 2 ? smooth(0, T / 2, t) : 1 - smooth(T / 2, T, t);
    if (t >= T / 2) for (const [key, fn] of this.events(r)) if (!r.fired.has(key)) { r.fired.add(key); fn(0); }
    this.size();
    const g = this.g; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.cv.width, this.cv.height);
    g.fillStyle = `rgba(232, 238, 241, ${cover})`; g.fillRect(0, 0, this.cv.width, this.cv.height);
    return t >= T;
  }

  // ---------- clouds ----------
  size() {
    const d = Math.min(2, devicePixelRatio || 1), w = Math.round(innerWidth * d), h = Math.round(innerHeight * d);
    if (this.cv.width !== w || this.cv.height !== h) { this.cv.width = w; this.cv.height = h; }
    return [w, h, d];
  }
  /** Banks of cloud round the edges: each a loose cluster of puffs at a depth (near ones bigger and faster). */
  makeBanks(dir) {
    const banks = [], n = 16;
    for (let m = 0; m < n; m++) {
      const z = 0.45 + Math.random() * 0.8, ang = m / n * Math.PI * 2 + (Math.random() - 0.5) * 0.5, puffs = [];
      for (let q = 0, np = 7 + ((Math.random() * 6) | 0); q < np; q++) puffs.push([(Math.random() - 0.5) * 1.9, (Math.random() - 0.5) * 0.7, 0.35 + Math.random() * 0.45]);
      banks.push({ z, ang, puffs, home: 0.05 + Math.random() * 0.33, spin: (Math.random() - 0.5) * 0.4 });
    }
    return banks.sort((a, b) => a.z - b.z);
  }
  draw(r, t, cover) {
    const [W, H] = this.size(), g = this.g, R = Math.hypot(W, H) / 2;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, H);
    if (cover <= 0.001) return;
    const sprite = puff(), shadeS = puff('186, 204, 216'), shadowS = puff('40, 62, 78');
    // going down, the camera falls through the clouds: they swell as they pass; going up, they shrink in from above
    const fall = r.dir === 'down' ? t / SWOOP.end : 1 - t / SWOOP.up.end;
    for (const b of r.banks) {
      const reach = b.home + (1.25 - b.home) * (1 - cover);          // how far out from the middle, as a share of R
      const drift = r.wind * t * b.z;
      const cx = W / 2 + Math.cos(b.ang + b.spin * (1 - cover)) * reach * R + drift * W * 0.25;
      const cy = H / 2 + Math.sin(b.ang + b.spin * (1 - cover)) * reach * R * 0.8;
      const s = R * 0.34 * b.z * (0.85 + fall * 0.7 * b.z);
      const a = clamp(cover * 1.25, 0, 1) * (0.75 + 0.25 * b.z);
      // a soft shadow under the bank, then its grey underside, then the lit tops
      g.globalAlpha = a * 0.2;
      for (const [dx, dy, rr] of b.puffs) { const q = rr * s * 1.05; g.drawImage(shadowS, cx + dx * s - q + s * 0.16, cy + dy * s - q + s * 0.24, q * 2, q * 2); }
      g.globalAlpha = a * 0.95;
      for (const [dx, dy, rr] of b.puffs) { const q = rr * s; g.drawImage(shadeS, cx + dx * s - q, cy + dy * s - q + s * 0.1, q * 2, q * 2); }
      g.globalAlpha = a;
      for (const [dx, dy, rr] of b.puffs) { const q = rr * s * 0.92; g.drawImage(sprite, cx + dx * s - q, cy + dy * s - q - s * 0.04, q * 2, q * 2); }
    }
    g.globalAlpha = 1;
    // full cover really is full: past ~80 % a sheet of cloud-white closes every gap
    const sheet = smooth(0.78, 1, cover);
    if (sheet > 0) {
      const grd = g.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, R);
      grd.addColorStop(0, `rgba(240, 245, 247, ${sheet})`); grd.addColorStop(1, `rgba(214, 226, 232, ${sheet})`);
      g.fillStyle = grd; g.fillRect(0, 0, W, H);
    }
  }
}

const PUFFS = {};
/** A soft round puff of cloud, tinted `rgb`, cached. */
function puff(rgb = '255, 255, 255') {
  if (PUFFS[rgb]) return PUFFS[rgb];
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), grd = g.createRadialGradient(64, 58, 4, 64, 64, 64);
  grd.addColorStop(0, `rgba(${rgb}, 1)`); grd.addColorStop(0.55, `rgba(${rgb}, .92)`); grd.addColorStop(0.8, `rgba(${rgb}, .4)`); grd.addColorStop(1, `rgba(${rgb}, 0)`);
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
  return (PUFFS[rgb] = c);
}
