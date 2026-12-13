// Paints a generated island map onto a <canvas> in a hand-painted fantasy style:
// textured olive/green land, icy coasts, blue-grey ocean with coastal glow and ripple lines.
import { makeNoise, hashSeed } from '../../shared/mapgen.js';

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

// Chamfer distance transform: distance (px) from every pixel where `inside` is true to the nearest pixel where it's false.
function distanceField(w, h, inside) {
  const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = inside(i) ? 1e9 : 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const j = y * w + x; let v = d[j]; if (!v) continue;
    if (x > 0) v = Math.min(v, d[j - 1] + 1);
    if (y > 0) { v = Math.min(v, d[j - w] + 1); if (x > 0) v = Math.min(v, d[j - w - 1] + 1.414); if (x < w - 1) v = Math.min(v, d[j - w + 1] + 1.414); }
    d[j] = v;
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const j = y * w + x; let v = d[j]; if (!v) continue;
    if (x < w - 1) v = Math.min(v, d[j + 1] + 1);
    if (y < h - 1) { v = Math.min(v, d[j + w] + 1); if (x < w - 1) v = Math.min(v, d[j + w + 1] + 1.414); if (x > 0) v = Math.min(v, d[j + w - 1] + 1.414); }
    d[j] = v;
  }
  return d;
}

/**
 * Prepare the painted base layer once per map. Returns an object used by drawMap() and countryAt().
 */
export function paintMap(map) {
  const { width: W, height: H, cell, gw, gh, owner } = map;
  const n = makeNoise(hashSeed(map.seed + '|paint'));

  // Which country owns each pixel. The lookup point is warped by noise so coasts look jagged and hand-drawn.
  const px = new Int16Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const wx = x + (n.value(x * 0.06, y * 0.06) - 0.5) * cell * 2.4 + (n.value(x * 0.35 + 7, y * 0.35) - 0.5) * cell * 0.9;
    const wy = y + (n.value(x * 0.06 + 31, y * 0.06) - 0.5) * cell * 2.4 + (n.value(x * 0.35, y * 0.35 + 7) - 0.5) * cell * 0.9;
    const gx = Math.min(gw - 1, Math.max(0, (wx / cell) | 0)), gy = Math.min(gh - 1, Math.max(0, (wy / cell) | 0));
    px[y * W + x] = owner[gy * gw + gx];
  }
  const toLand = distanceField(W, H, i => px[i] === -1);   // in water: distance to nearest land
  const toSea = distanceField(W, H, i => px[i] !== -1);    // on land: distance to nearest water

  const img = new ImageData(W, H);
  const data = img.data;
  for (let y = 0; y < H; y++) {
    const lat = Math.abs(y / H - 0.5) * 2;   // 0 at the equator, 1 at the poles
    for (let x = 0; x < W; x++) {
      const i = y * W + x, o = i * 4;
      let r, g, b;
      if (px[i] === -1) {
        // ---- Ocean ----
        const d = toLand[i];
        const v = n.fbm(x * 0.004, y * 0.004, 4) - 0.5;
        r = 64 + v * 22; g = 94 + v * 24; b = 108 + v * 22;
        const glow = Math.exp(-d / 22);                               // light shallows near the coast
        r = mix(r, 122, glow * 0.62); g = mix(g, 160, glow * 0.62); b = mix(b, 170, glow * 0.62);
        const deep = smooth(30, 70, d) * 0.12;                        // darker open sea
        r *= 1 - deep; g *= 1 - deep; b *= 1 - deep;
        const dw = d + (n.value(x * 0.05, y * 0.05) - 0.5) * 2.5;     // wobbly ripple lines
        for (const [k, a] of [[2.5, 0.75], [5, 0.5], [7.5, 0.3]]) {
          const line = Math.max(0, 1 - Math.abs(dw - k) / 0.7) * a;
          r = mix(r, 214, line); g = mix(g, 232, line); b = mix(b, 236, line);
        }
      } else {
        // ---- Land ----
        const d = toSea[i];
        const big = n.fbm(x * 0.0055 + 100, y * 0.0055, 5);
        const mid = n.fbm(x * 0.03, y * 0.03 + 50, 3) - 0.5;
        const fine = n.fbm(x * 0.09 + 20, y * 0.09, 2) - 0.5;
        const t = smooth(0.36, 0.64, big + mid * 0.45 + fine * 0.18);
        r = mix(128, 166, t); g = mix(112, 176, t); b = mix(52, 62, t);   // olive-brown → yellow-green
        const hi = smooth(0.62, 0.8, n.fbm(x * 0.02 + 77, y * 0.02, 3)) * 0.35;   // sunlit patches
        r = mix(r, 178, hi); g = mix(g, 186, hi); b = mix(b, 72, hi);
        const ochre = smooth(0.55, 0.75, n.fbm(x * 0.012 + 300, y * 0.012, 3)) * 0.25;
        r = mix(r, 140, ochre); g = mix(g, 104, ochre); b = mix(b, 52, ochre);
        const grain = (n.value(x * 0.45, y * 0.45) - 0.5) * 18 + (n.value(x * 1.3 + 9, y * 1.3) - 0.5) * 10;
        r += grain; g += grain; b += grain * 0.6;
        // Frost on some coasts, more likely toward the poles
        const f = n.fbm(x * 0.006 + 500, y * 0.006, 4) + lat * 0.18 + (n.value(x * 0.04, y * 0.04) - 0.5) * 0.08;
        const frost = smooth(0.7, 0.78, f) * (1 - smooth(12, 55, d)) * 0.95;
        if (frost > 0) {
          const speck = n.value(x * 0.9, y * 0.9), speck2 = n.value(x * 2.1 + 3, y * 2.1);
          r = mix(r, 150 + speck * 70 + speck2 * 20, frost); g = mix(g, 188 + speck * 50 + speck2 * 15, frost); b = mix(b, 212 + speck * 35, frost);
        }
        // Coast: thin dark edge, then a slightly lighter rim
        if (d < 1.6) { r = mix(r, 70, 0.75); g = mix(g, 84, 0.75); b = mix(b, 74, 0.75); }
        else if (d < 4) { const k = 0.25 * (1 - (d - 1.6) / 2.4); r += 30 * k; g += 30 * k; b += 24 * k; }
        // Gentle inland shading
        const shade = (smooth(4, 60, d) - 0.5) * 8;
        r += shade; g += shade; b += shade;
      }
      // Vignette
      const vx = x / W - 0.5, vy = y / H - 0.5;
      const vig = 1 - smooth(0.25, 0.75, Math.sqrt(vx * vx + vy * vy)) * 0.22;
      data[o] = r * vig; data[o + 1] = g * vig; data[o + 2] = b * vig; data[o + 3] = 255;
    }
  }
  return { map, img, px, toSea, overlays: new Map() };
}

