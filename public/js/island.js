// Mini Gods: isometric close-up ("diorama") of one island.
// The island's real shape from the world map is turned into a tile grid, then filled with
// houses (population), farms and mines (land use), upgrade buildings, smog (air quality),
// water colour (water quality), smoke from chimneys and spinning wind turbines.
import { mulberry32, hashSeed } from '/shared/mapgen.js';

const NI = 30;                // tiles across your own island
const N = 90;                 // tiles per side of the whole window: the sea and the islands around yours
const TW = 30, TH = 15;       // tile size in px
const HZ = 5;                 // px per height level
const W = N * TW, TOP = 110;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const OPEN_SEA = [48, 104, 128];              // the sea away from your coast
const FOREIGN_GRASS = [112, 132, 86];         // other nations' land: drawn plainer, so yours stands out
const FOREIGN_STATE = { env: { land: 55 }, civ: 30 };
const TOWN_MAX = 6;                           // an ally's town reaches at most this many tiles from its capital
const landColour = l => (l < 50 ? mixc([146, 120, 80], [128, 146, 84], (l - 5) / 45) : mixc([128, 146, 84], [86, 166, 80], (l - 50) / 40));
const mixc = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * clamp(t, 0, 1)));
const rgb = (c, k = 1) => `rgb(${Math.round(c[0] * k)},${Math.round(c[1] * k)},${Math.round(c[2] * k)})`;
const hash2 = (i, j, s) => { let h = Math.imul(i * 374761393 + j * 668265263 + s * 2246822519, 3266489917); h ^= h >>> 15; return (h >>> 0) / 4294967296; };

// ---------- sprites ----------
// Kenney's CC0 city and nature kits, rendered in Blender at this view's angle (tools/sprites), in
// three looks by living conditions. Until they load, the hand-drawn shapes below stand in.
const SPRITES = { atlas: null, img: {}, ready: false, views: new Set() };
fetch('/img/island/atlas.json').then(r => r.json()).then(a => {
  SPRITES.atlas = a;
  return Promise.all(Object.keys(a.looks).map(l => new Promise(done => {
    const im = new Image(); im.onload = () => { SPRITES.img[l] = im; done(); }; im.onerror = done; im.src = `/img/island/${l}.webp`;
  })));
}).then(() => {
  SPRITES.ready = Object.keys(SPRITES.atlas?.looks || {}).every(l => SPRITES.img[l]);
  for (const v of SPRITES.views) v.dirty = true;
}).catch(() => {});

/** How a town looks at these living conditions: run-down, tidy or thriving. */
export const LOOKS = [[0, 'dirty', 'Run-down'], [40, 'good', 'Tidy'], [70, 'verygood', 'Thriving']];
export function townLook(living) { let i = 0; while (i + 1 < LOOKS.length && living >= LOOKS[i + 1][0]) i++; return { id: LOOKS[i][1], name: LOOKS[i][2], next: LOOKS[i + 1] || null }; }

/** Civilization progress 0–100 and its age name, from what a player can see about their own island. */
export function civProgress(m) {
  const clean = m.forecast?.energyNeed ? Math.min(1, m.cleanEnergy / m.forecast.energyNeed) : 0;
  const v = Math.round(m.upgrades.length / 12 * 45 + m.living / 100 * 35 + clean * 20);
  const ages = [[0, 'Age of Smoke'], [20, 'Age of Awakening'], [40, 'Age of Renewal'], [60, 'Age of Harmony'], [80, 'Golden Age']];
  let i = 0; while (i + 1 < ages.length && v >= ages[i + 1][0]) i++;
  return { value: v, age: ages[i][1], next: ages[i + 1]?.[1] || null, from: ages[i][0], to: ages[i + 1]?.[0] ?? 100, clean };
}

