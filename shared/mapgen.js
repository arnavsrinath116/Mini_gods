// Island map generator: one island per country, random shapes, similar sizes.
// Pure JavaScript with no DOM, so the server and every browser can run it.
// The same seed + player count always gives the same map on every device.

export function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function mulberry32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Smooth value noise + fractal noise (fbm). Deterministic per seed.
export function makeNoise(seed) {
  const s = seed | 0;
  const hash = (ix, iy) => {
    let h = s ^ Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const value = (x, y) => {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
  const fbm = (x, y, octaves = 4) => {
    let sum = 0, amp = 0.5, freq = 1, norm = 0;
    for (let i = 0; i < octaves; i++) { sum += amp * value(x * freq, y * freq); norm += amp; amp *= 0.5; freq *= 2.03; }
    return sum / norm;
  };
  return { value, fbm };
}

const NAMES = [
  'Valdoria', 'Kesmara', 'Ostrelle', 'Thandor', 'Myrrhvale', 'Corvanth', 'Elyssia', 'Brakmoor',
  'Sunhallow', 'Drevnia', 'Quillmar', 'Aurenfel', 'Tessaly', 'Northwyn', 'Calderra', 'Isolund',
  'Varnhold', 'Peloria', 'Zephyrine', 'Gorran', 'Lumeris', 'Ashgrove', 'Merrowind', 'Solvane',
];

// Binary min-heap of [cost, cellIndex]
class Heap {
  constructor() { this.c = []; this.i = []; }
  get size() { return this.c.length; }
  push(cost, idx) {
    const c = this.c, ix = this.i; let n = c.length; c.push(cost); ix.push(idx);
    while (n > 0) { const p = (n - 1) >> 1; if (c[p] <= c[n]) break; [c[p], c[n]] = [c[n], c[p]]; [ix[p], ix[n]] = [ix[n], ix[p]]; n = p; }
  }
  pop() {
    const c = this.c, ix = this.i; const top = ix[0];
    const lc = c.pop(), li = ix.pop();
    if (c.length) {
      c[0] = lc; ix[0] = li; let n = 0;
      for (;;) {
        const l = 2 * n + 1, r = l + 1; let m = n;
        if (l < c.length && c[l] < c[m]) m = l;
        if (r < c.length && c[r] < c[m]) m = r;
        if (m === n) break;
        [c[m], c[n]] = [c[n], c[m]]; [ix[m], ix[n]] = [ix[n], ix[m]]; n = m;
      }
    }
    return top;
  }
}

/**
 * generateMap({ seed, players }) → {
 *   seed, width, height, cell, gw, gh,
 *   owner: Int16Array(gw*gh)  (-1 = ocean, otherwise country index),
 *   countries: [{ id, name, area, areaShare, centroid:{x,y}, label:{x,y}, bbox, coast, latitude }]
 * }
 * Sizes are in pixels of the map's own coordinate space (width × height).
 */
export function generateMap({
  seed = 'demo', players = 8, width = 1200, height = 880, cell = 4,
  landFraction = 0.36, gap = 6, margin = 0.05,
} = {}) {
  const N = Math.max(1, Math.min(24, players | 0));
  const rng = mulberry32(hashSeed(`${seed}|${N}`));
  const noise = makeNoise(hashSeed(`${seed}|shape`));
  const gw = Math.floor(width / cell), gh = Math.floor(height / cell);
  const total = gw * gh;
  const owner = new Int16Array(total).fill(-1);
  const block = new Int16Array(total).fill(-1);    // water buffer: -1 free, i = near island i, -2 near several

  // 1. Starting points spread apart (best-candidate sampling)
  const mx = gw * margin, my = gh * margin;
  const edgeCells = Math.max(3, Math.round(gap * 0.8)) + 4;
  const seeds = [];
  for (let i = 0; i < N; i++) {
    let best = null, bestD = -1;
    for (let k = 0; k < 40; k++) {
      const x = mx + rng() * (gw - 2 * mx), y = my + rng() * (gh - 2 * my);
      let d = Infinity;
      for (const s of seeds) d = Math.min(d, (s.x - x) ** 2 + (s.y - y) ** 2);
      // stay away from the map edge too
      d = Math.min(d, (3 * Math.max(0, Math.min(x, gw - x, y, gh - y) - edgeCells)) ** 2);
      if (d > bestD) { bestD = d; best = { x, y }; }
    }
    seeds.push(best);
  }

  // 2. Grow islands in turns from their seeds
  const target = Math.floor(total * landFraction / N);
  const isl = seeds.map((s, i) => {
    const stretch = 1 + rng() * rng() * 3.2;              // usually roundish, sometimes long and thin
    const ang = rng() * Math.PI;
    return {
      i, sx: s.x, sy: s.y, cos: Math.cos(ang), sin: Math.sin(ang),
      kx: 1 / Math.sqrt(stretch), ky: Math.sqrt(stretch),
      ox: rng() * 1000, oy: rng() * 1000,
      wob: 1.0 + rng() * 0.9,                               // how lumpy the outline is
      target: Math.floor(target * (0.92 + rng() * 0.16)),  // within ±8% of each other
      count: 0, heap: new Heap(), done: false,
    };
  });
  const radius = Math.sqrt(target / Math.PI);
  const cost = (I, x, y) => {
    const dx = x - I.sx, dy = y - I.sy;
    const u = (dx * I.cos + dy * I.sin) * I.kx, v = (-dx * I.sin + dy * I.cos) * I.ky;
    const d = Math.sqrt(u * u + v * v) / radius;
    return d + I.wob * (noise.fbm((x + I.ox) * 0.045, (y + I.oy) * 0.045, 4) - 0.5) * 1.6;
  };
  const gap2 = gap * gap;
  const edge = Math.max(3, Math.round(gap * 0.8));
  const nearEdge = idx => { const x = idx % gw, y = (idx / gw) | 0; return x < edge || y < edge || x >= gw - edge || y >= gh - edge; };
  const claimable = (I, idx) => owner[idx] === -1 && (block[idx] === -1 || block[idx] === I.i) && !nearEdge(idx);
  const claim = (I, idx) => {
    owner[idx] = I.i; I.count++;
    const x = idx % gw, y = (idx / gw) | 0;
    for (let dy = -gap; dy <= gap; dy++) {
      const yy = y + dy; if (yy < 0 || yy >= gh) continue;
      for (let dx = -gap; dx <= gap; dx++) {
        if (dx * dx + dy * dy > gap2) continue;
        const xx = x + dx; if (xx < 0 || xx >= gw) continue;
        const j = yy * gw + xx, b = block[j];
        if (b === -1) block[j] = I.i; else if (b !== I.i) block[j] = -2;
      }
    }
    const nb = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (const [ddx, ddy] of nb) {
      const xx = x + ddx, yy = y + ddy;
      if (xx < 1 || yy < 1 || xx >= gw - 1 || yy >= gh - 1) continue;
      const j = yy * gw + xx;
      if (claimable(I, j)) I.heap.push(cost(I, xx, yy), j);
    }
  };
  for (const I of isl) claim(I, Math.round(I.sy) * gw + Math.round(I.sx));
  let active = N;
  while (active > 0) {
    active = 0;
    for (const I of isl) {
      if (I.done) continue;
      let grew = false;
      while (I.heap.size) {
        const j = I.heap.pop();
        if (claimable(I, j)) { claim(I, j); grew = true; break; }
      }
      if (!grew || I.count >= I.target) I.done = true; else active++;
    }
  }

  // 3a. Smooth: remove one-cell spikes and fill one-cell notches
  for (let pass = 0; pass < 2; pass++) {
    const next = owner.slice();
    for (let y = 1; y < gh - 1; y++) for (let x = 1; x < gw - 1; x++) {
      const idx = y * gw + x, o = owner[idx];
      const counts = new Map(); let water = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const n = owner[idx + dy * gw + dx];
        if (n === -1) water++; else counts.set(n, (counts.get(n) || 0) + 1);
      }
      if (o >= 0 && (counts.get(o) || 0) <= 2) next[idx] = -1;
      else if (o === -1 && counts.size === 1) {
        const [n, c] = counts.entries().next().value;
        if (c >= 6) next[idx] = n;
      }
    }
    owner.set(next);
  }

  // 3b. Fill trapped water (lakes) inside an island
  const ocean = new Uint8Array(total);
  const stack = [];
  for (let x = 0; x < gw; x++) { stack.push(x, (gh - 1) * gw + x); }
  for (let y = 0; y < gh; y++) { stack.push(y * gw, y * gw + gw - 1); }
  while (stack.length) {
    const j = stack.pop();
    if (ocean[j] || owner[j] !== -1) continue;
    ocean[j] = 1;
    const x = j % gw, y = (j / gw) | 0;
    if (x > 0) stack.push(j - 1); if (x < gw - 1) stack.push(j + 1);
    if (y > 0) stack.push(j - gw); if (y < gh - 1) stack.push(j + gw);
  }
  for (let j = 0; j < total; j++) {
    if (owner[j] !== -1 || ocean[j]) continue;
    // assign the lake to the nearest island cell found by scanning outward
    const x = j % gw, y = (j / gw) | 0;
    outer: for (let r = 1; r < 20; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= gw || yy >= gh) continue;
      const n = owner[yy * gw + xx];
      if (n >= 0) { owner[j] = n; break outer; }
    }
  }

  // 4. Country facts: area, centroid, label point (farthest from coast), coastline length
  const dist = new Float32Array(total);
  for (let j = 0; j < total; j++) dist[j] = owner[j] === -1 ? 0 : 1e9;
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {   // two-pass chamfer distance to water
    const j = y * gw + x; if (!dist[j]) continue;
    if (x > 0) dist[j] = Math.min(dist[j], dist[j - 1] + 1);
    if (y > 0) dist[j] = Math.min(dist[j], dist[j - gw] + 1);
    if (x > 0 && y > 0) dist[j] = Math.min(dist[j], dist[j - gw - 1] + 1.414);
    if (x < gw - 1 && y > 0) dist[j] = Math.min(dist[j], dist[j - gw + 1] + 1.414);
  }
  for (let y = gh - 1; y >= 0; y--) for (let x = gw - 1; x >= 0; x--) {
    const j = y * gw + x; if (!dist[j]) continue;
    if (x < gw - 1) dist[j] = Math.min(dist[j], dist[j + 1] + 1);
    if (y < gh - 1) dist[j] = Math.min(dist[j], dist[j + gw] + 1);
    if (x < gw - 1 && y < gh - 1) dist[j] = Math.min(dist[j], dist[j + gw + 1] + 1.414);
    if (x > 0 && y < gh - 1) dist[j] = Math.min(dist[j], dist[j + gw - 1] + 1.414);
  }
  const names = [...NAMES];
  for (let i = names.length - 1; i > 0; i--) { const k = Math.floor(rng() * (i + 1)); [names[i], names[k]] = [names[k], names[i]]; }
  const countries = isl.map(I => ({
    id: I.i, name: names[I.i % names.length], area: 0, sx: 0, sy: 0, coast: 0,
    label: null, best: -1, bbox: { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity },
  }));
  let land = 0;
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const j = y * gw + x, o = owner[j]; if (o < 0) continue;
    const c = countries[o]; c.area++; land++; c.sx += x; c.sy += y;
    if (dist[j] < 1.5) c.coast++;
    if (dist[j] > c.best) { c.best = dist[j]; c.label = { x, y }; }
    const b = c.bbox; b.x0 = Math.min(b.x0, x); b.y0 = Math.min(b.y0, y); b.x1 = Math.max(b.x1, x); b.y1 = Math.max(b.y1, y);
  }
  for (const c of countries) {
    c.centroid = { x: (c.sx / c.area + 0.5) * cell, y: (c.sy / c.area + 0.5) * cell };
    c.label = { x: (c.label.x + 0.5) * cell, y: (c.label.y + 0.5) * cell };
    c.bbox = { x0: c.bbox.x0 * cell, y0: c.bbox.y0 * cell, x1: (c.bbox.x1 + 1) * cell, y1: (c.bbox.y1 + 1) * cell };
    c.areaShare = c.area / land;                 // share of all land
    c.latitude = c.centroid.y / height;          // 0 = north edge, 1 = south edge
    delete c.sx; delete c.sy; delete c.best;
  }
  return { seed: String(seed), players: N, width, height, cell, gw, gh, owner, countries };
}