// Highlight overlay for one country (cached): bright outline + light tint
function overlayFor(painted, id, color, fill = 28) {
  const key = id + ':' + color + ':' + fill;
  if (painted.overlays.has(key)) return painted.overlays.get(key);
  const { map: { width: W, height: H }, px, toSea } = painted;
  const [cr, cg, cb] = color;
  const img = new ImageData(W, H);
  for (let i = 0; i < px.length; i++) {
    if (px[i] !== id) continue;
    const d = toSea[i], o = i * 4;
    const a = d < 3 ? Math.max(220, fill) : d < 6 ? Math.max(fill, 110 * (1 - (d - 3) / 3) + 28) : fill;
    img.data[o] = cr; img.data[o + 1] = cg; img.data[o + 2] = cb; img.data[o + 3] = a;
  }
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  c.getContext('2d').putImageData(img, 0, 0);
  painted.overlays.set(key, c);
  return c;
}

/**
 * Draw the painted map into a canvas. Options:
 *   highlight: country id to outline (hover/selected)
 *   mine: the viewing player's country id (outlined in gold)
 */
export function drawMap(canvas, painted, { highlight = -1, mine = -1, labels = true, allies = [], dead = [], subtitles = {}, marks = {}, haze = {} } = {}) {
  const { map } = painted;
  if (canvas.width !== map.width) canvas.width = map.width;
  if (canvas.height !== map.height) canvas.height = map.height;
  const ctx = canvas.getContext('2d');
  ctx.putImageData(painted.img, 0, 0);
  for (const id of dead) ctx.drawImage(overlayFor(painted, id, [20, 20, 24], 150), 0, 0);
  for (const id of allies) ctx.drawImage(overlayFor(painted, id, [120, 230, 210]), 0, 0);
  if (mine >= 0) ctx.drawImage(overlayFor(painted, mine, [255, 214, 120]), 0, 0);
  if (highlight >= 0 && highlight !== mine) ctx.drawImage(overlayFor(painted, highlight, [255, 255, 255]), 0, 0);
  // smog over islands that burn a lot of fuel (public emissions)
  for (const [id, a] of Object.entries(haze)) {
    const c = map.countries[id]; if (!c || a < 0.02) continue;
    const r = Math.sqrt(c.area) * map.cell * 0.7;
    const g = ctx.createRadialGradient(c.label.x, c.label.y, r * 0.1, c.label.x, c.label.y, r);
    g.addColorStop(0, `rgba(96, 88, 74, ${0.55 * a})`); g.addColorStop(1, 'rgba(96, 88, 74, 0)');
    ctx.fillStyle = g; ctx.fillRect(c.label.x - r, c.label.y - r, r * 2, r * 2);
  }
  if (!labels) return;
  for (const c of map.countries) {
    const size = Math.max(14, Math.min(26, Math.sqrt(c.area) * 0.32));
    ctx.font = `600 ${size}px "Cinzel", "Trajan Pro", Georgia, serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if ('letterSpacing' in ctx) ctx.letterSpacing = '2px';
    ctx.shadowColor = 'rgba(20, 28, 24, 0.85)'; ctx.shadowBlur = 5;
    ctx.fillStyle = c.id === highlight ? '#ffffff' : dead.includes(c.id) ? 'rgba(170, 170, 170, 0.8)' : 'rgba(240, 234, 214, 0.95)';
    ctx.fillText(c.name.toUpperCase(), c.label.x, c.label.y);
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    if (subtitles[c.id]) {
      ctx.font = `500 ${Math.round(size * 0.62)}px system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(240, 234, 214, 0.85)';
      ctx.fillText(subtitles[c.id], c.label.x, c.label.y + size * 0.95);
    }
    if (marks[c.id]) {
      ctx.font = `${Math.round(size * 1.1)}px system-ui, sans-serif`;
      ctx.fillText(marks[c.id], c.label.x, c.label.y - size * 1.15);
    }
    ctx.shadowBlur = 0;
  }
}

// Which country is at map coordinate (x, y)? -1 for ocean.
export function countryAt(painted, x, y) {
  const { width: W, height: H } = painted.map;
  x = Math.floor(x); y = Math.floor(y);
  if (x < 0 || y < 0 || x >= W || y >= H) return -1;
  return painted.px[y * W + x];
}