export class IslandView {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.base = document.createElement('canvas');
    this.key = null; this.state = null; this.dirty = true;
    this.particles = []; this.t = 0; this.running = false; this.raf = 0;
    SPRITES.views.add(this);
    addEventListener('resize', () => { clearTimeout(this.rz); this.rz = setTimeout(() => { this.dirty = true; }, 150); });
  }

  // ---------- shape (once per island) ----------
  setShape(map, id) {
    const key = map.seed + ':' + id;
    if (this.key === key) return;
    this.key = key; this.dirty = true;
    const c = map.countries[id], cell = map.cell, gw = map.gw, gh = map.gh;
    const x0 = c.bbox.x0 / cell, y0 = c.bbox.y0 / cell, x1 = c.bbox.x1 / cell, y1 = c.bbox.y1 / cell;
    // one tile is `step` map cells; your island spans NI tiles in the middle of an N-tile window
    const step = (Math.max(x1 - x0, y1 - y0) * 1.05 + 1) / NI;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, sx = cx - N / 2 * step, sy = cy - N / 2 * step;
    const land = new Uint8Array(N * N), anyLand = new Uint8Array(N * N), owner = new Int16Array(N * N).fill(-1);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const gx = Math.floor(sx + (i + 0.5) * step), gy = Math.floor(sy + (j + 0.5) * step);
      const o = gx >= 0 && gy >= 0 && gx < gw && gy < gh ? map.owner[gy * gw + gx] : -1;
      const k = j * N + i;
      owner[k] = o;
      if (o >= 0) anyLand[k] = 1;
      if (o === id) land[k] = 1;
    }
    // distance to coast (land) and to land (water)
    const bfs = (isSeed) => {
      const d = new Int16Array(N * N).fill(999), q = [];
      for (let k = 0; k < N * N; k++) if (isSeed(k)) { d[k] = 0; q.push(k); }
      for (let h = 0; h < q.length; h++) {
        const k = q[h], i = k % N, j = (k / N) | 0;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= N || b >= N) continue;
          const n = b * N + a; if (d[n] > d[k] + 1) { d[n] = d[k] + 1; q.push(n); }
        }
      }
      return d;
    };
    const toWater = bfs(k => !anyLand[k]), toLand = bfs(k => land[k]), toAny = bfs(k => anyLand[k]);
    const height = new Uint8Array(N * N);
    for (let k = 0; k < N * N; k++) height[k] = anyLand[k] ? 1 + Math.min(2, Math.floor((toWater[k] - 1) / 3)) : 0;
    // the neighbours. `wild` is all a stranger sees: the bare land and its woods. `built` (a town
    // round the capital, fields, woods) shows only once they are your ally. Both fixed by the map seed.
    const foreign = new Map();
    for (let k = 0; k < N * N; k++) {
      const o = owner[k]; if (o < 0 || o === id) continue;
      const L = map.countries[o].label, li = (L.x / cell - sx) / step - 0.5, lj = (L.y / cell - sy) / step - 0.5;
      const d = Math.hypot(k % N - li, ((k / N) | 0) - lj), r = hash2(k, 13, o + 1), coast = toWater[k] === 1;
      const wild = (coast ? r < 0.14 : r < 0.42) ? 'tree' : null;
      foreign.set(k, { o, d, r, coast, wild });
    }
    // each neighbour's land near its capital, nearest first: where an ally's town grows
    const townOrder = new Map();
    for (const [k, f] of foreign) if (f.d <= TOWN_MAX) (townOrder.get(f.o) || townOrder.set(f.o, []).get(f.o)).push(k);
    for (const list of townOrder.values()) list.sort((a, b) => foreign.get(a).d - foreign.get(b).d);
    const rng = mulberry32(hashSeed(key + '|isle'));
    const tiles = [];
    for (let k = 0; k < N * N; k++) if (land[k]) tiles.push(k);
    // city centre = the label point, snapped to land
    let ci = (c.label.x / cell - sx) / step, cj = (c.label.y / cell - sy) / step;
    const dc = k => Math.hypot(k % N - ci, ((k / N) | 0) - cj);
    const byCenter = [...tiles].sort((a, b) => dc(a) - dc(b));
    const center = byCenter[0];
    ci = center % N; cj = (center / N) | 0;
    const nCity = Math.max(8, Math.round(tiles.length * 0.2));
    const city = byCenter.slice(0, nCity);
    const used = new Set();
    const take = (list) => { const k = list.find(t => !used.has(t)); if (k !== undefined) used.add(k); return k; };
    const coast = shuffle(rng, tiles.filter(k => toWater[k] === 1));
    const ring = byCenter.slice(nCity, nCity + 30);
    // roads cross the city along the centre row and column
    const roads = city.filter(k => k % N === ci || ((k / N) | 0) === cj);
    for (const k of roads) used.add(k);
    const slots = {
      coalplant: take(coast), port: take(coast), dam: take(coast), watertreat: take(coast), nuclear: take(coast),
      school: take(ring), colleges: take(ring), university: take(city.slice(2)), clinics: take(ring), hospitals: take(ring), cleanwater: take(ring),
    };
    const solar = []; for (let n = 0; n < 4; n++) { const k = take(ring.slice(6)); if (k !== undefined) solar.push(k); }
    const cityFree = city.filter(k => !used.has(k));
    const outer = [...tiles].filter(k => !used.has(k) && !city.includes(k)).sort((a, b) => dc(b) - dc(a));
    const mines = outer.slice(0, Math.round(outer.length * 0.45));
    const rural = shuffle(rng, outer.filter(k => !mines.includes(k)));
    // flood-prone low coast tiles, shallow-water tiles
    const lowCoast = tiles.filter(k => toWater[k] === 1);
    this.shape = { land, anyLand, foreign, townOrder, toAny, height, toWater, toLand, city, cityFree, roads, slots, solar, mines, rural, lowCoast, ci, cj, polar: Math.abs(c.latitude - 0.5) > 0.3, seed: hashSeed(key) };
  }

  setState(s) {
    const sig = JSON.stringify(s);
    if (sig !== this.sig) { this.sig = sig; this.state = s; this.dirty = true; }
  }

  // ---------- projection ----------
  pos(k, lift = 0) {
    const i = k % N, j = (k / N) | 0;
    return { x: W / 2 + (i - j) * TW / 2, y: TOP + (i + j) * TH / 2 + TH / 2 - (this.shape.height[k] * HZ) - lift };
  }

  // ---------- static layer ----------
  renderBase() {
    const sh = this.shape, st = this.state;
    const cr = this.crop = this.frameIsland();
    // drawn at the size it is shown at (the stage stretches the crop to fill it), so pieces stay sharp
    const shown = (this.canvas.parentElement?.clientWidth || cr.w) / cr.w;
    const dpr = this.dpr = clamp(Math.min(2, window.devicePixelRatio || 1) * Math.max(1, shown), 1, 4);
    const b = this.base; b.width = Math.round(cr.w * dpr); b.height = Math.round(cr.h * dpr);
    const g = b.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, -cr.x * dpr, -cr.y * dpr);
    const env = st.env;
    // dirty land is brown and bare; clean land is green. Water goes from murky olive to clear turquoise.
    const grass = landColour(env.land);
    const drought = st.disaster?.type === 'drought';
    const grassC = drought ? mixc(grass, [196, 170, 100], 0.55) : grass;
    let waterC = env.water < 50 ? mixc([92, 94, 58], [60, 112, 120], (env.water - 5) / 45) : mixc([60, 112, 120], [38, 154, 192], (env.water - 50) / 40);
    if (st.disaster?.type === 'waterpol' || st.disaster?.type === 'spill') waterC = mixc(waterC, [70, 74, 52], 0.5);
    const sand = [214, 196, 146];

    // decide what stands on every tile
    const obj = new Map();
    const popShare = clamp(st.pop / st.popCap, 0, 1);
    const nHouses = Math.round(sh.cityFree.length * clamp(0.25 + popShare * 1.25, 0.2, 1));
    sh.cityFree.slice(0, nHouses).forEach((k, n) => {
      const tower = st.civ > 45 && n < nHouses * (st.civ - 40) / 90;
      obj.set(k, tower ? 'tower' : st.civ > 22 ? 'house' : 'hut');
    });
    const lu = st.landUse;
    const mineTypes = [];
    for (const r of ['coal', 'oil', 'copper']) for (let n = 0; n < Math.round(lu[r] / 10); n++) mineTypes.push(r);
    const nMines = Math.round(sh.mines.length * (100 - lu.agri) / 100 * 0.55);
    sh.mines.slice(0, nMines).forEach((k, n) => obj.set(k, 'mine-' + (mineTypes[n % Math.max(1, mineTypes.length)] || 'coal')));
    const freeRural = [...sh.mines.slice(nMines), ...sh.rural];
    const nFields = Math.round(freeRural.length * lu.agri / 100 * 0.8);
    freeRural.slice(0, nFields).forEach(k => obj.set(k, 'field'));
    const treeChance = 0.12 + env.land / 100 * 0.7;
    for (const k of [...freeRural.slice(nFields), ...sh.cityFree.slice(nHouses)]) if (hash2(k, 7, sh.seed) < treeChance) obj.set(k, 'tree');
    const has = u => st.upgrades.includes(u);
    const sl = sh.slots;
    const put = (slot, what) => { if (slot !== undefined) obj.set(slot, what); };
    if (st.cleanShare < 0.999 || !st.alive) put(sl.coalplant, 'coalplant');
    if (has('roads')) put(sl.port, 'port');
    if (has('hydro')) put(sl.dam, 'dam');
    if (has('watertreat')) put(sl.watertreat, 'tanks');
    if (has('nuclear')) put(sl.nuclear, 'nuclear');
    for (const u of ['school', 'colleges', 'university', 'clinics', 'hospitals', 'cleanwater']) {
      const id = u === 'school' ? 'schools' : u;
      if (has(id)) put(sl[u], u);
    }
    if (has('solar')) sh.solar.forEach((k, n) => obj.set(k, n % 2 ? 'turbine' : 'solar'));

    this.emit = []; this.turbines = []; this.pumps = []; this.fires = []; this.sparkles = []; this.train = null;
    const roadSet = new Set(has('roads') || has('transit') ? sh.roads : []);
    // litter: people who were never taught not to drop it in the streets, and it washes out to sea
    const streets = [...sh.city].sort((a, b) => hash2(a, 3, sh.seed) - hash2(b, 3, sh.seed));
    const litterSet = new Set(streets.slice(0, Math.round(streets.length * clamp((st.litter || 0) / 0.8 * 0.6, 0, 0.9))));
    const seaLitter = clamp((st.litterWater || 0) * 0.09 + (env.water < 35 ? (35 - env.water) / 120 : 0), 0, 0.5);
    const flood = st.disaster?.type === 'flood';
    const allies = new Set(st.allies || []);
    const look = townLook(st.living ?? 50).id;
    // an ally's town is as big as its real population, with towers once it has built a lot
    const allyObj = new Map();
    for (const o of allies) {
      const info = st.allyInfo?.[o], order = sh.townOrder.get(o);
      if (!info || !order) continue;
      const n = Math.min(order.length, Math.round(6 + info.pop / 1000 * 22));
      const towers = clamp((info.built - 4) / 10, 0, 0.6);
      order.forEach((k, idx) => { if (idx < n) allyObj.set(k, idx < n * towers ? 'tower' : info.built >= 2 ? 'house' : 'hut'); });
    }

    for (let d = 0; d < 2 * N - 1; d++) {
      for (let i = Math.max(0, d - N + 1); i <= Math.min(N - 1, d); i++) {
        const j = d - i, k = j * N + i;
        const p = this.pos(k);
        // only what lands in the view
        if (p.x < cr.x - TW || p.x > cr.x + cr.w + TW || p.y < cr.y - TH * 2 || p.y > cr.y + cr.h + TH * 2) continue;
        if (!sh.anyLand[k]) {
          // your own coast's water shows your water quality; the open sea fades to a plain sea
          const shallow = sh.toAny[k] === 1 ? 0.35 : sh.toAny[k] === 2 ? 0.15 : 0;
          const c = mixc(mixc(waterC, OPEN_SEA, (sh.toLand[k] - 3) / 9), [150, 200, 200], shallow);
          diamond(g, p.x, p.y + 2, TW, TH, rgb(c, 0.92 + hash2(i, j, 3) * 0.08));
          if (sh.toLand[k] <= 3 && hash2(i, j, 21) < seaLitter) specks(g, p.x, p.y + 2, k, 2, true);
          else if (hash2(i, j, 9) < 0.04 * clamp(env.water / 50, 0.2, 1.6)) this.sparkles.push({ x: p.x, y: p.y + 2, ph: hash2(i, j, 11) * 6 });
          continue;
        }
        // ground column
        const h = sh.height[k];
        const coastal = sh.toWater[k] === 1;
        const theirs = !sh.land[k];
        const fo = theirs ? sh.foreign.get(k).o : -1;
        const ground = !theirs ? grassC : allies.has(fo) && st.allyInfo?.[fo] ? landColour(st.allyInfo[fo].land) : FOREIGN_GRASS;
        let top = coastal ? mixc(ground, sand, 0.55) : ground;
        if (roadSet.has(k)) top = [150, 146, 136];
        if (flood && coastal && !theirs) top = mixc(top, waterC, 0.6);
        const nb = (a, b) => (a < 0 || b < 0 || a >= N || b >= N) ? 0 : sh.height[b * N + a];
        const hr = nb(i + 1, j), hl = nb(i, j + 1);
        const soil = [132, 104, 74];
        if (h > hl) quad(g, p.x - TW / 2, p.y, p.x, p.y + TH / 2, p.x, p.y + TH / 2 + (h - hl) * HZ + (hl ? 0 : 3), p.x - TW / 2, p.y + (h - hl) * HZ + (hl ? 0 : 3), rgb(soil, 0.82));
        if (h > hr) quad(g, p.x, p.y + TH / 2, p.x + TW / 2, p.y, p.x + TW / 2, p.y + (h - hr) * HZ + (hr ? 0 : 3), p.x, p.y + TH / 2 + (h - hr) * HZ + (hr ? 0 : 3), rgb(soil, 0.62));
        diamond(g, p.x, p.y, TW, TH, rgb(top, 0.94 + hash2(i, j, 5) * 0.08));
        if (theirs) {
          const f = sh.foreign.get(k), ally = allies.has(f.o);
          const what = !ally ? f.wild : allyObj.get(k) || (!f.coast && f.r < 0.3 ? 'field' : f.wild);
          const info = ally && st.allyInfo?.[f.o];
          this.drawObject(g, what, p, k, info ? { env: { land: info.land }, civ: 30 } : FOREIGN_STATE, info ? townLook(info.living ?? 50).id : 'good');
          continue;
        }
        if (roadSet.has(k)) { g.strokeStyle = 'rgba(240,230,200,.5)'; g.setLineDash([2, 3]); line(g, p.x - TW / 4, p.y - TH / 4, p.x + TW / 4, p.y + TH / 4); g.setLineDash([]); }
        this.drawObject(g, obj.get(k), p, k, st, look);
        if (litterSet.has(k)) specks(g, p.x, p.y, k, obj.has(k) ? 3 : 5, false, obj.has(k));
      }
    }
    if (has('transit') && sh.roads.length) {
      const row = sh.roads.filter(k => ((k / N) | 0) === sh.cj).sort((a, b) => a - b);
      if (row.length > 1) this.train = { a: this.pos(row[0], 3), b: this.pos(row[row.length - 1], 3) };
    }
    if (st.disaster?.type === 'wildfire') {
      for (const k of sh.rural.slice(0, 6)) this.fires.push(this.pos(k));
    }
    this.dirty = false;
  }

  /** The part of the world to show: your island in the clear band under the title and above the
   *  chips, at the shape of the space it is shown in, so the sea runs past every edge. */
  frameIsland() {
    const sh = this.shape;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let k = 0; k < N * N; k++) if (sh.land[k]) { const q = this.pos(k); x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); }
    x0 -= TW * 0.7; x1 += TW * 0.7; y0 -= 36; y1 += TH * 1.5;
    const box = this.canvas.parentElement, sw = box?.clientWidth || 1000, shh = box?.clientHeight || 640;
    const A = clamp(sw / Math.max(1, shh), 0.6, 3.2);
    const BAND_TOP = 0.2, BAND = 0.7, SIDE = 0.92;     // the island sits in this share of the view
    let w = Math.max((x1 - x0) / SIDE, (y1 - y0) / BAND * A), h = w / A;
    const x = (x0 + x1) / 2 - w / 2, y = y0 - h * BAND_TOP - (h * BAND - (y1 - y0)) / 2;
    return { x, y, w, h };
  }

  /** One piece from the sprite sheets; false if there is none to draw (the shapes below step in). */
  sprite(g, what, p, k, look) {
    const r = hash2(k, 1, 77), A = SPRITES.atlas;
    const key = what === 'tree' ? (this.shape.polar ? 'pine-' + (r < 0.5 ? 0 : 1) : 'tree-' + Math.floor(r * 4))
      : what === 'house' ? 'house-' + Math.floor(r * 6) : what === 'hut' ? 'hut-' + Math.floor(r * 3)
      : what === 'tower' ? 'tower-' + Math.floor(r * 6) : what === 'field' ? 'field-' + (r < 0.55 ? 0 : 1) : what;
    const e = A.looks[look]?.[key];
    if (!e) return false;
    const s = A.ss, x0 = p.x - e.ax / s, y0 = p.y - e.ay / s;
    g.drawImage(SPRITES.img[look], e.x, e.y, e.w, e.h, x0, y0, e.w / s, e.h / s);
    const at = q => ({ x: x0 + q[0] / s, y: y0 + q[1] / s });
    for (const q of e.emit || []) this.emit.push({ ...at(q), kind: what === 'nuclear' ? 'steam' : 'coal' });
    if (e.hub) this.turbines.push({ ...at(e.hub), ph: r * 6, len: 9 });
    if (e.pivot) this.pumps.push({ ...at(e.pivot), ph: r * 6, len: 6 });
    return true;
  }

  drawObject(g, what, p, k, st, look = 'good') {
    if (!what) return;
    if (SPRITES.ready && this.sprite(g, what, p, k, look)) return;
    const { x, y } = p;
    const r = hash2(k, 1, 77);
    switch (what) {
      case 'tree': {
        const leaf = mixc([150, 130, 70], this.shape.polar ? [58, 112, 82] : [70, 132, 66], st.env.land / 80);
        g.fillStyle = '#5b4632'; g.fillRect(x - 1, y - 6, 2, 6);
        if (this.shape.polar || r > 0.6) { tri(g, x, y - 18, x - 5, y - 4, x + 5, y - 4, rgb(leaf, 0.9)); tri(g, x, y - 18, x, y - 4, x + 5, y - 4, rgb(leaf, 0.72)); }
        else { circle(g, x, y - 9, 5.5, rgb(leaf)); circle(g, x + 1.5, y - 10.5, 2.5, rgb(leaf, 1.15)); }
        break;
      }
      case 'field': {
        const c = r < 0.5 ? [206, 182, 92] : [134, 170, 82];
        diamond(g, x, y, TW * 0.86, TH * 0.86, rgb(c));
        g.strokeStyle = rgb(c, 0.78); g.lineWidth = 1;
        for (let n = -2; n <= 2; n++) { const ox = n * 3.2, oy = n * 1.6; line(g, x + ox + 4.5, y + oy - 2.25, x + ox - 4.5, y + oy + 2.25); }
        break;
      }
      case 'hut': box(g, x, y, 0.52, 8, [226, 210, 178]); roof(g, x, y, 0.6, 8, 7, r < 0.5 ? [176, 112, 66] : [150, 96, 62]); break;
      case 'house': { const roofC = r < 0.4 ? [196, 86, 62] : r < 0.7 ? [168, 92, 70] : [86, 112, 146]; box(g, x, y, 0.58, 10, [238, 228, 206]); roof(g, x, y, 0.64, 10, 8, roofC); break; }
      case 'tower': { const h = 18 + Math.round(r * 16); box(g, x, y, 0.56, h, [150, 178, 196]); windows(g, x, y, 0.56, h); box(g, x, y - h, 0.3, 3, [210, 220, 228]); break; }
      case 'coalplant': {
        box(g, x, y, 0.82, 12, [150, 92, 72]);
        for (const [dx, dy] of [[-5, -1], [5, 1]]) { box(g, x + dx, y + dy - 12, 0.16, 22, [120, 112, 108]); this.emit.push({ x: x + dx, y: y + dy - 36, kind: 'coal' }); }
        break;
      }
      case 'port': box(g, x + 6, y + 3, 0.3, 2, [130, 100, 70]); box(g, x - 2, y - 1, 0.4, 7, [196, 176, 140]); roof(g, x - 2, y - 1, 0.44, 7, 4, [120, 70, 50]); break;
      case 'dam': box(g, x, y, 0.9, 10, [176, 176, 170]); diamond(g, x - 5, y - 13, TW * 0.4, TH * 0.4, 'rgb(90,160,200)'); break;
      case 'tanks': cyl(g, x - 5, y + 1, 5, 7, [196, 214, 222]); cyl(g, x + 5, y - 1, 5, 7, [196, 214, 222]); break;
      case 'nuclear': {
        tower(g, x + 3, y, 9, 30, [214, 212, 204]);
        g.fillStyle = rgb([200, 200, 196]); g.beginPath(); g.ellipse(x - 7, y - 3, 6, 4, 0, Math.PI, 0); g.fill();
        this.emit.push({ x: x + 3, y: y - 32, kind: 'steam' });
        break;
      }
      case 'school': box(g, x, y, 0.62, 9, [214, 176, 120]); roof(g, x, y, 0.66, 9, 5, [74, 110, 150]); g.strokeStyle = '#ddd'; line(g, x + 7, y - 4, x + 7, y - 22); g.fillStyle = '#e8c77a'; g.fillRect(x + 7, y - 22, 6, 4); break;
      case 'colleges': box(g, x - 4, y - 1, 0.4, 12, [196, 150, 112]); box(g, x + 4, y + 1, 0.4, 10, [206, 160, 120]); roof(g, x - 4, y - 1, 0.44, 12, 5, [96, 70, 60]); break;
      case 'university': box(g, x, y, 0.72, 12, [232, 226, 212]); g.fillStyle = rgb([226, 190, 104]); g.beginPath(); g.ellipse(x, y - 12 + 1, 7, 7, 0, Math.PI, 0); g.fill(); g.fillStyle = 'rgba(0,0,0,.12)'; g.beginPath(); g.ellipse(x + 2, y - 12 + 1, 4.5, 6.5, 0, Math.PI * 1.5, 0); g.fill(); break;
      case 'clinics': box(g, x, y, 0.5, 8, [240, 240, 236]); redCross(g, x, y - 8 - 0, 3); break;
      case 'hospitals': box(g, x, y, 0.72, 16, [244, 244, 240]); windows(g, x, y, 0.72, 16); redCross(g, x, y - 16, 4); break;
      case 'cleanwater': { g.strokeStyle = '#8a8a86'; g.lineWidth = 1.5; line(g, x - 4, y + 1, x - 2, y - 12); line(g, x + 4, y + 1, x + 2, y - 12); cyl(g, x, y - 12, 6, 7, [120, 170, 206]); break; }
      case 'solar': for (const [dx, dy] of [[-6, -1], [0, 2], [6, -1], [0, -4]]) panel(g, x + dx, y + dy); break;
      case 'turbine': g.strokeStyle = '#eceae4'; g.lineWidth = 2; line(g, x, y, x, y - 34); this.turbines.push({ x, y: y - 34, ph: r * 6 }); break;
      case 'mine-coal': diamond(g, x, y + 1, TW * 0.62, TH * 0.62, 'rgb(58,52,48)'); tri(g, x + 6, y - 6, x + 2, y, x + 10, y, 'rgb(40,38,38)'); box(g, x - 6, y - 1, 0.18, 3, [120, 80, 50]); break;
      case 'mine-copper': diamond(g, x, y + 1, TW * 0.62, TH * 0.62, 'rgb(176,120,80)'); diamond(g, x, y + 2, TW * 0.36, TH * 0.36, 'rgb(140,90,60)'); box(g, x + 7, y - 1, 0.14, 4, [200, 120, 70]); break;
      case 'mine-oil': { g.fillStyle = '#3d3a36'; g.fillRect(x - 6, y - 2, 12, 3); g.strokeStyle = '#4a4540'; g.lineWidth = 1.5; line(g, x - 2, y, x, y - 10); line(g, x + 2, y, x, y - 10); cyl(g, x + 8, y + 2, 3.5, 5, [150, 60, 50]); this.pumps.push({ x, y: y - 10, ph: r * 6 }); break; }
    }
  }

  // ---------- animation ----------
  start() { if (this.running) return; this.running = true; const loop = (ts) => { if (!this.running) return; this.frame(ts); this.raf = requestAnimationFrame(loop); }; this.raf = requestAnimationFrame(loop); }
  stop() { this.running = false; cancelAnimationFrame(this.raf); }

  frame(ts) {
    if (!this.shape || !this.state) return;
    if (this.dirty) this.renderBase();
    const dt = Math.min(0.05, (ts - (this.last || ts)) / 1000); this.last = ts; this.t += dt;
    const dpr = this.dpr, cr = this.crop;
    const cv = this.canvas, cw = this.base.width, ch = this.base.height;
    if (cv.width !== cw || cv.height !== ch) { cv.width = cw; cv.height = ch; }
    const g = this.ctx; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cw, ch);
    const st = this.state;
    g.filter = st.alive ? 'none' : 'grayscale(1) brightness(0.7)';
    g.drawImage(this.base, 0, 0);
    g.filter = 'none';
    g.setTransform(dpr, 0, 0, dpr, -cr.x * dpr, -cr.y * dpr);
    const t = this.t;
    // water sparkles
    for (const s of this.sparkles) { const a = Math.max(0, Math.sin(t * 1.6 + s.ph)); if (a > 0.2) { g.fillStyle = `rgba(255,255,255,${(a - 0.2) * 0.55})`; g.fillRect(s.x - 2, s.y, 4, 1); } }
    if (st.alive) {
      // wind turbines
      for (const tb of this.turbines) {
        g.strokeStyle = '#f4f2ec'; g.lineWidth = 1.6;
        for (let n = 0; n < 3; n++) { const a = t * 2.4 + tb.ph + n * 2.094, L = tb.len || 11; line(g, tb.x, tb.y, tb.x + Math.cos(a) * L, tb.y + Math.sin(a) * L); }
        circle(g, tb.x, tb.y, 1.6, '#fff');
      }
      // oil pump jacks
      for (const pj of this.pumps) { const a = Math.sin(t * 2 + pj.ph) * 0.35, L = pj.len || 9; g.strokeStyle = '#2e2b28'; g.lineWidth = pj.len ? 1.8 : 2.5; line(g, pj.x - Math.cos(a) * L, pj.y - Math.sin(a) * L, pj.x + Math.cos(a) * L, pj.y + Math.sin(a) * L); }
      // train
      if (this.train) { const f = (Math.sin(t * 0.5) + 1) / 2; const x = this.train.a.x + (this.train.b.x - this.train.a.x) * f, y = this.train.a.y + (this.train.b.y - this.train.a.y) * f; box(g, x, y, 0.3, 4, [200, 70, 60]); }
    }
    // smoke and steam
    const smoky = clamp(st.emissions / 60, 0.15, 1.6);
    for (const e of this.emit) {
      const rate = e.kind === 'steam' ? 3 : st.alive ? 5 * smoky : 0.6;
      if (Math.random() < rate * dt) this.particles.push({ x: e.x, y: e.y, vx: 3 + Math.random() * 4, vy: -8 - Math.random() * 5, r: 2.5, life: 0, max: 4 + Math.random() * 2, kind: e.kind });
    }
    for (const f of this.fires) if (Math.random() < 6 * dt) this.particles.push({ x: f.x + (Math.random() - 0.5) * 10, y: f.y - 4, vx: 2, vy: -10, r: 2, life: 0, max: 2.5, kind: 'coal' });
    this.particles = this.particles.filter(p => (p.life += dt) < p.max);
    for (const p of this.particles) {
      p.x += p.vx * dt; p.y += p.vy * dt; p.r += 3.2 * dt;
      const a = (1 - p.life / p.max) * (p.kind === 'steam' ? 0.55 : 0.5);
      g.fillStyle = p.kind === 'steam' ? `rgba(250,250,250,${a})` : `rgba(70,66,62,${a})`;
      g.beginPath(); g.arc(p.x, p.y, p.r, 0, Math.PI * 2); g.fill();
    }
    // fires
    for (const f of this.fires) { const fl = 4 + Math.sin(t * 12 + f.x) * 1.5; tri(g, f.x, f.y - 6 - fl, f.x - 4, f.y, f.x + 4, f.y, 'rgba(255,140,40,.9)'); tri(g, f.x, f.y - 3 - fl / 2, f.x - 2, f.y, f.x + 2, f.y, 'rgba(255,220,120,.95)'); }
    // smog: tints only what is drawn
    const smog = clamp((65 - st.env.air) / 60, 0, 1) * (st.disaster?.type === 'airpol' ? 1.3 : 1);
    if (smog > 0.02) {
      g.save(); g.globalCompositeOperation = 'source-atop';
      g.fillStyle = `rgba(122,112,92,${smog * 0.2})`; g.fillRect(cr.x, cr.y, cr.w, cr.h);
      for (let n = 0; n < 5; n++) {
        const cx = cr.x + ((n * 211 + t * 9) % (cr.w + 300)) - 150, cy = cr.y + cr.h * (0.15 + n * 0.17);
        const grd = g.createRadialGradient(cx, cy, 10, cx, cy, 180);
        grd.addColorStop(0, `rgba(118,108,90,${smog * 0.3})`); grd.addColorStop(1, 'rgba(118,108,90,0)');
        g.fillStyle = grd; g.fillRect(cx - 180, cy - 180, 360, 360);
      }
      g.restore();
    }
  }
}

