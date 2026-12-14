// Mini Gods: isometric close-up ("diorama") of one island.
// The island's real shape from the world map is turned into a tile grid, then filled with
// houses (population), farms and mines (land use), upgrade buildings, smog (air quality),
// water colour (water quality), smoke from chimneys and spinning wind turbines.
import { mulberry32, hashSeed } from '/shared/mapgen.js';

const NI = 30;                // tiles across your own island
const NWIN = 90;              // tiles per side of the close-up's window: the sea and the islands around yours
const WORLD_STEP = 2;         // the world view: map cells per tile
const WORLD_PAD = 12;         // and open sea round the map, in tiles
const TW = 30, TH = 15;       // tile size in px
const HZ = 5;                 // px per height level
const TOP = 110;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const OPEN_SEA = [48, 104, 128];              // the sea away from your coast
const FOREIGN_GRASS = [112, 132, 86];         // other nations' land: drawn plainer, so yours stands out
const FOREIGN_STATE = { env: { land: 55 }, civ: 30 };
const TOWN_MAX = 6;                           // an ally's town reaches at most this many tiles from its capital
const landColour = l => (l < 50 ? mixc([146, 120, 80], [128, 146, 84], (l - 5) / 45) : mixc([128, 146, 84], [86, 166, 80], (l - 50) / 40));
const mixc = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * clamp(t, 0, 1)));
const rgb = (c, k = 1) => `rgb(${Math.round(c[0] * k)},${Math.round(c[1] * k)},${Math.round(c[2] * k)})`;
// a well-mixed hash: neighbouring tiles get unrelated values (a weaker one left trees in stripes)
const hash2 = (i, j, s) => {
  let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(s, 2246822519)) | 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519); h = Math.imul(h ^ (h >>> 13), 3266489917); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
};