// ---------- drawing helpers ----------
// bits of rubbish on a tile: paper, bottles, cans (or brown scum and bottles afloat)
const TRASH = [[236, 230, 214], [104, 156, 196], [196, 84, 62], [216, 196, 104]];
function specks(g, x, y, k, n, wet, front) {
  for (let m = 0; m < n; m++) {
    // with a building on the tile, keep to its front edge, where the street is
    const u = hash2(k, m, 41) - 0.5, v = front ? 0.32 + hash2(k, m, 43) * 0.16 : hash2(k, m, 43) - 0.5;
    const px = x + (u - v) * TW * 0.5, py = y + (u + v) * TH * 0.5;
    const c = wet && m % 2 ? [120, 108, 70] : TRASH[Math.floor(hash2(k, m, 47) * TRASH.length)];
    g.fillStyle = rgb(c, wet ? 0.85 : 1);
    if (wet && m % 2) { g.beginPath(); g.ellipse(px, py, 3.4, 1.4, 0, 0, Math.PI * 2); g.fill(); }
    else { g.fillRect(px - 1.4, py - 1, 2.8, 2); g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(px - 1.4, py + 1, 2.8, 0.7); }
  }
}
function shuffle(rng, a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function diamond(g, x, y, w, h, fill) { g.fillStyle = fill; g.beginPath(); g.moveTo(x, y - h / 2); g.lineTo(x + w / 2, y); g.lineTo(x, y + h / 2); g.lineTo(x - w / 2, y); g.closePath(); g.fill(); }
function quad(g, a, b, c, d, e, f, h, i, fill) { g.fillStyle = fill; g.beginPath(); g.moveTo(a, b); g.lineTo(c, d); g.lineTo(e, f); g.lineTo(h, i); g.closePath(); g.fill(); }
function tri(g, a, b, c, d, e, f, fill) { g.fillStyle = fill; g.beginPath(); g.moveTo(a, b); g.lineTo(c, d); g.lineTo(e, f); g.closePath(); g.fill(); }
function line(g, a, b, c, d) { g.beginPath(); g.moveTo(a, b); g.lineTo(c, d); g.stroke(); }
function circle(g, x, y, r, fill) { g.fillStyle = fill; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); }
// iso box standing on (x, y), footprint s × tile, height h
function box(g, x, y, s, h, c) {
  const hw = s * TW / 2, hh = s * TH / 2;
  quad(g, x - hw, y, x, y + hh, x, y + hh - h, x - hw, y - h, rgb(c, 0.86));
  quad(g, x, y + hh, x + hw, y, x + hw, y - h, x, y + hh - h, rgb(c, 0.7));
  diamond(g, x, y - h, hw * 2, hh * 2, rgb(c, 1.04));
}
function roof(g, x, y, s, h, rh, c) {
  const hw = s * TW / 2, hh = s * TH / 2, ay = y - h - rh;
  tri(g, x - hw, y - h, x, y - h - hh, x, ay, rgb(c, 1.05));
  tri(g, x, y - h - hh, x + hw, y - h, x, ay, rgb(c, 0.95));
  tri(g, x - hw, y - h, x, y - h + hh, x, ay, rgb(c, 0.9));
  tri(g, x, y - h + hh, x + hw, y - h, x, ay, rgb(c, 0.72));
}
function windows(g, x, y, s, h) {
  const hw = s * TW / 2, hh = s * TH / 2;
  g.fillStyle = 'rgba(255,240,190,.55)';
  for (let fy = 4; fy < h - 2; fy += 4) for (let n = 1; n <= 2; n++) {
    const f = n / 3; g.fillRect(x - hw + hw * f - 1, y + hh * f - fy - 1, 2, 2); g.fillRect(x + hw * f - 1, y + hh - hh * f - fy - 1, 2, 2);
  }
}
function cyl(g, x, y, r, h, c) {
  g.fillStyle = rgb(c, 0.8); g.fillRect(x - r, y - h, r * 2, h);
  g.fillStyle = rgb(c, 0.66); g.fillRect(x, y - h, r, h);
  g.fillStyle = rgb(c, 0.8); g.beginPath(); g.ellipse(x, y, r, r / 2, 0, 0, Math.PI); g.fill();
  g.fillStyle = rgb(c, 1.05); g.beginPath(); g.ellipse(x, y - h, r, r / 2, 0, 0, Math.PI * 2); g.fill();
}
function tower(g, x, y, r, h, c) {
  g.fillStyle = rgb(c, 0.85);
  g.beginPath(); g.moveTo(x - r, y); g.quadraticCurveTo(x - r * 0.45, y - h * 0.6, x - r * 0.62, y - h); g.lineTo(x + r * 0.62, y - h); g.quadraticCurveTo(x + r * 0.45, y - h * 0.6, x + r, y); g.closePath(); g.fill();
  g.fillStyle = 'rgba(0,0,0,.14)'; g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - h); g.lineTo(x + r * 0.62, y - h); g.quadraticCurveTo(x + r * 0.45, y - h * 0.6, x + r, y); g.closePath(); g.fill();
  g.fillStyle = rgb(c, 0.6); g.beginPath(); g.ellipse(x, y - h, r * 0.62, r * 0.25, 0, 0, Math.PI * 2); g.fill();
}
function panel(g, x, y) { quad(g, x - 5, y, x, y - 3, x + 5, y - 1, x, y + 2, 'rgb(44,74,124)'); g.strokeStyle = 'rgba(160,200,240,.5)'; g.lineWidth = 0.6; line(g, x - 2.5, y - 1.5, x + 2.5, y + 0.5); }
function redCross(g, x, y, s) { g.fillStyle = '#d84a3f'; g.fillRect(x - s, y - s / 3, s * 2, s * 0.66); g.fillRect(x - s / 3, y - s, s * 0.66, s * 2); }