// ---------- sprites ----------
// Kenney's CC0 city and nature kits, rendered in Blender at this view's angle (tools/sprites), in
// three looks by living conditions. Until they load, the hand-drawn shapes below stand in.
// Two sets: the close-up's 2:1 view, and straight down for the world map.
const VIEWS = new Set();
function loadSet(atlas, prefix) {
  const set = { atlas: null, img: {}, ready: false };
  fetch('/img/island/' + atlas).then(r => r.json()).then(a => {
    set.atlas = a;
    return Promise.all(Object.keys(a.looks).map(l => new Promise(done => {
      const im = new Image(); im.onload = () => { set.img[l] = im; done(); }; im.onerror = done; im.src = `/img/island/${prefix}${l}.webp`;
    })));
  }).then(() => {
    set.ready = Object.keys(set.atlas?.looks || {}).every(l => set.img[l]);
    for (const v of VIEWS) v.dirty = true;
  }).catch(() => {});
  return set;
}
const SPRITES = loadSet('atlas.json', ''), TOP_SPRITES = loadSet('atlas-top.json', 'top-');
const TS = 16;                 // the world map: px per tile, seen from straight above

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
    this.set = SPRITES; VIEWS.add(this);
    addEventListener('resize', () => { clearTimeout(this.rz); this.rz = setTimeout(() => { this.dirty = true; }, 150); });
  }

  // ---------- shape (once per island) ----------
  /** world: the whole map at WORLD_STEP cells a tile, instead of your island filling NI tiles. */
  setShape(map, id, world = false) {
    const key = map.seed + ':' + id + (world ? ':world' : '');
    if (this.key === key) return;
    this.key = key; this.dirty = true; this.outlines = new Map();
    const c = map.countries[id], cell = map.cell, gw = map.gw, gh = map.gh;
    let step, cx, cy, N;
    if (world) { step = WORLD_STEP; N = Math.ceil(Math.max(gw, gh) / step) + 2 * WORLD_PAD; cx = gw / 2; cy = gh / 2; }
    else {
      const x0 = c.bbox.x0 / cell, y0 = c.bbox.y0 / cell, x1 = c.bbox.x1 / cell, y1 = c.bbox.y1 / cell;
      // one tile is `step` map cells; your island spans NI tiles in the middle of an N-tile window
      step = (Math.max(x1 - x0, y1 - y0) * 1.05 + 1) / NI; N = NWIN; cx = (x0 + x1) / 2; cy = (y0 + y1) / 2;
    }
    this.N = N; this.W = N * TW;
    const sx = cx - N / 2 * step, sy = cy - N / 2 * step;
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
      const d = Math.hypot(k % N - li, ((k / N) | 0) - lj), r = hash2(k % N, (k / N) | 0, 13 + o), coast = toWater[k] === 1;
      const wild = (coast ? r < 0.14 : r < 0.42) ? 'tree' : null;
      foreign.set(k, { o, d, r, coast, wild, polar: Math.abs(map.countries[o].latitude - 0.5) > 0.3 });
    }
    // each neighbour's land near its capital, nearest first: where an ally's town grows
    const townOrder = new Map();
    for (const [k, f] of foreign) if (f.d <= TOWN_MAX) (townOrder.get(f.o) || townOrder.set(f.o, []).get(f.o)).push(k);
    for (const list of townOrder.values()) list.sort((a, b) => foreign.get(a).d - foreign.get(b).d);
    const base = { land, anyLand, owner, foreign, townOrder, toAny, height, toWater, toLand, world, step, sx, sy, cell, map };
    const tiles = [];
    for (let k = 0; k < N * N; k++) if (land[k]) tiles.push(k);
    if (!tiles.length) {
      this.shape = { ...base, city: [], cityFree: [], roads: [], slots: {}, solar: [], mines: [], rural: [], lowCoast: [], ci: 0, cj: 0, polar: false, seed: hashSeed(key) };
      return;
    }
    const rng = mulberry32(hashSeed(key + '|isle'));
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
    this.shape = { ...base, city, cityFree, roads, slots, solar, mines, rural, lowCoast, ci, cj, polar: Math.abs(c.latitude - 0.5) > 0.3, seed: hashSeed(key) };
  }

  setState(s) {
    const sig = JSON.stringify(s);
    if (sig !== this.sig) { this.sig = sig; this.state = s; this.dirty = true; }
  }

  // ---------- projection ----------
  pos(k, lift = 0) {
    const N = this.N, i = k % N, j = (k / N) | 0;
    return { x: this.W / 2 + (i - j) * TW / 2, y: TOP + (i + j) * TH / 2 + TH / 2 - (this.shape.height[k] * HZ) - lift };
  }

  // ---------- static layer ----------
  /** Base pixels per island pixel: drawn at the size it is shown at, so pieces stay sharp. */
  baseScale(cr) {
    const shown = (this.canvas.parentElement?.clientWidth || cr.w) / cr.w;
    return clamp(Math.min(2, window.devicePixelRatio || 1) * Math.max(1, shown), 1, 4);
  }

  /** What stands on every tile, the colours of land and water, and what is shown of each neighbour. */
  plan() {
    const sh = this.shape, st = this.state;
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

    const roadSet = new Set(has('roads') || has('transit') ? sh.roads : []);
    // litter: people who were never taught not to drop it in the streets, and it washes out to sea
    const streets = [...sh.city].sort((a, b) => hash2(a, 3, sh.seed) - hash2(b, 3, sh.seed));
    const litterSet = new Set(streets.slice(0, Math.round(streets.length * clamp((st.litter || 0) / 0.8 * 0.6, 0, 0.9))));
    const seaLitter = clamp((st.litterWater || 0) * 0.09 + (env.water < 35 ? (35 - env.water) / 120 : 0), 0, 0.5);
    const flood = st.disaster?.type === 'flood';
    const allies = new Set(st.allies || []);
    const look = townLook(st.living ?? 50).id;
    const dead = new Set(st.dead || []);
    // an ally's town is as big as its real population, with towers once it has built a lot
    const allyObj = new Map();
    for (const o of allies) {
      const info = st.allyInfo?.[o], order = sh.townOrder.get(o);
      if (!info || !order) continue;
      const n = Math.min(order.length, Math.round(6 + info.pop / 1000 * 22));
      const towers = clamp((info.built - 4) / 10, 0, 0.6);
      order.forEach((k, idx) => { if (idx < n) allyObj.set(k, idx < n * towers ? 'tower' : info.built >= 2 ? 'house' : 'hut'); });
    }
    /** A neighbour's tile: its ground colour, and the piece on it with the state and look to draw it in. */
    const foreignTile = k => {
      const f = sh.foreign.get(k), ally = allies.has(f.o), info = ally && st.allyInfo?.[f.o];
      let ground = info ? landColour(info.land) : FOREIGN_GRASS;
      if (dead.has(f.o)) ground = mixc(ground, [96, 92, 86], 0.6);
      const what = dead.has(f.o) ? null : !ally ? f.wild : allyObj.get(k) || (!f.coast && f.r < 0.3 ? 'field' : f.wild);
      return { f, ground, what, st: info ? { env: { land: info.land }, civ: 30 } : FOREIGN_STATE, look: info ? townLook(info.living ?? 50).id : 'good' };
    };
    return { obj, roadSet, litterSet, seaLitter, flood, look, grassC, waterC, sand, foreignTile, has };
  }

  renderBase() {
    const sh = this.shape, st = this.state, N = this.N, env = st.env;
    const cr = this.crop = this.frameIsland();
    const dpr = this.dpr = this.baseScale(cr);
    this.baseAt = performance.now();
    const b = this.base; b.width = Math.round(cr.w * dpr); b.height = Math.round(cr.h * dpr);
    const g = b.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, -cr.x * dpr, -cr.y * dpr);
    const { obj, roadSet, litterSet, seaLitter, flood, look, grassC, waterC, sand, foreignTile, has } = this.plan();
    this.emit = []; this.turbines = []; this.pumps = []; this.fires = []; this.sparkles = []; this.train = null;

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
        const ft = theirs ? foreignTile(k) : null;
        const ground = ft ? ft.ground : grassC;
        let top = coastal ? mixc(ground, sand, 0.55) : ground;
        if (roadSet.has(k)) top = [150, 146, 136];
        if (flood && coastal && !theirs) top = mixc(top, waterC, 0.6);
        const nb = (a, b) => (a < 0 || b < 0 || a >= N || b >= N) ? 0 : sh.height[b * N + a];
        const hr = nb(i + 1, j), hl = nb(i, j + 1);
        const soil = [132, 104, 74];
        if (h > hl) quad(g, p.x - TW / 2, p.y, p.x, p.y + TH / 2, p.x, p.y + TH / 2 + (h - hl) * HZ + (hl ? 0 : 3), p.x - TW / 2, p.y + (h - hl) * HZ + (hl ? 0 : 3), rgb(soil, 0.82));
        if (h > hr) quad(g, p.x, p.y + TH / 2, p.x + TW / 2, p.y, p.x + TW / 2, p.y + (h - hr) * HZ + (hr ? 0 : 3), p.x, p.y + TH / 2 + (h - hr) * HZ + (hr ? 0 : 3), rgb(soil, 0.62));
        diamond(g, p.x, p.y, TW, TH, rgb(top, 0.94 + hash2(i, j, 5) * 0.08));
        if (ft) {
          this.polarNow = ft.f.polar;
          this.drawObject(g, ft.what, p, k, ft.st, ft.look);
          this.polarNow = null;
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
    for (let k = 0; k < this.N * this.N; k++) if (sh.land[k]) { const q = this.pos(k); x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); }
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
    const r = hash2(k, 1, 77), A = this.set.atlas;
    const key = what === 'tree' ? ((this.polarNow ?? this.shape.polar) ? 'pine-' + (r < 0.5 ? 0 : 1) : 'tree-' + Math.floor(r * 4))
      : what === 'house' ? 'house-' + Math.floor(r * 6) : what === 'hut' ? 'hut-' + Math.floor(r * 3)
      : what === 'tower' ? 'tower-' + Math.floor(r * 6) : what === 'field' ? 'field-' + (r < 0.55 ? 0 : 1) : what;
    const e = A.looks[look]?.[key];
    if (!e) return false;
    const s = A.ss / this.pieceScale(what), x0 = p.x - e.ax / s, y0 = p.y - e.ay / s;
    g.drawImage(this.set.img[look], e.x, e.y, e.w, e.h, x0, y0, e.w / s, e.h / s);
    const at = q => ({ x: x0 + q[0] / s, y: y0 + q[1] / s });
    for (const q of e.emit || []) this.emit.push({ ...at(q), kind: what === 'nuclear' ? 'steam' : 'coal' });
    if (e.hub) this.turbines.push({ ...at(e.hub), ph: r * 6, len: 9 });
    if (e.pivot) this.pumps.push({ ...at(e.pivot), ph: r * 6, len: 6 });
    return true;
  }

  pieceScale() { return 1; }

  drawObject(g, what, p, k, st, look = 'good') {
    if (!what) return;
    if (this.set.ready && this.sprite(g, what, p, k, look)) return;
    const { x, y } = p;
    const r = hash2(k, 1, 77);
    switch (what) {
      case 'tree': {
        const leaf = mixc([150, 130, 70], this.shape.polar ? [58, 112, 82] : [70, 132, 66], st.env.land / 80);
        g.fillStyle = '#5b4632'; g.fillRect(x - 1, y - 6, 2, 6);
        if ((this.polarNow ?? this.shape.polar) || r > 0.6) { tri(g, x, y - 18, x - 5, y - 4, x + 5, y - 4, rgb(leaf, 0.9)); tri(g, x, y - 18, x, y - 4, x + 5, y - 4, rgb(leaf, 0.72)); }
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

  // the close-up shows exactly what its base holds; the world view overrides these to pan and zoom
  viewRect() { return this.crop; }
  viewScale() { return this.dpr; }
  canvasSize() { return [this.base.width, this.base.height]; }
  wantBase() { return false; }

  frame(ts) {
    if (!this.shape || !this.state) return;
    if (this.dirty || this.wantBase()) this.renderBase();
    const dt = Math.min(0.05, (ts - (this.last || ts)) / 1000); this.last = ts; this.t += dt;
    const cr = this.crop, V = this.viewRect(), k = this.viewScale();
    const cv = this.canvas, [cw, ch] = this.canvasSize();
    if (cv.width !== cw || cv.height !== ch) { cv.width = cw; cv.height = ch; }
    const g = this.ctx; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cw, ch);
    const st = this.state;
    g.filter = st.alive || this.shape.world ? 'none' : 'grayscale(1) brightness(0.7)';
    const r = k / this.dpr;
    g.setTransform(r, 0, 0, r, (cr.x - V.x) * k, (cr.y - V.y) * k);
    g.drawImage(this.base, 0, 0);
    g.filter = 'none';
    g.setTransform(k, 0, 0, k, -V.x * k, -V.y * k);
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
    const smog = this.shape.world ? 0 : clamp((65 - st.env.air) / 60, 0, 1) * (st.disaster?.type === 'airpol' ? 1.3 : 1);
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
    this.afterFrame?.(g, k, V);
  }
}

/**
 * The world view: every island as a map of square tiles seen from straight above, with the same
 * Kenney pieces rendered from above, framed so every country is on screen, with wheel zoom and drag
 * to pan. Strangers show bare land and woods; you see your own buildings and your allies' towns.
 * Names, outlines and smog are drawn over it each frame.
 */
export class WorldView extends IslandView {
  constructor(canvas) {
    super(canvas);
    this.set = TOP_SPRITES;
    this.cam = null; this.marks = { hover: -1, mine: -1, allies: [], dead: [], haze: {} };
    this.moved = 0; this.baseAt = 0; this.drag = null; this.dragged = false; this.camSeen = '';
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      if (this.fly) return;
      this.zoomAt(e.offsetX, e.offsetY, Math.exp(-clamp(e.deltaY, -120, 120) * 0.0022));
    }, { passive: false });
    canvas.addEventListener('pointerdown', e => {
      if (e.button !== 0 || !this.cam || this.fly) return;
      this.drag = { x: e.clientX, y: e.clientY, cx: this.cam.cx, cy: this.cam.cy }; this.dragged = false;
    });
    addEventListener('pointermove', e => {
      const d = this.drag; if (!d) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (!this.dragged && Math.hypot(dx, dy) < 6) return;
      this.dragged = true; canvas.classList.add('grabbing');
      const s = this.cam.w / this.cssW();
      this.cam.cx = d.cx - dx * s; this.cam.cy = d.cy - dy * s; this.clampCam();
    });
    // the click that ends a drag is not a click on an island
    addEventListener('pointerup', () => { if (!this.drag) return; this.drag = null; canvas.classList.remove('grabbing'); setTimeout(() => { this.dragged = false; }); });
    addEventListener('resize', () => { if (this.shape) this.fit(); });
  }

  // ---------- straight down: tile i, j is a TS square ----------
  pos(k) { const N = this.N; return { x: (k % N + 0.5) * TS, y: (((k / N) | 0) + 0.5) * TS }; }

  renderBase() {
    const sh = this.shape, st = this.state, N = this.N, env = st.env;
    const cr = this.crop = this.frameIsland();
    const dpr = this.dpr = this.baseScale(cr);
    this.baseAt = performance.now();
    const b = this.base; b.width = Math.round(cr.w * dpr); b.height = Math.round(cr.h * dpr);
    const g = b.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, -cr.x * dpr, -cr.y * dpr);
    const { obj, roadSet, litterSet, seaLitter, flood, look, grassC, waterC, sand, foreignTile } = this.plan();
    this.emit = []; this.turbines = []; this.pumps = []; this.fires = []; this.sparkles = []; this.train = null;
    // the open sea is one patterned fill; water near land is drawn tile by tile
    g.fillStyle = seaPattern(g); g.fillRect(cr.x, cr.y, cr.w, cr.h);
    const i0 = clamp(Math.floor(cr.x / TS) - 1, 0, N - 1), i1 = clamp(Math.ceil((cr.x + cr.w) / TS) + 1, 0, N - 1);
    const j0 = clamp(Math.floor(cr.y / TS) - 1, 0, N - 1), j1 = clamp(Math.ceil((cr.y + cr.h) / TS) + 1, 0, N - 1);
    const H = (a, c) => (a < 0 || c < 0 || a >= N || c >= N) ? 0 : sh.height[c * N + a];
    const pieces = [];
    // ground first, then every piece over it row by row, so shadows fall across the next tiles
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = j * N + i, x = i * TS, y = j * TS;
      if (!sh.anyLand[k]) {
        if (sh.toAny[k] > 3) continue;
        const shallow = sh.toAny[k] === 1 ? 0.35 : sh.toAny[k] === 2 ? 0.18 : 0.06;
        const c = mixc(mixc(waterC, OPEN_SEA, (sh.toLand[k] - 3) / 9), [150, 200, 200], shallow);
        g.fillStyle = rgb(c, 0.95); g.fillRect(x, y, TS, TS);
        g.fillStyle = rgb(c, 1.0 + hash2(i, j, 3) * 0.04); g.fillRect(x + 0.5, y + 0.5, TS - 1, TS - 1);
        if (sh.toLand[k] <= 3 && hash2(i, j, 21) < seaLitter) specks(g, x + TS / 2, y + TS / 2, k, 2, true);
        else if (hash2(i, j, 9) < 0.04 * clamp(env.water / 50, 0.2, 1.6)) this.sparkles.push({ x: x + TS / 2, y: y + TS / 2, ph: hash2(i, j, 11) * 6 });
        continue;
      }
      const theirs = !sh.land[k], ft = theirs ? foreignTile(k) : null, coastal = sh.toWater[k] === 1;
      let top = ft ? ft.ground : grassC;
      if (coastal) top = mixc(top, sand, 0.55);
      if (roadSet.has(k)) top = [150, 146, 136];
      if (flood && coastal && !theirs) top = mixc(top, waterC, 0.6);
      g.fillStyle = rgb(top, 0.95 + hash2(i, j, 5) * 0.07); g.fillRect(x, y, TS + 0.4, TS + 0.4);
      // higher ground: a lit edge to the north-west and a shaded step down to the south and east
      const h = sh.height[k];
      if (h > H(i, j - 1)) { g.fillStyle = rgb(top, 1.1); g.fillRect(x, y, TS, 1.5); }
      if (h > H(i - 1, j)) { g.fillStyle = rgb(top, 1.06); g.fillRect(x, y, 1.5, TS); }
      if (h > H(i, j + 1)) { g.fillStyle = rgb(top, 0.8); g.fillRect(x, y + TS - 2, TS, 2); }
      if (h > H(i + 1, j)) { g.fillStyle = rgb(top, 0.86); g.fillRect(x + TS - 1.5, y, 1.5, TS); }
      if (roadSet.has(k)) {
        g.strokeStyle = 'rgba(240,230,200,.55)'; g.lineWidth = 1; g.setLineDash([2, 2]);
        if (j === sh.cj) line(g, x, y + TS / 2, x + TS, y + TS / 2); else line(g, x + TS / 2, y, x + TS / 2, y + TS);
        g.setLineDash([]);
      }
      if (ft) { if (ft.what) pieces.push([k, ft.what, ft.st, ft.look, ft.f.polar]); }
      else {
        if (obj.has(k)) pieces.push([k, obj.get(k), st, look, null]);
        if (litterSet.has(k)) pieces.push([k, 'litter', st, look, null]);
      }
    }
    for (const [k, what, s2, lk, polar] of pieces) {
      let p = this.pos(k);
      if (what === 'tree') {
        // woods grow where they like, not on a grid: nudge each tree, and put a second on some tiles
        const a = hash2(k, 5, 31), b = hash2(k, 6, 37);
        if (a < 0.35) { this.polarNow = polar; this.drawObject(g, what, { x: p.x - TS * 0.28, y: p.y - TS * 0.24 }, k + 7, s2, lk); }
        p = { x: p.x + (a - 0.5) * TS * 0.5, y: p.y + (b - 0.5) * TS * 0.5 };
      }
      if (what === 'litter') { specks(g, p.x, p.y, k, obj.has(k) ? 3 : 5, false, obj.has(k)); continue; }
      this.polarNow = polar;
      this.drawObject(g, what, p, k, s2, lk);
      this.polarNow = null;
    }
    if (st.disaster?.type === 'wildfire') for (const k of sh.rural.slice(0, 6)) this.fires.push(this.pos(k));
    this.dirty = false;
  }

  /** From above a house is only its roof: drawn a little larger, so a town fills its blocks. */
  pieceScale(what) { return what === 'hut' || what === 'house' || what === 'tower' ? 1.35 : 1; }

  /** Until the top-down sheets load: a dot for a tree, a block for anything else. */
  drawObject(g, what, p, k, st, look = 'good') {
    if (!what) return;
    if (this.set.ready && this.sprite(g, what, p, k, look)) return;
    if (what === 'tree') circle(g, p.x, p.y, TS * 0.32, 'rgb(64,112,60)');
    else if (what === 'field') { g.fillStyle = 'rgb(196,172,92)'; g.fillRect(p.x - TS * 0.42, p.y - TS * 0.42, TS * 0.84, TS * 0.84); }
    else { g.fillStyle = 'rgb(206,196,180)'; g.fillRect(p.x - TS * 0.3, p.y - TS * 0.3, TS * 0.6, TS * 0.6); }
  }

  setWorld(map, myId) { this.setShape(map, myId ?? -1, true); if (!this.cam || this.camKey !== this.key) { this.camKey = this.key; this.fit(); } }
  setMarks(m) { this.marks = { ...this.marks, ...m }; }

  cssW() { return this.canvas.clientWidth || innerWidth; }
  cssH() { return this.canvas.clientHeight || innerHeight; }
  sdpr() { return Math.min(2, window.devicePixelRatio || 1); }

  /** Every country on screen, the sea running past every edge. */
  fit() {
    const sh = this.shape, N = this.N;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let k = 0; k < N * N; k++) if (sh.anyLand[k]) { const q = this.pos(k); x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); }
    const A = this.cssW() / this.cssH();
    // room above for the year bar and below for the dock
    const w = Math.max((x1 - x0 + TS * 6), (y1 - y0 + TS * 6) * 1.2 * A);
    this.bounds = { x0, x1, y0, y1 };
    this.fitW = w;
    this.cam = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 + TS * 0.5, w };
    this.changed();
  }
  changed() { this.moved = performance.now(); }
  clampCam() {
    const b = this.bounds, c = this.cam;
    c.w = clamp(c.w, this.fitW / 9, this.fitW * 1.2);
    c.cx = clamp(c.cx, b.x0, b.x1); c.cy = clamp(c.cy, b.y0, b.y1);
    this.changed();
  }
  zoomAt(sx, sy, f) {
    if (!this.cam) return;
    const V = this.viewRect(), fx = sx / this.cssW(), fy = sy / this.cssH();
    const wx = V.x + fx * V.w, wy = V.y + fy * V.h;
    const w = clamp(this.cam.w / f, this.fitW / 9, this.fitW * 1.2), h = w * this.cssH() / this.cssW();
    this.cam = { cx: wx - (fx - 0.5) * w, cy: wy - (fy - 0.5) * h, w };
    this.clampCam();
  }
  /** The camera that shows country `id` filling the screen box `box` ({x, y, w, h} in css px). */
  camFor(id, box) {
    const sh = this.shape, N = this.N;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let k = 0; k < N * N; k++) if (sh.owner[k] === id) { const q = this.pos(k); x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); }
    const W = this.cssW(), Hh = this.cssH();
    // the island fills about three quarters of the box
    const w = Math.max((x1 - x0 + TS) / 0.75 * W / box.w, (y1 - y0 + TS) / 0.75 * W / box.h);
    const h = w * Hh / W;
    return { cx: (x0 + x1) / 2 - (box.x + box.w / 2) / W * w + w / 2, cy: (y0 + y1) / 2 - (box.y + box.h / 2) / Hh * h + h / 2, w };
  }
  /** Glide the camera to `to` over `ms`; resolves when it lands. Input waits meanwhile. */
  flyTo(to, ms = 650) {
    if (!this.cam) return Promise.resolve();
    // flying out shows more than the base holds: draw the base for where it lands first
    if (to.w > this.cam.w) { const keep = this.cam; this.cam = to; this.renderBase(); this.cam = keep; }
    const from = { ...this.cam }, t0 = performance.now();
    return new Promise(done => { this.fly = { from, to, t0, ms, done }; });
  }
  stepFly(now) {
    const f = this.fly; if (!f) return;
    const u = clamp((now - f.t0) / f.ms, 0, 1), e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    // zoom in log space, so the glide feels even
    const lw = Math.log(f.from.w) + (Math.log(f.to.w) - Math.log(f.from.w)) * e, w = Math.exp(lw);
    const s = (f.from.w === f.to.w) ? e : (f.from.w - w) / (f.from.w - f.to.w);
    this.cam = { cx: f.from.cx + (f.to.cx - f.from.cx) * s, cy: f.from.cy + (f.to.cy - f.from.cy) * s, w };
    this.changed();
    if (u >= 1) { this.fly = null; f.done(); }
  }
  frame(ts) { this.stepFly(performance.now()); super.frame(ts); }
  wantBase() { return !this.fly && this.moved > this.baseAt && performance.now() - this.moved > 140 && !this.drag; }

  /** How far in you are: 1 when the whole world shows. */
  zoom() { return this.fitW / (this.cam?.w || this.fitW); }

  viewRect() { const c = this.cam, h = c.w * this.cssH() / this.cssW(); return { x: c.cx - c.w / 2, y: c.cy - h / 2, w: c.w, h }; }
  viewScale() { return this.canvasSize()[0] / this.cam.w; }
  canvasSize() { return [Math.round(this.cssW() * this.sdpr()), Math.round(this.cssH() * this.sdpr())]; }
  // the base holds a margin round the view, so a short pan shows no edge; it is redrawn once you stop moving
  frameIsland() { const V = this.viewRect(), m = 0.18; return { x: V.x - V.w * m, y: V.y - V.h * m, w: V.w * (1 + 2 * m), h: V.h * (1 + 2 * m) }; }
  baseScale() { return this.viewScale(); }

  /** Map coordinates (the world map's own pixels) to world-view pixels, and to the screen. */
  mapToWorld(mx, my) {
    const sh = this.shape;
    return { x: (mx / sh.cell - sh.sx) / sh.step * TS, y: (my / sh.cell - sh.sy) / sh.step * TS };
  }
  worldToScreen(x, y) { const V = this.viewRect(); return [(x - V.x) / V.w * this.cssW(), (y - V.y) / V.h * this.cssH()]; }
  mapToScreen(mx, my) { const p = this.mapToWorld(mx, my); return this.worldToScreen(p.x, p.y); }

  /** Which country is under this screen point (px from the canvas' corner)? -1 for the sea. */
  countryAt(sx, sy) {
    if (!this.shape || !this.cam) return -1;
    const V = this.viewRect(), N = this.N, sh = this.shape;
    const i = Math.floor((V.x + sx / this.cssW() * V.w) / TS), j = Math.floor((V.y + sy / this.cssH() * V.h) / TS);
    if (i < 0 || j < 0 || i >= N || j >= N) return -1;
    return sh.anyLand[j * N + i] ? sh.owner[j * N + i] : -1;
  }

  /** The coastline (and borders) of one country, as one path in world-view pixels. */
  outline(id) {
    if (this.outlines.has(id)) return this.outlines.get(id);
    const sh = this.shape, N = this.N, p = new Path2D();
    const other = (a, b) => a < 0 || b < 0 || a >= N || b >= N || sh.owner[b * N + a] !== id;
    for (let k = 0; k < N * N; k++) {
      if (sh.owner[k] !== id) continue;
      const i = k % N, j = (k / N) | 0, x = i * TS, y = j * TS;
      const seg = (a, b, c, d) => { p.moveTo(a, b); p.lineTo(c, d); };
      if (other(i + 1, j)) seg(x + TS, y, x + TS, y + TS); if (other(i - 1, j)) seg(x, y, x, y + TS);
      if (other(i, j + 1)) seg(x, y + TS, x + TS, y + TS); if (other(i, j - 1)) seg(x, y, x + TS, y);
    }
    this.outlines.set(id, p);
    return p;
  }

  afterFrame(g, k, V) {
    const sh = this.shape, map = sh.map, mk = this.marks, d = this.sdpr();
    // smog over islands that burn a lot of fuel
    for (const [id, a] of Object.entries(mk.haze)) {
      const c = map.countries[id]; if (!c || a < 0.02) continue;
      const p = this.mapToWorld(c.label.x, c.label.y), r = Math.sqrt(c.area) / sh.step * TS * 0.6;
      const grd = g.createRadialGradient(p.x, p.y, r * 0.1, p.x, p.y, r);
      grd.addColorStop(0, `rgba(104, 96, 80, ${0.5 * a})`); grd.addColorStop(1, 'rgba(104, 96, 80, 0)');
      g.fillStyle = grd; g.fillRect(p.x - r, p.y - r, r * 2, r * 2);
    }
    // outlines: yours gold, allies teal, the one under the pointer (or open) white
    g.lineJoin = 'round'; g.lineCap = 'round';
    const line = (id, colour, w) => { if (id == null || id < 0) return; g.strokeStyle = colour; g.lineWidth = w * d / k; g.stroke(this.outline(id)); };
    for (const id of mk.allies) line(id, 'rgba(120, 230, 210, .85)', 2);
    line(mk.mine, 'rgba(255, 214, 120, .95)', 2.4);
    if (mk.hover !== mk.mine) line(mk.hover, 'rgba(255, 255, 255, .95)', 2.4);
    // names, at a size you can read however far in you are
    g.setTransform(d, 0, 0, d, 0, 0);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const z = Math.pow(this.zoom(), 0.35);
    for (const c of map.countries) {
      const [x, y] = this.worldToScreen(...Object.values(this.mapToWorld(c.label.x, c.label.y)));
      if (x < -200 || y < -50 || x > this.cssW() + 200 || y > this.cssH() + 50) continue;
      const size = clamp(Math.sqrt(c.area) * 0.22 * z, 12, 30);
      g.font = `600 ${size}px "Cinzel", "Trajan Pro", Georgia, serif`;
      if ('letterSpacing' in g) g.letterSpacing = '2px';
      g.shadowColor = 'rgba(10, 18, 16, 0.9)'; g.shadowBlur = 6;
      g.fillStyle = c.id === mk.hover ? '#ffffff' : mk.dead.includes(c.id) ? 'rgba(180, 180, 180, 0.8)' : c.id === mk.mine ? '#ffe2a0' : 'rgba(244, 238, 220, 0.96)';
      g.fillText(c.name.toUpperCase(), x, y - 14 * z);
      if ('letterSpacing' in g) g.letterSpacing = '0px';
      g.shadowBlur = 0;
    }
    // tell the page when the view moved, so markers and cards can follow
    const sig = this.cam.cx.toFixed(1) + ',' + this.cam.cy.toFixed(1) + ',' + this.cam.w.toFixed(1) + ',' + this.cssW() + 'x' + this.cssH();
    if (sig !== this.camSeen) { this.camSeen = sig; this.onCamera?.(); }
  }
}

// the open sea of the world view: the square tile grid as one repeating pattern, lined up with the tiles
let seaPat = null;
function seaPattern(g) {
  if (!seaPat) {
    const c = document.createElement('canvas'); c.width = TS * 4; c.height = TS * 4;
    const q = c.getContext('2d');
    q.fillStyle = rgb(OPEN_SEA, 0.95); q.fillRect(0, 0, c.width, c.height);
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { q.fillStyle = rgb(OPEN_SEA, 1.0 + hash2(i, j, 3) * 0.04); q.fillRect(i * TS + 0.5, j * TS + 0.5, TS - 1, TS - 1); }
    seaPat = c;
  }
  return g.createPattern(seaPat, 'repeat');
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
