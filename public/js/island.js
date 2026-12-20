// Mini Gods: isometric close-up ("diorama") of one island.
// The island's real shape from the world map is turned into a tile grid, then filled with
// houses (population), farms and mines (land use), upgrade buildings, smog (air quality),
// water colour (water quality), smoke from chimneys and spinning wind turbines.
import { mulberry32, hashSeed } from '/shared/mapgen.js';
import { zoneIsland, roadLinks, D } from '/js/zoning.js';
import { CityLife } from '/js/citylife.js';

const NI = 46;                // tiles across your own island in the close-up
const ISLE_SEA = 11;          // and open water round it, in tiles (the close-up shows your island alone)
const WORLD_STEP = 2;         // the world view: map cells per tile
const WORLD_PAD = 12;         // and open sea round the map, in tiles
const TW = 30, TH = 15;       // tile size in px
const HZ = 5;                 // px per height level
const TOP = 110;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const CLEAN_SEA = [38, 104, 138];             // the open sea when the water is clean
let OPEN_SEA = CLEAN_SEA;                      // the sea away from your coast: murky green-brown when the water is dirty
let SHALLOW = [156, 214, 204];                 // the light shallows by the shore: pale khaki when the water is dirty
let seaMurk = -1;                              // 0 clean … 1 sludge
/** Tint the whole sea by your water quality. The game starts at 30: a murky, olive sea. */
function setSeaQuality(w) {
  const m = clamp((62 - w) / 50, 0, 1);
  if (Math.abs(m - seaMurk) < 0.01) return;
  seaMurk = m;
  OPEN_SEA = mixc(CLEAN_SEA, [64, 80, 58], m);
  SHALLOW = mixc([156, 214, 204], [146, 146, 104], m);
  seaPat = null;
}
const FOREIGN_GRASS = [128, 140, 86];         // other nations' land: drawn plainer, so yours stands out; everyone starts worn and dusty
const FOREIGN_STATE = { env: { land: 55 }, civ: 30 };
const TOWN_MAX = 6;                           // an ally's town reaches at most this many tiles from its capital
const ramp = (stops, x) => { let i = 0; while (i < stops.length - 2 && x > stops[i + 1][0]) i++; const [a, ca] = stops[i], [b, cb] = stops[i + 1]; return mixc(ca, cb, (x - a) / (b - a)); };
// land: dusty brown when ruined, a fresh dry green at the start (about 30), lush when clean
// dirty land is dusty brown and bare, the starting 30 a tired olive, clean land a lush green
const landColour = l => ramp([[0, [152, 122, 84]], [18, [150, 134, 86]], [32, [138, 148, 84]], [55, [106, 172, 80]], [90, [86, 184, 86]]], l);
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
    // how many of each kind the sheets hold (house-0 … house-11), so new renders need no code change
    set.count = {};
    for (const key of Object.keys(set.atlas?.looks?.good || {})) { const m = key.match(/^([a-z]+)-(\d+)$/); if (m) set.count[m[1]] = Math.max(set.count[m[1]] || 0, +m[2] + 1); }
    for (const v of VIEWS) v.dirty = true;
  }).catch(() => {});
  return set;
}
const SPRITES = loadSet('atlas.json', ''), TOP_SPRITES = loadSet('atlas-top.json', 'top-');
const TS = 16;
/** How much of the close-up's width the side panel covers (it sits over the scene on a wide screen). */
export const ISLE_PANEL = w => (w > 1000 ? (w > 1600 ? 420 : 380) + 32 : 0);                 // the world map: px per tile, seen from straight above

/** How a town looks at these living conditions: run-down, tidy or thriving. */
// every nation starts Tidy (living about 23); Run-down is what neglect looks like, Thriving what good living (60+) earns
export const LOOKS = [[0, 'dirty', 'Run-down'], [18, 'good', 'Tidy'], [60, 'verygood', 'Thriving']];
export function townLook(living) { let i = 0; while (i + 1 < LOOKS.length && living >= LOOKS[i + 1][0]) i++; return { id: LOOKS[i][1], name: LOOKS[i][2], next: LOOKS[i + 1] || null }; }

/** Civilization progress 0–100 and its age name, from what a player can see about their own island. */
export function civProgress(m) {
  const clean = m.forecast?.energyNeed ? Math.min(1, m.cleanEnergy / m.forecast.energyNeed) : 0;
  const v = Math.round(Math.min(1, m.upgrades.length / 15) * 45 + m.living / 100 * 35 + clean * 20);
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
    // a camera over the view: wheel to zoom, drag to pan, the base redrawn once you stop moving
    this.cam = null; this.marks = { hover: -1, mine: -1, allies: [], dead: [], haze: {}, unnamed: -1 };
    this.moved = 0; this.baseAt = 0; this.drag = null; this.dragged = false; this.camSeen = '';
    addEventListener('resize', () => { clearTimeout(this.rz); this.rz = setTimeout(() => { this.dirty = true; if (this.shape && !this.shape.world) this.cam = null; }, 150); });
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
  }

  // ---------- shape (once per island) ----------
  /** world: the whole map at WORLD_STEP cells a tile, instead of your island filling NI tiles. */
  setShape(map, id, world = false) {
    const key = map.seed + ':' + id + (world ? ':world' : '');
    if (this.key === key) return;
    this.key = key; this.dirty = true; this.outlines = new Map(); this.amb = null; this.bounds = null;
    if (!world) this.cam = null;
    const c = map.countries[id], cell = map.cell, gw = map.gw, gh = map.gh;
    let step, cx, cy, N;
    if (world) { step = WORLD_STEP; N = Math.ceil(Math.max(gw, gh) / step) + 2 * WORLD_PAD; cx = gw / 2; cy = gh / 2; }
    else {
      // the close-up: your island alone, NI tiles across, in ISLE_SEA tiles of open water. Every other
      // island is left out (they are a sail away, on the world map), so the grid is small and the scale large.
      const x0 = c.bbox.x0 / cell, y0 = c.bbox.y0 / cell, x1 = c.bbox.x1 / cell, y1 = c.bbox.y1 / cell;
      step = (Math.max(x1 - x0, y1 - y0) * 1.04 + 1) / NI; N = Math.ceil(Math.max(x1 - x0, y1 - y0) / step) + 2 * ISLE_SEA;
      cx = (x0 + x1) / 2; cy = (y0 + y1) / 2;
    }
    this.N = N; this.W = N * TW;
    const sx = cx - N / 2 * step, sy = cy - N / 2 * step;
    const land = new Uint8Array(N * N), anyLand = new Uint8Array(N * N), owner = new Int16Array(N * N).fill(-1);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const gx = Math.floor(sx + (i + 0.5) * step), gy = Math.floor(sy + (j + 0.5) * step);
      const o0 = gx >= 0 && gy >= 0 && gx < gw && gy < gh ? map.owner[gy * gw + gx] : -1;
      const o = world || o0 === id ? o0 : -1;                 // the close-up culls every other island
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
      this.shape = { ...base, city: [], cityFree: [], roads: [], slots: {}, solar: [], outer: [], rural: [], lowCoast: [], hubs: [], parks: [], towns: [], district: new Int8Array(N * N).fill(-1), ci: 0, cj: 0, polar: false, seed: hashSeed(key) };
      return;
    }
    const rng = mulberry32(hashSeed(key + '|isle'));
    // city centre = the label point, snapped to land
    let ci = (c.label.x / cell - sx) / step, cj = (c.label.y / cell - sy) / step;
    const dc = k => Math.hypot(k % N - ci, ((k / N) | 0) - cj);
    const byCenter = [...tiles].sort((a, b) => dc(a) - dc(b));
    const center = byCenter[0];
    ci = center % N; cj = (center / N) | 0;
    // districts, roads and where every building goes: all from the seed, the same for every player
    const z = zoneIsland({ N, tiles, land, toWater, center, rng });
    const lowCoast = tiles.filter(k => toWater[k] === 1);
    this.shape = { ...base, ...z, roadSet: new Set(z.roads), rural: [...z.outer].reverse(), lowCoast, ci, cj, polar: Math.abs(c.latitude - 0.5) > 0.3, seed: hashSeed(key) };
    this.life = world ? null : new CityLife(this);
    if (this.life && this.state) this.life.setState(this.state);
  }

  setState(s) {
    const sig = JSON.stringify(s);
    if (sig !== this.sig) { this.sig = sig; this.state = s; this.dirty = true; this.life?.setState(s); }
  }

  // ---------- projection ----------
  pos(k, lift = 0) {
    const N = this.N, i = k % N, j = (k / N) | 0;
    return { x: this.W / 2 + (i - j) * TW / 2, y: TOP + (i + j) * TH / 2 + TH / 2 - (this.shape.height[k] * HZ) - lift };
  }

  // ---------- static layer ----------

  /** What stands on every tile, the colours of land and water, and what is shown of each neighbour. */
  plan() {
    const sh = this.shape, st = this.state;
    const env = st.env;
    // dirty land is brown and bare; clean land is green. Water goes from murky olive to clear turquoise.
    const grass = landColour(env.land);
    const drought = st.disaster?.type === 'drought';
    const grassC = drought ? mixc(grass, [196, 170, 100], 0.55) : grass;
    // water: brown sludge when badly polluted, the starting 30 a murky olive, clean water a clear turquoise
    let waterC = ramp([[0, [62, 62, 38]], [15, [80, 84, 50]], [30, [94, 104, 70]], [45, [76, 124, 116]], [62, [40, 148, 178]], [90, [30, 170, 206]]], env.water);
    setSeaQuality(env.water);
    if (st.disaster?.type === 'waterpol' || st.disaster?.type === 'spill') waterC = mixc(waterC, [70, 74, 52], 0.5);
    const sand = [214, 196, 146];

    // decide what stands on every tile
    const obj = new Map();
    const popShare = clamp(st.pop / st.popCap, 0, 1);
    const nHouses = Math.round(sh.cityFree.length * clamp(0.25 + popShare * 1.25, 0.2, 1));
    // towers rise from the middle of town; the very middle gets the skyscrapers
    const tall = this.tall = new Set(), nTowers = st.civ > 45 ? Math.floor(nHouses * (st.civ - 40) / 90) : 0;
    sh.cityFree.slice(0, nHouses).forEach((k, n) => {
      const tower = n < nTowers;
      obj.set(k, tower ? 'tower' : st.civ > 22 ? 'house' : 'hut');
      if (tower && n < nTowers * 0.4) tall.add(k);
    });
    const lu = st.landUse;
    const mineTypes = [];
    for (const r of ['coal', 'oil', 'copper']) for (let n = 0; n < Math.round(lu[r] / 10); n++) mineTypes.push(r);
    // mines open out from the works; farms spread from the far side of the island toward them
    const nMines = Math.round(sh.outer.length * (100 - lu.agri) / 100 * 0.36);
    sh.outer.slice(0, nMines).forEach((k, n) => obj.set(k, 'mine-' + (mineTypes[n % Math.max(1, mineTypes.length)] || 'coal')));
    const freeRural = sh.outer.slice(nMines).reverse();
    const nFields = Math.round(freeRural.length * lu.agri / 100 * 0.8);
    freeRural.slice(0, nFields).forEach(k => obj.set(k, 'field'));
    // new forests, replanted pits and hedgerows round regenerative farms all add trees
    const up = u => st.upgrades.includes(u);
    const treeChance = 0.12 + env.land / 100 * 0.7 + (up('forests') ? 0.22 : 0) + (up('reclaim') ? 0.08 : 0) + (up('regen') ? 0.06 : 0);
    const has = u => st.upgrades.includes(u);
    for (const k of [...freeRural.slice(nFields), ...sh.cityFree.slice(nHouses), ...(has('solar') ? [] : sh.solar)]) if (hash2(k, 7, sh.seed) < treeChance) obj.set(k, 'tree');
    if (sh.plaza !== undefined) obj.set(sh.plaza, 'plaza');
    for (const k of sh.parks || []) obj.set(k, 'park');
    const sl = sh.slots;
    const put = (slot, what) => { if (slot !== undefined) obj.set(slot, what); };
    if (st.cleanShare < 0.999 || !st.alive) put(sl.coalplant, 'coalplant');
    if (has('roads')) put(sl.port, 'port');
    if (has('hydro')) put(sl.dam, 'dam');
    if (has('watertreat')) put(sl.watertreat, 'tanks');
    if (has('recycling')) put(sl.recycling, 'recycling');
    if (has('wastewater')) put(sl.filters, 'filters');
    if (has('nuclear')) put(sl.nuclear, 'nuclear');
    for (const u of ['school', 'colleges', 'university', 'clinics', 'hospitals', 'cleanwater']) {
      const id = u === 'school' ? 'schools' : u;
      if (has(id)) put(sl[u], u);
    }
    if (has('solar')) sh.solar.forEach((k, n) => obj.set(k, n % 2 ? 'turbine' : 'solar'));

    // the roads are always there: dirt tracks, paved once you build Roads & Ports
    const roadSet = sh.roadSet || new Set(), paved = has('roads') || has('transit');
    // litter: people who were never taught not to drop it in the streets, and it washes out to sea
    const streets = [...sh.city].sort((a, b) => hash2(a, 3, sh.seed) - hash2(b, 3, sh.seed));
    const litterSet = new Set(streets.slice(0, Math.round(streets.length * clamp((st.litter || 0) / 0.8 * 0.6, 0, 0.9))));
    // the cleanup fleet sweeps your sea clean
    const seaLitter = has('oceanclean') ? 0 : clamp((st.litterWater || 0) * 0.09 + (env.water < 35 ? (35 - env.water) / 120 : 0), 0, 0.5);
    const reeds = has('wetlands');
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
      order.forEach((k, idx) => { if (idx < n) allyObj.set(k, idx < n * towers ? 'tower' : info.built >= 2 ? 'house' : 'hut'); if (idx < n * towers * 0.35) tall.add(k); });
    }
    /** A neighbour's tile: its ground colour, and the piece on it with the state and look to draw it in. */
    const foreignTile = k => {
      const f = sh.foreign.get(k), ally = allies.has(f.o), info = ally && st.allyInfo?.[f.o];
      let ground = info ? landColour(info.land) : FOREIGN_GRASS;
      if (dead.has(f.o)) ground = mixc(ground, [96, 92, 86], 0.6);
      const what = dead.has(f.o) ? null : !ally ? f.wild : allyObj.get(k) || (!f.coast && f.r < 0.3 ? 'field' : f.wild);
      return { f, ground, what, st: info ? { env: { land: info.land }, civ: 30 } : FOREIGN_STATE, look: info ? townLook(info.living ?? 50).id : 'good' };
    };
    // litter that was there and is gone: the city layer marks where it was cleared
    const before = this.litterTiles;
    this.litterTiles = [...litterSet];
    if (before && this.life) { const gone = before.filter(k => !litterSet.has(k)); if (gone.length) this.life.cleared(gone); }
    this.objAt = obj; this.objLook = look;
    return { obj, roadSet, paved, litterSet, seaLitter, reeds, flood, look, grassC, waterC, sand, foreignTile, has };
  }

  /** Draw the still layer (ground, water, roads, buildings) for the view, or for `over.crop` at `over.scale`. */
  renderBase(over) {
    const sh = this.shape, st = this.state, N = this.N, env = st.env;
    const cr = this.crop = over?.crop || this.frameIsland();
    const dpr = this.dpr = over?.scale || this.baseScale(cr);
    this.baseAt = performance.now();
    const b = this.base; b.width = Math.round(cr.w * dpr); b.height = Math.round(cr.h * dpr);
    const g = b.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, -cr.x * dpr, -cr.y * dpr);
    g.imageSmoothingQuality = 'high';
    const { obj, roadSet, paved, litterSet, seaLitter, reeds, flood, look, grassC, waterC, sand, foreignTile, has } = this.plan();
    this.emit = []; this.turbines = []; this.pumps = []; this.fires = []; this.sparkles = []; this.train = null; this.slicks = [];
    const oil = slickRate(env.water, st);
    const isLand = (a, c) => a >= 0 && c >= 0 && a < N && c < N && sh.anyLand[c * N + a];
    // Three passes, back to front within each: the water; the ground (cliffs, grass, roads) on a layer of
    // its own, so a fine grain can be laid over the land alone; then everything that stands on it.
    const lay = this.groundLayer ||= document.createElement('canvas');
    if (lay.width !== b.width || lay.height !== b.height) { lay.width = b.width; lay.height = b.height; }
    const lg = lay.getContext('2d'); lg.setTransform(1, 0, 0, 1, 0, 0); lg.clearRect(0, 0, lay.width, lay.height);
    lg.setTransform(dpr, 0, 0, dpr, -cr.x * dpr, -cr.y * dpr);
    const order = [];
    for (let d = 0; d < 2 * N - 1; d++) {
      for (let i = Math.max(0, d - N + 1); i <= Math.min(N - 1, d); i++) {
        const j = d - i, k = j * N + i, p = this.pos(k);
        if (p.x < cr.x - TW || p.x > cr.x + cr.w + TW || p.y < cr.y - TH * 2 || p.y > cr.y + cr.h + TH * 3) continue;
        order.push(k);
      }
    }
    const fts = new Map();
    // your coast's water shows your water quality: pale and shallow at the shore, deepening as it goes
    // out, and fading into the open sea drawn under the whole scene. One smooth painting in tile space,
    // laid down at the view's angle, so the shallows shade off evenly instead of tile by tile.
    g.save(); g.transform(TW / 2, TH / 2, -TW / 2, TH / 2, this.W / 2, TOP + TH / 2 + 2); g.imageSmoothingQuality = 'high';
    g.drawImage(this.isoWater(waterC), -0.5, -0.5, N, N); g.restore();
    for (const k of order) {
      const i = k % N, j = (k / N) | 0, p = this.pos(k);
      if (!sh.anyLand[k]) {
        const dl = sh.toLand[k], fade = clamp(1 - (dl - 3) / 5, 0, 1);
        if (dl >= 3 && dl <= 7 && hash2(i, j, 77) < oil * 0.03 && this.slicks.length < 28) this.slicks.push(slick(p.x, p.y + 2, k, TW * 0.9));
        if (fade <= 0) continue;
        const c = mixc(mixc(waterC, OPEN_SEA, (dl - 2) / 7), SHALLOW, dl === 1 ? 0.42 : dl === 2 ? 0.2 : 0.07);
        if (dl <= 3) ripplesIso(g, p.x, p.y + 2, k, c, fade);
        if (dl === 1) shoreFoam(g, p.x, p.y + 2, [isLand(i + 1, j), isLand(i - 1, j), isLand(i, j + 1), isLand(i, j - 1)], false);
        if (reeds && sh.toLand[k] === 1 && hash2(i, j, 51) < 0.6) reedBed(g, p.x, p.y + 2, k, false);
        if (sh.toLand[k] <= 3 && hash2(i, j, 21) < seaLitter) specks(g, p.x, p.y + 2, k, 2, true);
        else if (hash2(i, j, 9) < 0.04 * clamp(env.water / 50, 0.2, 1.6)) this.sparkles.push({ x: p.x, y: p.y + 2, ph: hash2(i, j, 11) * 6 });
        continue;
      }
      // ground column
      const h = sh.height[k];
      const coastal = sh.toWater[k] === 1;
      const theirs = !sh.land[k];
      const ft = theirs ? foreignTile(k) : null;
      if (ft) fts.set(k, ft);
      const ground = ft ? ft.ground : grassC;
      // patches: the land is never one flat colour, but drier and lusher in broad, soft swathes
      let top = mixc(ground, [176, 164, 96], vnoise(i / 6, j / 6, 23) * 0.22);
      top = top.map(v => v * (0.95 + vnoise(i / 3.5, j / 3.5, 17) * 0.1));
      if (coastal) top = mixc(top, sand, 0.55);
      if (flood && coastal && !theirs) top = mixc(top, waterC, 0.6);
      const nb = (a, b) => (a < 0 || b < 0 || a >= N || b >= N) ? 0 : sh.height[b * N + a];
      const hr = nb(i + 1, j), hl = nb(i, j + 1);
      const soil = [132, 104, 74];
      if (h > hl) { quad(lg, p.x - TW / 2, p.y, p.x, p.y + TH / 2, p.x, p.y + TH / 2 + (h - hl) * HZ + (hl ? 0 : 3), p.x - TW / 2, p.y + (h - hl) * HZ + (hl ? 0 : 3), rgb(soil, 0.82)); strata(lg, p.x - TW / 2, p.y, p.x, p.y + TH / 2, (h - hl) * HZ + (hl ? 0 : 3), soil, 0.82); }
      if (h > hr) { quad(lg, p.x, p.y + TH / 2, p.x + TW / 2, p.y, p.x + TW / 2, p.y + (h - hr) * HZ + (hr ? 0 : 3), p.x, p.y + TH / 2 + (h - hr) * HZ + (hr ? 0 : 3), rgb(soil, 0.62)); strata(lg, p.x, p.y + TH / 2, p.x + TW / 2, p.y, (h - hr) * HZ + (hr ? 0 : 3), soil, 0.62); }
      diamond(lg, p.x, p.y, TW + 0.5, TH + 0.25, rgb(top, 0.95 + hash2(i, j, 5) * 0.06));
      // a lit rim along the top edges of a rise, so the terraces read
      if (h > nb(i - 1, j) || h > nb(i, j - 1)) { lg.strokeStyle = rgb(top, 1.12); lg.lineWidth = 0.6; lg.beginPath(); if (h > nb(i - 1, j)) { lg.moveTo(p.x - TW / 2, p.y); lg.lineTo(p.x, p.y - TH / 2); } if (h > nb(i, j - 1)) { lg.moveTo(p.x, p.y - TH / 2); lg.lineTo(p.x + TW / 2, p.y); } lg.stroke(); }
      const road = !theirs && roadSet.has(k);
      if (!road && !(obj.get(k) || '').startsWith('field')) grassTufts(lg, p.x, p.y, k, top, coastal);
      if (road) roadIso(lg, p, roadLinks(roadSet, N, k), paved, sh.district[k] === D.capital || sh.district[k] === D.town);
    }
    // the grain: a fine mottle over the land only, so the ground reads as grass and earth, not flat paint
    lg.save(); lg.setTransform(1, 0, 0, 1, 0, 0); lg.globalCompositeOperation = 'source-atop';
    const pat = lg.createPattern(GRAIN(), 'repeat'); pat.setTransform?.(new DOMMatrix([dpr * 0.3, 0, 0, dpr * 0.3, -cr.x * dpr, -cr.y * dpr]));
    lg.globalAlpha = 0.55; lg.fillStyle = pat; lg.fillRect(0, 0, lay.width, lay.height);
    lg.restore();
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(lay, 0, 0); g.restore();
    // what stands on the land
    const decor = look === 'dirty' ? ['rocks', 'stump', 'grass', 'rocks'] : look === 'verygood' ? ['flowers', 'bush', 'grass', 'flowers'] : ['grass', 'bush', 'flowers', 'rocks'];
    for (const k of order) {
      if (!sh.anyLand[k]) continue;
      const i = k % N, j = (k / N) | 0, p = this.pos(k), ft = fts.get(k);
      if (ft) {
        this.polarNow = ft.f.polar;
        this.drawObject(g, ft.what, p, k, ft.st, ft.look);
        this.polarNow = null;
        continue;
      }
      const what = obj.get(k);
      if (!what && !roadSet.has(k) && hash2(i, j, 61) < (sh.toWater[k] === 1 ? 0.22 : 0.3)) {
        // the odd bush, tuft, rock or bed of flowers on open ground, set off the tile's middle
        const key = sh.toWater[k] === 1 ? (hash2(i, j, 63) < 0.6 ? 'rocks' : 'grass') : decor[(hash2(i, j, 62) * decor.length) | 0];
        const u = hash2(i, j, 64) - 0.5, v = hash2(i, j, 65) - 0.5;
        this.spriteAt(g, key, p.x + (u - v) * TW * 0.3, p.y + (u + v) * TH * 0.3, look);
      }
      this.drawObject(g, what, p, k, st, look);
      if (litterSet.has(k)) specks(g, p.x, p.y, k, obj.has(k) ? 3 : 5, false, obj.has(k));
    }
    if (st.disaster?.type === 'wildfire') {
      for (const k of sh.rural.slice(0, 6)) this.fires.push(this.pos(k));
    }
    this.dirty = false;
  }

  /** The water round the island in these colours, as a canvas in tile space (R px a tile), made once per colour. */
  isoWater(waterC) {
    const sh = this.shape, N = this.N, sig = this.key + '|' + waterC + '|' + OPEN_SEA;
    if (this.waterCache?.sig === sig) return this.waterCache.c;
    const R = 6, S = N * R, c = document.createElement('canvas'); c.width = c.height = S;
    const q = c.getContext('2d'), im = q.createImageData(S, S), at = (i, j) => Math.min(9, sh.toAny[clamp(j, 0, N - 1) * N + clamp(i, 0, N - 1)]);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const fx = (x + 0.5) / R - 0.5, fy = (y + 0.5) / R - 0.5, i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j;
      const a = at(i, j), b = at(i + 1, j), cc = at(i, j + 1), d = at(i + 1, j + 1);
      const dl = Math.max(0.6, a + (b - a) * u + (cc - a) * v + (a - b - cc + d) * u * v) + (vnoise(fx / 2.5, fy / 2.5, 7) - 0.5) * 0.5;
      const fade = clamp(1 - (dl - 3) / 5, 0, 1); if (fade <= 0) continue;
      const col = mixc(mixc(waterC, OPEN_SEA, (dl - 2) / 7), SHALLOW, clamp((2.6 - dl) / 1.8, 0, 1) * 0.45);
      const o = (y * S + x) * 4; im.data[o] = col[0]; im.data[o + 1] = col[1]; im.data[o + 2] = col[2]; im.data[o + 3] = Math.round(fade * 255);
    }
    q.putImageData(im, 0, 0);
    this.waterCache = { sig, c };
    return c;
  }

  /** Where the close-up opens: your island in the clear band between the title and the dock, left of
   *  the side panel, which floats over the sea. Wheel and drag move on from here. */
  homeCam() {
    const sh = this.shape;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let k = 0; k < this.N * this.N; k++) if (sh.land[k]) { const q = this.pos(k); x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); }
    x0 -= TW * 0.7; x1 += TW * 0.7; y0 -= 36; y1 += TH * 1.5;
    const sw = this.cssW(), shh = this.cssH(), A = sw / Math.max(1, shh);
    const BAND_TOP = this.inset ? this.inset.t / shh + 0.01 : 0.24, BAND = this.inset ? 1 - BAND_TOP - this.inset.b / shh - 0.02 : 0.6, SIDE = 0.95;
    const f = ISLE_PANEL(sw) / sw;
    const w = Math.max((x1 - x0) / SIDE / (1 - f), (y1 - y0) / BAND * A), h = w / A;
    const x = (x0 + x1) / 2 - w * (1 - f) / 2, y = y0 - h * BAND_TOP - (h * BAND - (y1 - y0)) / 2;
    // the island and its coastal waters: you can pan anywhere over them, never off into empty sea
    this.isle = { x: x0 - TW * 5, y: y0 - TH * 7, w: x1 - x0 + TW * 10, h: y1 - y0 + TH * 14 };
    const cx = x + w / 2, cy = y + h / 2;
    this.bounds = { x0: Math.min(x0, cx), x1: Math.max(x1, cx), y0: Math.min(y0, cy), y1: Math.max(y1, cy) };
    // in close enough to see people in the streets, but never past what the sprites hold sharply
    this.fitW = w; this.maxW = w * 1.3; this.minW = Math.max(w / 9, this.canvasSize()[0] / 9.5);
    return { cx, cy, w };
  }
  /** Back over your own island, as it opens. */
  goHome() { this.cam = null; this.fly = null; }

  /** One piece from the sprite sheets; false if there is none to draw (the shapes below step in). */
  sprite(g, what, p, k, look) {
    const r = hash2(k, 1, 77), A = this.set.atlas, C = this.set.count || {}, n = kind => C[kind] || 1;
    const key = this.pieceKey(what, k, r, n);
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

  /** Which sheet piece stands for `what` on tile k: a variety of each, skyscrapers in the middle of town, palms on warm shores. */
  pieceKey(what, k, r, n) {
    const sh = this.shape;
    if (what === 'tree') {
      if (this.polarNow ?? sh.polar) return 'pine-' + Math.floor(r * n('pine'));
      const shore = sh.toWater?.[k] === 1 || (sh.toWater?.[k] === 2 && hash2(k, 3, 19) < 0.4);
      if (shore && this.set.count?.palm && hash2(k, 9, 5) < 0.75) return 'palm-' + Math.floor(r * n('palm'));
      return 'tree-' + Math.floor(r * n('tree'));
    }
    if (what === 'tower') {
      const all = Array.from({ length: n('tower') }, (_, m) => m), SKY = [2, 3, 4, 5, 13].filter(m => m < all.length);
      const pool = this.tall?.has(k) && SKY.length ? SKY : all.filter(m => !SKY.includes(m));
      return 'tower-' + (pool.length ? pool[Math.floor(r * pool.length)] : Math.floor(r * all.length));
    }
    if (what === 'house' || what === 'hut' || what === 'field') return what + '-' + Math.floor(r * n(what));
    return what;
  }

  /** A loose piece from the sheets (a lamp, a bench, a bush) standing at view point (x, y). False if the sheets aren't in. */
  spriteAt(g, key, x, y, look = 'good', scale = 1) {
    const A = this.set.atlas, e = this.set.ready && A?.looks[look]?.[key];
    if (!e) return false;
    const s = A.ss / scale;
    g.drawImage(this.set.img[look], e.x, e.y, e.w, e.h, x - e.ax / s, y - e.ay / s, e.w / s, e.h / s);
    return true;
  }

  /** Paint the piece on tile k again, over whatever moves behind it (the city layer's painter's order). No smoke or blades are added. */
  redrawPiece(g, k) {
    const what = this.objAt?.get(k); if (!what) return;
    const keep = [this.emit, this.turbines, this.pumps];
    this.emit = []; this.turbines = []; this.pumps = [];
    this.drawObject(g, what, this.pos(k), k, this.state, this.objLook);
    [this.emit, this.turbines, this.pumps] = keep;
  }

  // ---------- the city layer, for the page: hover and click ----------
  /** What lives under a screen point (css px from the canvas corner): { kind, label } or null. */
  lifeAt(sx, sy) {
    if (!this.life || !this.cam || this.fly) return null;
    const V = this.viewRect(), wx = V.x + sx / this.cssW() * V.w, wy = V.y + sy / this.cssH() * V.h;
    const hit = this.life.pick(wx, wy, Math.max(9 * this.cssPx(), 4));
    this.life.hover = hit;
    return hit;
  }
  pokeAt(sx, sy) { const hit = this.lifeAt(sx, sy); this.life?.poke(hit); return hit; }
  clearHover() { if (this.life) this.life.hover = null; }

  // ---------- the descent: how the cloud transition brings the camera down ----------
  /** The island and its coastal waters, in view px. */
  isleRect() { this.ensureCam(); return this.isle; }
  /** Set the camera high over the island, out of sight behind the clouds, with the still layer drawn once
   *  for the whole island at the scale it lands at, so the drops never wait on a redraw. */
  beginDescent() {
    this.cam = null; this.fly = null; this.ensureCam();
    const home = { ...this.cam };
    this.renderBase({ crop: this.isle, scale: this.baseScale() });
    this.descent = [home.w * 1.75, home.w * 1.22, home.w].map(w => ({ cx: home.cx, cy: home.cy, w }));
    this.cam = { cx: home.cx, cy: home.cy, w: home.w * 3 };
    this.moved = this.baseAt = performance.now();
  }
  /** Drop n of 3: a quick burst down that eases out and holds. */
  dropBeat(n, ms) {
    const to = this.descent?.[n]; if (!to) return Promise.resolve();
    if (!ms) { this.fly = null; this.cam = { ...to }; this.changed(); return Promise.resolve(); }
    return this.flyTo(to, ms, 'out');
  }
  /** Climb away from the island, into the clouds. */
  rise(ms) { if (!this.cam) return Promise.resolve(); return this.flyTo({ ...this.cam, w: this.cam.w * 2.4 }, ms, 'in', true); }

  drawObject(g, what, p, k, st, look = 'good') {
    if (!what) return;
    if (what === 'plaza') {
      plazaIso(g, p.x, p.y, look);
      // café tables under umbrellas, and planters, once the town is doing well
      if (look !== 'dirty' && this.set.ready) for (const [fi, fj, key] of [[-0.3, 0.05, 'parasol'], [0.05, 0.3, 'parasol'], [0.34, -0.34, 'planter'], [-0.34, 0.34, 'planter']]) this.spriteAt(g, key, p.x + (fi - fj) * TW / 2, p.y + (fi + fj) * TH / 2, look);
      return;
    }
    if (what === 'park') {
      parkIso(g, p.x, p.y, look, this.set.ready);
      if (this.set.ready) { this.spriteAt(g, 'bench', p.x + (0.1 + 0.22) * TW / 2, p.y + (0.1 - 0.22) * TH / 2, look); this.spriteAt(g, 'lamp', p.x - 0.3 * TW / 2, p.y - 0.62 * TH / 2, look); if (look !== 'dirty') this.spriteAt(g, 'flowers', p.x + 0.35 * TW / 2, p.y + 0.5 * TH / 2, look); }
      // two trees and the lawn between them
      const save = this.emit;
      for (const [fi, fj, n] of [[-0.24, -0.2, 3], [0.22, 0.16, 5]]) this.drawObject(g, 'tree', { x: p.x + (fi - fj) * TW / 2, y: p.y + (fi + fj) * TH / 2 }, k + n, st, look);
      this.emit = save;
      return;
    }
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

  // ---------- ambient life: surf, boats, clouds and birds ----------
  // All of it lives in tile coordinates (tile i, j at i, j, the sea's level); each view says how a tile
  // projects, so the close-up and the world map share it.
  tileXY(fi, fj) { return { x: this.W / 2 + (fi - fj) * TW / 2, y: TOP + (fi + fj) * TH / 2 + TH / 2 + 2 }; }
  tileAxes() { return [TW / 2, TH / 2, -TW / 2, TH / 2]; }
  tileSize() { return TW * 0.7; }
  cloudOffset() { return [0, -95]; }                                         // a cloud floats straight up from its shadow
  // close-up clouds thin away as you go in, so they never sit over the streets you are looking at
  cloudAlpha() { return clamp(0.2 - (this.zoom() - 1) * 0.12, 0, 0.2); }

  initAmbient() {
    const sh = this.shape, N = this.N, rnd = mulberry32(hashSeed(this.key + '|amb'));
    // surf: every water edge that meets land, in four phases so the foam laps unevenly along a coast
    const surf = [[], [], [], []];
    for (let k = 0; k < N * N; k++) {
      if (sh.anyLand[k] || sh.toAny[k] !== 1) continue;
      const i = k % N, j = (k / N) | 0;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const a = i + di, b = j + dj;
        if (a >= 0 && b >= 0 && a < N && b < N && sh.anyLand[b * N + a]) surf[(hash2(i, j, 41) * 4) | 0].push([i, j, di, dj]);
      }
    }
    // boats keep to open water a little off the coast
    const sea = [];
    for (let k = 0; k < N * N; k++) if (!sh.anyLand[k] && sh.toAny[k] >= 2 && sh.toAny[k] <= (sh.world ? 9 : 6)) sea.push(k);
    const boats = [];
    const more = sh.world ? 1 : clamp((N / 90) ** 2, 1, 4);
    for (let n = 0; n < Math.round((sh.world ? 18 : 6) * more) && sea.length; n++) {
      const k = sea[(rnd() * sea.length) | 0];
      boats.push({ i: k % N, j: (k / N) | 0, a: rnd() * 6.283, v: 0.3 + rnd() * 0.35, sail: rnd() < 0.6, turn: rnd() < 0.5 ? 1 : -1, trail: [], tt: 0, ph: rnd() * 6 });
    }
    const clouds = [];
    for (let n = 0; n < Math.round((sh.world ? 9 : 5) * more); n++) {
      // a long, loose bank of soft puffs, wider than it is deep
      const r = sh.world ? 6 + rnd() * 7 : 3 + rnd() * 3, puffs = [];
      for (let m = 0, np = 8 + ((rnd() * 5) | 0); m < np; m++) puffs.push([(rnd() - 0.5) * r * 2.4, (rnd() - 0.5) * r * 0.75, r * (0.32 + rnd() * 0.4)]);
      clouds.push({ i: rnd() * N, j: rnd() * N, puffs });
    }
    // where your cleanup fleet works, once you have one: the water just off your own coast
    const home = sea.filter(k => sh.toLand[k] >= 2 && sh.toLand[k] <= 4);
    this.amb = { surf, boats, clouds, birds: [], nextBirds: 1.5 + rnd() * 3, rnd, home, fleet: false };
  }

  /** Under everything that stands: the surf on every shore, and boats with their wakes. */
  ambientLow(g, dt, V) {
    if (!this.amb) this.initAmbient();
    const A = this.amb, sh = this.shape, N = this.N, t = this.t, ts = this.tileSize();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) dt = 0;
    // surf: a pale line that laps in and out along the coast
    g.lineCap = 'round';
    if (this.drawSurf?.(g, t)) { /* the world map laps its smooth shoreline instead */ }
    else A.surf.forEach((list, ph) => {
      const w = 0.5 + 0.5 * Math.sin(t * 1.25 + ph * 1.57), d = 0.05 + 0.16 * w;
      g.strokeStyle = `rgba(240, 248, 244, ${0.16 + 0.34 * (1 - w)})`; g.lineWidth = ts * 0.075;
      g.beginPath();
      for (const [i, j, di, dj] of list) {
        const ci = i + di * (0.5 - d), cj = j + dj * (0.5 - d), pi = -dj * 0.5, pj = di * 0.5;
        const a = this.tileXY(ci + pi, cj + pj), b = this.tileXY(ci - pi, cj - pj);
        g.moveTo(a.x, a.y); g.lineTo(b.x, b.y);
      }
      g.stroke();
    });
    // boats wander the open water and turn before the shore
    if (!A.fleet && A.home.length && this.state?.upgrades?.includes('oceanclean')) {
      A.fleet = true;
      for (let n = 0; n < 3; n++) { const k = A.home[(A.rnd() * A.home.length) | 0]; A.boats.push({ i: k % N, j: (k / N) | 0, a: A.rnd() * 6.283, v: 0.22, clean: true, turn: 1, trail: [], tt: 0, ph: A.rnd() * 6 }); }
    }
    const open = (fi, fj, near) => { const a = Math.round(fi), b = Math.round(fj); return a >= 0 && b >= 0 && a < N && b < N && !sh.anyLand[b * N + a] && sh.toAny[b * N + a] >= 2 && (!near || sh.toLand[b * N + a] <= 5); };
    const [ax, ay, bx, by] = this.tileAxes();
    for (const b of A.boats) {
      if (dt) {
        b.a += Math.sin(t * 0.23 + b.ph) * 0.18 * dt;
        const c = Math.cos(b.a), s = Math.sin(b.a);
        if (open(b.i + c * 1.4, b.j + s * 1.4, b.clean)) { b.i += c * b.v * dt; b.j += s * b.v * dt; }
        else b.a += b.turn * 1.4 * dt;
        if ((b.tt += dt) > 0.28) { b.tt = 0; b.trail.unshift([b.i, b.j]); if (b.trail.length > 9) b.trail.pop(); }
      }
      const p = this.tileXY(b.i, b.j);
      if (p.x < V.x - 60 || p.y < V.y - 60 || p.x > V.x + V.w + 60 || p.y > V.y + V.h + 60) continue;
      // the wake: a fading V behind the boat
      let prev = p;
      b.trail.forEach((q, n) => {
        const r = this.tileXY(q[0], q[1]);
        g.strokeStyle = `rgba(245, 250, 250, ${0.4 * (1 - n / b.trail.length)})`; g.lineWidth = ts * (0.1 + n * 0.025);
        g.beginPath(); g.moveTo(prev.x, prev.y); g.lineTo(r.x, r.y); g.stroke(); prev = r;
      });
      const bob = Math.sin(t * 2.2 + b.ph) * ts * 0.02;
      g.save();
      g.transform(ax, ay, bx, by, p.x, p.y + bob); g.rotate(b.a);
      g.fillStyle = 'rgba(0, 0, 0, .18)'; hull(g, 0.05, 0.04);
      if (b.clean) {
        // a cleanup boat: orange, towing a floating yellow boom that gathers rubbish
        g.strokeStyle = '#f2c94c'; g.lineWidth = 0.05;
        g.beginPath(); g.moveTo(-0.22, 0.08); g.quadraticCurveTo(-0.75, 0.5, -1.05, 0.12); g.moveTo(-0.22, -0.08); g.quadraticCurveTo(-0.75, -0.5, -1.05, -0.12); g.stroke();
      }
      g.fillStyle = b.clean ? '#e8742a' : b.sail ? '#8a6040' : '#b8473a'; hull(g, 0, 0);
      g.fillStyle = b.sail ? '#c9a274' : '#efe9dc'; g.fillRect(-0.16, -0.06, b.sail ? 0.3 : 0.13, 0.12);
      if (b.sail && !this.shape.world) { /* the close-up stands its sail up below */ }
      else if (b.sail) { g.fillStyle = '#fbf8f0'; g.beginPath(); g.moveTo(0.16, 0.02); g.lineTo(-0.2, 0.13); g.lineTo(-0.17, -0.02); g.closePath(); g.fill(); }
      g.restore();
      if (b.sail && !this.shape.world) {
        const m = TW * 0.42, side = Math.cos(b.a) - Math.sin(b.a) > 0 ? 1 : -1;
        g.strokeStyle = '#5a4634'; g.lineWidth = 0.8; line(g, p.x, p.y + bob - 1, p.x, p.y + bob - m);
        tri(g, p.x, p.y + bob - m, p.x, p.y + bob - 3, p.x + side * m * 0.55, p.y + bob - 4, '#fbf8f0');
      }
    }
  }

  /** Over everything: clouds drifting on the wind with their shadows, and now and then a flock of birds. */
  ambientHigh(g, dt, V) {
    const A = this.amb; if (!A) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) dt = 0;
    const N = this.N, ts = this.tileSize(), u = this.cssPx(), t = this.t, [ox, oy] = this.cloudOffset(), ca = this.cloudAlpha();
    for (const c of A.clouds) {
      c.i += 0.32 * dt; c.j += 0.1 * dt;
      if (c.i > N + 14) c.i -= N + 28; if (c.j > N + 14) c.j -= N + 28;
    }
    if (ca > 0.01) {
      for (const pass of [0, 1]) for (const c of A.clouds) {
        const p = this.tileXY(c.i, c.j);
        const sx = pass ? ox : 0, sy = pass ? oy : 0;
        if (p.x + sx < V.x - 400 || p.x + sx > V.x + V.w + 400 || p.y + sy < V.y - 400 || p.y + sy > V.y + V.h + 400) continue;
        g.globalAlpha = pass ? ca : ca * 0.42;
        for (const [dx, dy, r] of c.puffs) { const R = r * ts; g.drawImage(pass ? PUFF() : PUFF_SHADE(), p.x + sx + dx * ts - R, p.y + sy + dy * ts - R, R * 2, R * 2); }
      }
      g.globalAlpha = 1;
    }
    // birds: a small flock crosses the view every so often
    if (dt && (A.nextBirds -= dt) <= 0) {
      const r = A.rnd, left = r() < 0.5, n = 3 + ((r() * 5) | 0), sp = (40 + r() * 30) * u;
      const y = V.y + V.h * (0.15 + r() * 0.6), ang = (r() - 0.5) * 0.5;
      A.birds.push({ x: left ? V.x - 30 * u : V.x + V.w + 30 * u, y, vx: (left ? 1 : -1) * sp * Math.cos(ang), vy: sp * Math.sin(ang),
        b: Array.from({ length: n }, (_, m) => [-(m % 2 ? 1 : -1) * Math.ceil(m / 2) * 9 * (left ? 1 : -1), Math.ceil(m / 2) * 7, r() * 6]) });
      A.nextBirds = 9 + r() * 14;
    }
    g.lineCap = 'round'; g.lineJoin = 'round';
    A.birds = A.birds.filter(f => {
      f.x += f.vx * dt; f.y += f.vy * dt;
      const s = 4.2 * u;
      for (const [bx, by, ph] of f.b) {
        const x = f.x + bx * u, y = f.y + by * u, w = Math.sin(t * 9 + ph);
        g.strokeStyle = 'rgba(28, 32, 34, .75)'; g.lineWidth = 1.3 * u;
        g.beginPath(); g.moveTo(x - s, y - s * 0.55 * w); g.quadraticCurveTo(x - s * 0.4, y - s * 0.2, x, y); g.quadraticCurveTo(x + s * 0.4, y - s * 0.2, x + s, y - s * 0.55 * w); g.stroke();
      }
      return f.x > V.x - 300 * u && f.x < V.x + V.w + 300 * u;
    });
  }

  // ---------- camera: shared by the close-up and the world map ----------
  cssW() { return this.canvas.clientWidth || innerWidth; }
  cssH() { return this.canvas.clientHeight || innerHeight; }
  sdpr() { return Math.min(2, window.devicePixelRatio || 1); }

  changed() { this.moved = performance.now(); }
  clampCam() {
    const b = this.bounds, c = this.cam;
    c.w = clamp(c.w, this.minW, this.maxW);
    c.cx = clamp(c.cx, b.x0, b.x1); c.cy = clamp(c.cy, b.y0, b.y1);
    this.changed();
  }
  zoomAt(sx, sy, f) {
    if (!this.cam) return;
    const V = this.viewRect(), fx = sx / this.cssW(), fy = sy / this.cssH();
    const wx = V.x + fx * V.w, wy = V.y + fy * V.h;
    const w = clamp(this.cam.w / f, this.minW, this.maxW), h = w * this.cssH() / this.cssW();
    this.cam = { cx: wx - (fx - 0.5) * w, cy: wy - (fy - 0.5) * h, w };
    this.clampCam();
  }
  /** Glide the camera to `to` over `ms`; resolves when it lands. Input waits meanwhile. */
  /** ease: 'inout' (a glide), 'in' (gathers speed, for punching in or climbing away), 'out' (a burst that settles).
   *  keepBase: don't redraw the still layer for where it lands (the clouds hide it anyway). */
  flyTo(to, ms = 650, ease = 'inout', keepBase = false) {
    if (!this.cam) return Promise.resolve();
    // flying out shows more than the base holds: draw the base for where it lands first
    if (to.w > this.cam.w && !keepBase) { const keep = this.cam; this.cam = to; this.renderBase(); this.cam = keep; }
    this.fly?.done();
    const from = { ...this.cam }, t0 = performance.now();
    return new Promise(done => { this.fly = { from, to, t0, ms, done, ease }; });
  }
  stepFly(now) {
    const f = this.fly; if (!f) return;
    const u = clamp((now - f.t0) / f.ms, 0, 1);
    const e = f.ease === 'in' ? u * u * u : f.ease === 'out' ? 1 - Math.pow(1 - u, 4) : u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    // zoom in log space, so the glide feels even
    const lw = Math.log(f.from.w) + (Math.log(f.to.w) - Math.log(f.from.w)) * e, w = Math.exp(lw);
    const s = (f.from.w === f.to.w) ? e : (f.from.w - w) / (f.from.w - f.to.w);
    this.cam = { cx: f.from.cx + (f.to.cx - f.from.cx) * s, cy: f.from.cy + (f.to.cy - f.from.cy) * s, w };
    this.changed();
    if (u >= 1) { this.fly = null; f.done(); }
  }
  wantBase() { return !this.fly && this.moved > this.baseAt && performance.now() - this.moved > 140 && !this.drag; }

  /** How far in you are: 1 when the whole world shows. */
  zoom() { return this.fitW / (this.cam?.w || this.fitW); }

  /** The camera, set up on first need: the world framed whole, the close-up over your island. */
  ensureCam() { if (this.cam || !this.shape) return; if (this.shape.world) this.fit(); else { this.cam = this.homeCam(); this.dirty = true; this.changed(); } }
  viewRect() { this.ensureCam(); const c = this.cam, h = c.w * this.cssH() / this.cssW(); return { x: c.cx - c.w / 2, y: c.cy - h / 2, w: c.w, h }; }
  viewScale() { this.ensureCam(); return this.canvasSize()[0] / this.cam.w; }
  canvasSize() { return [Math.round(this.cssW() * this.sdpr()), Math.round(this.cssH() * this.sdpr())]; }
  // the base holds a margin round the view, so a short pan shows no edge; it is redrawn once you stop moving
  frameIsland() { const V = this.viewRect(), m = 0.18; return { x: V.x - V.w * m, y: V.y - V.h * m, w: V.w * (1 + 2 * m), h: V.h * (1 + 2 * m) }; }
  baseScale() { return Math.min(11, this.viewScale()); }

  /** Map coordinates (the world map's own pixels) to world-view pixels, and to the screen. */
  mapToWorld(mx, my) {
    const sh = this.shape;
    return this.tileXY((mx / sh.cell - sh.sx) / sh.step - 0.5, (my / sh.cell - sh.sy) / sh.step - 0.5);
  }
  worldToScreen(x, y) { const V = this.viewRect(); return [(x - V.x) / V.w * this.cssW(), (y - V.y) / V.h * this.cssH()]; }
  mapToScreen(mx, my) { const p = this.mapToWorld(mx, my); return this.worldToScreen(p.x, p.y); }

  /** Which country is under this screen point (px from the canvas' corner)? -1 for the sea. */
  countryAt(sx, sy) {
    if (!this.shape || !this.cam) return -1;
    const V = this.viewRect(), sh = this.shape;
    const k = this.tileAt(V.x + sx / this.cssW() * V.w, V.y + sy / this.cssH() * V.h);
    return k >= 0 && sh.anyLand[k] ? sh.owner[k] : -1;
  }

  cssPx() { return this.cam ? this.cam.w / this.cssW() : 1; }      // view px per css px
  /** The tile under a view point, or -1: the 2:1 diamond, tried from the highest ground down. */
  tileAt(x, y) {
    const N = this.N, sh = this.shape;
    for (let h = 3; h >= 0; h--) {
      const u = (x - this.W / 2) / (TW / 2), v = (y + h * HZ - TOP - TH / 2) / (TH / 2);
      const i = Math.round((u + v) / 2), j = Math.round((v - u) / 2);
      if (i < 0 || j < 0 || i >= N || j >= N) continue;
      if (sh.height[j * N + i] === h) return j * N + i;
    }
    return -1;
  }
  /** The coastline (and borders) of one country, along the tops of its tiles. */
  outline(id) {
    if (this.outlines.has(id)) return this.outlines.get(id);
    const sh = this.shape, N = this.N, p = new Path2D();
    const other = (a, b) => a < 0 || b < 0 || a >= N || b >= N || sh.owner[b * N + a] !== id;
    const seg = (a, b) => { p.moveTo(a[0], a[1]); p.lineTo(b[0], b[1]); };
    for (let k = 0; k < N * N; k++) {
      if (sh.owner[k] !== id) continue;
      const i = k % N, j = (k / N) | 0, q = this.pos(k);
      const T = [q.x, q.y - TH / 2], R = [q.x + TW / 2, q.y], B = [q.x, q.y + TH / 2], L = [q.x - TW / 2, q.y];
      if (other(i + 1, j)) seg(R, B); if (other(i - 1, j)) seg(T, L);
      if (other(i, j + 1)) seg(L, B); if (other(i, j - 1)) seg(T, R);
    }
    this.outlines.set(id, p);
    return p;
  }
  setMarks(m) { this.marks = { ...this.marks, ...m }; }
  afterFrame(g, k, V) { this.drawMarks(g, k, V); }
  /** Outlines (yours gold, allies teal, the one under the pointer or open white) and every
   *  country's name, at a size you can read however far in you are. */
  drawMarks(g, k, V) {
    const sh = this.shape, map = sh.map, mk = this.marks, d = this.sdpr();
    if (!sh.world) {
      // the close-up is your island alone: no borders or neighbours' names, only its districts'
      g.setTransform(d, 0, 0, d, 0, 0);
      this.life?.drawLabels(g, mk.clear);
      const sig = this.cam.cx.toFixed(1) + ',' + this.cam.cy.toFixed(1) + ',' + this.cam.w.toFixed(1) + ',' + this.cssW() + 'x' + this.cssH();
      if (sig !== this.camSeen) { this.camSeen = sig; this.onCamera?.(); }
      return;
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
      if (c.id === mk.unnamed) continue;
      const cl = mk.clear; if (cl && (x < cl.l || y < cl.t || x > this.cssW() - cl.r || y > this.cssH() - cl.b)) continue;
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

  // ---------- animation ----------
  start() { if (this.running) return; this.running = true; const loop = (ts) => { if (!this.running) return; this.frame(ts); this.raf = requestAnimationFrame(loop); }; this.raf = requestAnimationFrame(loop); }
  stop() { this.running = false; cancelAnimationFrame(this.raf); }

  frame(ts) {
    if (!this.shape || !this.state) return;
    this.stepFly(performance.now());
    this.ensureCam();
    if (this.dirty || this.wantBase()) this.renderBase();
    const dt = Math.min(0.05, (ts - (this.last || ts)) / 1000); this.last = ts; this.t += dt;
    const cr = this.crop, V = this.viewRect(), k = this.viewScale();
    const cv = this.canvas, [cw, ch] = this.canvasSize();
    if (cv.width !== cw || cv.height !== ch) { cv.width = cw; cv.height = ch; }
    const g = this.ctx; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cw, ch);
    // the close-up's island stands alone in open sea, under a hazy horizon
    if (!this.shape.world) openSea(g, cw, ch, this.t, this.zoom(), this.smog || 0);
    g.imageSmoothingQuality = 'high';
    const st = this.state;
    g.filter = st.alive || this.shape.world ? 'none' : 'grayscale(1) brightness(0.7)';
    const r = k / this.dpr;
    g.setTransform(r, 0, 0, r, (cr.x - V.x) * k, (cr.y - V.y) * k);
    g.drawImage(this.base, 0, 0);
    g.filter = 'none';
    g.setTransform(k, 0, 0, k, -V.x * k, -V.y * k);
    const t = this.t;
    if (this.slicks?.length) drawSlicks(g, this.slicks, this.t, !this.shape.world);
    this.ambientLow(g, dt, V);
    // water sparkles
    for (const s of this.sparkles) { const a = Math.max(0, Math.sin(t * 1.6 + s.ph)); if (a > 0.2) { g.fillStyle = `rgba(255,255,255,${(a - 0.2) * 0.55})`; g.fillRect(s.x - 2, s.y, 4, 1); } }
    // the living city: ships, traffic, people and events, by how far in you are
    if (this.life) { const ldt = reduced() ? 0 : dt; this.life.drawSea(g, ldt, V); this.life.draw(g, ldt, V); }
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
    const smoky = clamp(st.emissions / 60, 0.15, 1.6), scrubbed = st.upgrades?.includes('scrubbers');
    for (const e of this.emit) {
      const rate = e.kind === 'steam' ? 3 : st.alive ? 5 * smoky * (scrubbed ? 0.55 : 1) : 0.6;
      if (Math.random() < rate * dt) this.particles.push({ x: e.x, y: e.y, vx: 3 + Math.random() * 4, vy: -8 - Math.random() * 5, r: 2.5, life: 0, max: 4 + Math.random() * 2, kind: e.kind });
    }
    for (const f of this.fires) if (Math.random() < 6 * dt) this.particles.push({ x: f.x + (Math.random() - 0.5) * 10, y: f.y - 4, vx: 2, vy: -10, r: 2, life: 0, max: 2.5, kind: 'coal' });
    this.particles = this.particles.filter(p => (p.life += dt) < p.max);
    for (const p of this.particles) {
      p.x += p.vx * dt; p.y += p.vy * dt; p.r += 3.2 * dt;
      const a = (1 - p.life / p.max) * (p.kind === 'steam' ? 0.55 : 0.5);
      g.fillStyle = p.kind === 'steam' ? `rgba(250,250,250,${a})` : scrubbed ? `rgba(196,192,184,${a * 0.85})` : `rgba(70,66,62,${a})`;
      g.beginPath(); g.arc(p.x, p.y, p.r, 0, Math.PI * 2); g.fill();
    }
    // fires
    for (const f of this.fires) { const fl = 4 + Math.sin(t * 12 + f.x) * 1.5; tri(g, f.x, f.y - 6 - fl, f.x - 4, f.y, f.x + 4, f.y, 'rgba(255,140,40,.9)'); tri(g, f.x, f.y - 3 - fl / 2, f.x - 2, f.y, f.x + 2, f.y, 'rgba(255,220,120,.95)'); }
    this.ambientHigh(g, dt, V);
    // smog: tints only what is drawn
    // smog eases toward what the air is now, so cleaner air visibly clears it
    // dirty air hangs as a brown haze over everything; the starting 30 is a visible smog that clears as the air does
    const smogNow = clamp((54 - st.env.air) / 40, 0, 1) * (st.disaster?.type === 'airpol' ? 1.3 : 1) * (this.shape.world ? 0.8 : 1);
    this.smog = this.smog == null ? smogNow : this.smog + (smogNow - this.smog) * Math.min(1, dt * 0.8);
    const smog = this.smog;
    if (smog > 0.02) {
      g.save(); g.globalCompositeOperation = 'source-atop';
      g.fillStyle = `rgba(128,98,58,${smog * 0.24})`; g.fillRect(V.x, V.y, V.w, V.h);
      // drifting banks of brown smog, sized to the view so they read at any zoom
      const R = Math.max(V.w, V.h) * 0.32;
      for (let n = 0; n < 6; n++) {
        const cx = V.x + ((n * 0.29 + t * 0.006 * (1 + n * 0.2)) % 1.3 - 0.15) * V.w, cy = V.y + V.h * (0.1 + n * 0.16);
        const grd = g.createRadialGradient(cx, cy, R * 0.05, cx, cy, R);
        grd.addColorStop(0, `rgba(132,104,68,${smog * 0.34})`); grd.addColorStop(1, 'rgba(132,104,68,0)');
        g.fillStyle = grd; g.fillRect(cx - R, cy - R, R * 2, R * 2);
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
    const { obj, roadSet, paved, litterSet, seaLitter, reeds, flood, look, grassC, waterC, sand, foreignTile } = this.plan();
    const isLand = (a, c) => a >= 0 && c >= 0 && a < N && c < N && sh.anyLand[c * N + a];
    this.emit = []; this.turbines = []; this.pumps = []; this.fires = []; this.sparkles = []; this.train = null; this.slicks = [];
    const oil = slickRate(env.water, st);
    // the open sea is one textured fill; the shallows, the shore and the land are one smooth painting of
    // the whole map (made once for these colours), so coasts curve instead of stepping tile by tile
    g.fillStyle = seaPattern(g); g.fillRect(cr.x, cr.y, cr.w, cr.h);
    const T = this.terrain({ obj, grassC, waterC, sand, flood, foreignTile });
    const WW = N * TS;
    g.imageSmoothingQuality = 'high';
    g.drawImage(T.water, 0, 0, WW, WW);
    const lay = this.groundLayer ||= document.createElement('canvas');
    if (lay.width !== b.width || lay.height !== b.height) { lay.width = b.width; lay.height = b.height; }
    const lg = lay.getContext('2d'); lg.setTransform(1, 0, 0, 1, 0, 0); lg.clearRect(0, 0, lay.width, lay.height);
    lg.setTransform(dpr, 0, 0, dpr, -cr.x * dpr, -cr.y * dpr); lg.imageSmoothingQuality = 'high';
    lg.drawImage(T.land, 0, 0, WW, WW);
    const i0 = clamp(Math.floor(cr.x / TS) - 1, 0, N - 1), i1 = clamp(Math.ceil((cr.x + cr.w) / TS) + 1, 0, N - 1);
    const j0 = clamp(Math.floor(cr.y / TS) - 1, 0, N - 1), j1 = clamp(Math.ceil((cr.y + cr.h) / TS) + 1, 0, N - 1);
    const H = (a, c) => (a < 0 || c < 0 || a >= N || c >= N) ? 0 : sh.height[c * N + a];
    const pieces = [];
    // ground first, then every piece over it row by row, so shadows fall across the next tiles
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = j * N + i, x = i * TS, y = j * TS;
      if (!sh.anyLand[k]) {
        // oil slicks drift on dirty water, round your coast and out at sea
        if (sh.toAny[k] >= 2 && hash2(i, j, 77) < oil * (sh.toAny[k] > 6 ? 0.004 : 0.016) && this.slicks.length < 45) this.slicks.push(slick(x + TS / 2, y + TS / 2, k, TS * 1.9));
        if (sh.toAny[k] > 3) continue;
        if (reeds && sh.toLand[k] === 1 && hash2(i, j, 51) < 0.6) reedBed(g, x + TS / 2, y + TS / 2, k, true);
        if (sh.toLand[k] <= 3 && hash2(i, j, 21) < seaLitter) specks(g, x + TS / 2, y + TS / 2, k, 2, true);
        else if (hash2(i, j, 9) < 0.04 * clamp(env.water / 50, 0.2, 1.6)) this.sparkles.push({ x: x + TS / 2, y: y + TS / 2, ph: hash2(i, j, 11) * 6 });
        continue;
      }
      const theirs = !sh.land[k], ft = theirs ? foreignTile(k) : null;
      if (roadSet.has(k) && !theirs) {
        // from above a road is a band joining the next road tiles, with round ends and a kerb
        const m = roadLinks(roadSet, N, k), cx = x + TS / 2, cy = y + TS / 2;
        for (const [w, col] of [[TS * 0.34, paved ? 'rgba(214, 208, 192, .9)' : 'rgba(150, 126, 90, .5)'], [TS * 0.24, paved ? 'rgb(92, 96, 102)' : 'rgb(178, 154, 112)']]) {
          lg.strokeStyle = col; lg.lineWidth = w; lg.lineCap = 'round'; lg.beginPath();
          lg.moveTo(cx, cy); lg.lineTo(cx + 0.01, cy);
          if (m & 1) { lg.moveTo(cx, cy); lg.lineTo(x + TS, cy); } if (m & 2) { lg.moveTo(cx, cy); lg.lineTo(x, cy); }
          if (m & 4) { lg.moveTo(cx, cy); lg.lineTo(cx, y + TS); } if (m & 8) { lg.moveTo(cx, cy); lg.lineTo(cx, y); }
          lg.stroke();
        }
      }
      if (ft) { if (ft.what) pieces.push([k, ft.what, ft.st, ft.look, ft.f.polar]); }
      else {
        if (obj.has(k)) pieces.push([k, obj.get(k), st, look, null]);
        if (litterSet.has(k)) pieces.push([k, 'litter', st, look, null]);
      }
    }
    // the grain over the land alone, then the land over the water
    lg.save(); lg.setTransform(1, 0, 0, 1, 0, 0); lg.globalCompositeOperation = 'source-atop';
    const pat = lg.createPattern(GRAIN(), 'repeat'); pat.setTransform?.(new DOMMatrix([dpr * 0.16, 0, 0, dpr * 0.16, -cr.x * dpr, -cr.y * dpr]));
    lg.globalAlpha = 0.5; lg.fillStyle = pat; lg.fillRect(0, 0, lay.width, lay.height);
    lg.restore();
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(lay, 0, 0); g.restore();
    for (const [k, what, s2, lk, polar] of pieces) {
      let p = this.pos(k);
      if (what === 'tree') {
        // woods grow where they like, not on a grid: nudge each tree, and put a second on some tiles
        const a = hash2(k, 5, 31), b = hash2(k, 6, 37);
        if (a < 0.35) { this.polarNow = polar; this.drawObject(g, what, { x: p.x - TS * 0.28, y: p.y - TS * 0.24 }, k + 7, s2, lk); }
        p = { x: p.x + (a - 0.5) * TS * 0.5, y: p.y + (b - 0.5) * TS * 0.5 };
      }
      if (what === 'litter') { specksTop(g, p.x, p.y, k, obj.has(k) ? 2 : 3); continue; }
      this.polarNow = polar;
      this.drawObject(g, what, p, k, s2, lk);
      this.polarNow = null;
    }
    if (st.disaster?.type === 'wildfire') for (const k of sh.rural.slice(0, 6)) this.fires.push(this.pos(k));
    this.dirty = false;
  }

  /** The map's shape, measured once per map: for every pixel of a smooth painting of it (R px a tile),
   *  how far into land it is (with a little noise, so coasts wander), how it is lit, and how deep the water. */
  terrainShape() {
    const sh = this.shape, N = this.N;
    if (this.tShape?.key === this.key) return this.tShape;
    const R = clamp(Math.round(1600 / N), 6, 16), S = N * R;
    const Lf = new Uint8Array(S * S), Sh = new Uint8Array(S * S), Dp = new Uint8Array(S * S);
    const at = (arr, i, j) => arr[clamp(j, 0, N - 1) * N + clamp(i, 0, N - 1)];
    const ease = t => t * t * (3 - 2 * t);
    const bil = (arr, fx, fy, f = v => v) => {
      const i = Math.floor(fx), j = Math.floor(fy), u = ease(fx - i), v = ease(fy - j);
      const a = f(at(arr, i, j)), b = f(at(arr, i + 1, j)), c = f(at(arr, i, j + 1)), d = f(at(arr, i + 1, j + 1));
      return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    };
    const dist = v => Math.min(v, 12);
    // the land softened over its neighbours (a 3×3 blur, twice), then blended straight between tile
    // centres: a staircase of tiles becomes a smooth slope, and the 0.5 line through it is the coast
    let B = Float32Array.from(sh.anyLand, v => (v ? 1 : 0));
    for (let pass = 0; pass < 2; pass++) {
      const nb = new Float32Array(N * N);
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        let sum = 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) sum += at(B, i + di, j + dj) * (di ? 1 : 2) * (dj ? 1 : 2);
        nb[j * N + i] = sum / 16;
      }
      B = nb;
    }
    const lin = (arr, fx, fy) => {
      const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j;
      const a = at(arr, i, j), b = at(arr, i + 1, j), c = at(arr, i, j + 1), d = at(arr, i + 1, j + 1);
      return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    };
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const fx = (x + 0.5) / R - 0.5, fy = (y + 0.5) / R - 0.5, o = y * S + x;
      const L = 0.06 + lin(B, fx, fy) + (vnoise(fx * 1.6, fy * 1.6, 91) - 0.5) * 0.2 + (vnoise(fx * 4, fy * 4, 93) - 0.5) * 0.07;
      Lf[o] = clamp(Math.round(L * 200), 0, 255);                      // 100 is the shoreline
      // light from the north-west across the (smoothed) height, and the broad patchiness of the ground
      const H = (a, b) => bil(sh.height, a, b);
      const dx = H(fx + 0.35, fy) - H(fx - 0.35, fy), dy = H(fx, fy + 0.35) - H(fx, fy - 0.35);
      const shade = 1 - (dx * 0.7 + dy * 0.9) * 0.09 + H(fx, fy) * 0.012 + (vnoise(fx / 3.5, fy / 3.5, 17) - 0.5) * 0.1;
      Sh[o] = clamp(Math.round(shade * 128), 0, 255);
      Dp[o] = clamp(Math.round(bil(sh.toAny, fx, fy, dist) * 20), 0, 255);
    }
    return (this.tShape = { key: this.key, R, S, Lf, Sh, Dp });
  }

  /** The smooth painting of the map in these colours: the land (with its beaches), the water round it, and
   *  the surf line, each a canvas of the whole map. Made again only when the colours change. */
  terrain({ grassC, waterC, sand, flood, foreignTile }) {
    const sh = this.shape, N = this.N, ts = this.terrainShape(), { R, S, Lf, Sh, Dp } = ts;
    // the colour of every land tile: yours, or what you know of a neighbour's
    const col = new Array(N * N);
    let sig = this.key + '|' + grassC + '|' + waterC + '|' + OPEN_SEA + '|' + !!flood;
    for (let k = 0; k < N * N; k++) if (sh.anyLand[k]) {
      let c = sh.land[k] ? grassC : foreignTile(k).ground;
      c = mixc(c, [176, 164, 96], vnoise((k % N) / 6, ((k / N) | 0) / 6, 23) * 0.2);
      col[k] = c; if (!sh.land[k]) sig += c[0];
    }
    if (this.tCache?.sig === sig) return this.tCache;
    const mk = () => { const c = document.createElement('canvas'); c.width = c.height = S; return c; };
    const landC = mk(), waterC2 = mk(), foamC = mk();
    const li = landC.getContext('2d').createImageData(S, S), wi = waterC2.getContext('2d').createImageData(S, S), fi = foamC.getContext('2d').createImageData(S, S);
    const L8 = li.data, W8 = wi.data, F8 = fi.data, wetSand = mixc(sand, [150, 130, 96], 0.35);
    const nearest = (x, y) => {
      // the nearest land tile to this pixel (its own tile, or a neighbour's, along a curved shore)
      const i = clamp(Math.floor(x / R), 0, N - 1), j = clamp(Math.floor(y / R), 0, N - 1), k = j * N + i;
      if (sh.anyLand[k]) return k;
      let best = -1, bd = 9;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= N || b >= N || !sh.anyLand[b * N + a]) continue;
        const d = Math.abs((a + 0.5) * R - x) + Math.abs((b + 0.5) * R - y); if (d < bd * R) { bd = d / R; best = b * N + a; }
      }
      return best;
    };
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const o = y * S + x, q = o * 4, L = Lf[o] / 200, sd = Sh[o] / 128;
      // land, with a soft edge one pixel wide, a dry beach and a wet margin
      if (L > 0.47) {
        const k = nearest(x, y);
        if (k >= 0) {
          let c = col[k];
          const beach = clamp((0.64 - L) / 0.12, 0, 1), wet = clamp((0.55 - L) / 0.06, 0, 1);
          if (beach > 0 && !(flood && sh.land[k])) c = mixc(mixc(c, sand, beach * 0.85), wetSand, wet * 0.6);
          else if (flood && sh.land[k] && beach > 0) c = mixc(c, waterC, 0.6);
          L8[q] = clamp(c[0] * sd, 0, 255); L8[q + 1] = clamp(c[1] * sd, 0, 255); L8[q + 2] = clamp(c[2] * sd, 0, 255);
          L8[q + 3] = Math.round(clamp((L - 0.47) / 0.03, 0, 1) * 255);
        }
      }
      // water round the land: turquoise shallows deepening into the open sea, faded out as it goes
      if (L < 0.5) {
        const d = Dp[o] / 20 + (0.5 - L) * 0.6, fade = clamp(1 - (d - 2.2) / 3.2, 0, 1);
        if (fade > 0) {
          const c = mixc(mixc(waterC, OPEN_SEA, (d - 1) / 4), SHALLOW, clamp(1 - d / 1.6, 0, 1) * 0.5);
          W8[q] = c[0]; W8[q + 1] = c[1]; W8[q + 2] = c[2]; W8[q + 3] = Math.round(fade * 255);
        }
        // the surf: a bright line just off the shore, and a fainter one beyond it
        const f = Math.max(clamp(1 - Math.abs(L - 0.44) / 0.035, 0, 1), clamp(1 - Math.abs(L - 0.36) / 0.03, 0, 1) * 0.45);
        if (f > 0) { F8[q] = F8[q + 1] = F8[q + 2] = 250; F8[q + 3] = Math.round(f * 220); }
      }
    }
    landC.getContext('2d').putImageData(li, 0, 0); waterC2.getContext('2d').putImageData(wi, 0, 0); foamC.getContext('2d').putImageData(fi, 0, 0);
    return (this.tCache = { sig, land: landC, water: waterC2, foam: foamC });
  }

  /** The surf laps along the smooth shore: the foam line breathing in and out. */
  drawSurf(g, t) {
    const T = this.tCache; if (!T) return true;
    const W = this.N * TS;
    g.globalAlpha = 0.45 + 0.35 * Math.sin(t * 1.1); g.drawImage(T.foam, 0, 0, W, W);
    g.globalAlpha = 1;
    return true;
  }

  tileXY(fi, fj) { return { x: (fi + 0.5) * TS, y: (fj + 0.5) * TS }; }
  tileAxes() { return [TS, 0, 0, TS]; }
  tileSize() { return TS; }
  tileAt(x, y) { const N = this.N, i = Math.floor(x / TS), j = Math.floor(y / TS); return i < 0 || j < 0 || i >= N || j >= N ? -1 : j * N + i; }
  // seen from above, a cloud sits north-west of its shadow (the sun is in the north-west); far out they
  // are a soft veil, and close in they thin away so they never hide what you are looking at
  cloudOffset() { return [-34, -44]; }
  cloudAlpha() { return clamp(0.36 - (this.zoom() - 1) * 0.09, 0.08, 0.36); }

  /** From above a house is only its roof: drawn a little larger, so a town fills its blocks. */
  pieceScale(what) { return what === 'hut' || what === 'house' ? 1.6 : what === 'tower' ? 1.4 : what === 'field' ? 1.16 : 1; }

  /** Until the top-down sheets load: a dot for a tree, a block for anything else. */
  drawObject(g, what, p, k, st, look = 'good') {
    if (!what) return;
    if (what === 'plaza') { g.fillStyle = 'rgb(206, 198, 178)'; g.fillRect(p.x - TS * 0.46, p.y - TS * 0.46, TS * 0.92, TS * 0.92); circle(g, p.x, p.y, TS * 0.2, 'rgb(96, 170, 206)'); return; }
    if (what === 'park') { g.fillStyle = 'rgb(104, 168, 84)'; g.fillRect(p.x - TS * 0.46, p.y - TS * 0.46, TS * 0.92, TS * 0.92); circle(g, p.x - 3, p.y - 3, TS * 0.22, 'rgb(58, 116, 58)'); circle(g, p.x + 3, p.y + 3, TS * 0.2, 'rgb(64, 124, 60)'); return; }
    if (this.set.ready && this.sprite(g, what, p, k, look)) return;
    if (what === 'tree') circle(g, p.x, p.y, TS * 0.32, 'rgb(64,112,60)');
    else if (what === 'field') { g.fillStyle = 'rgb(196,172,92)'; g.fillRect(p.x - TS * 0.42, p.y - TS * 0.42, TS * 0.84, TS * 0.84); }
    else { g.fillStyle = 'rgb(206,196,180)'; g.fillRect(p.x - TS * 0.3, p.y - TS * 0.3, TS * 0.6, TS * 0.6); }
  }

  setWorld(map, myId) { this.setShape(map, myId ?? -1, true); if (!this.cam || this.camKey !== this.key) { this.camKey = this.key; this.fit(); } }

  /** Every country on screen, the sea running past every edge. */
  fit() {
    const sh = this.shape, N = this.N;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let k = 0; k < N * N; k++) if (sh.anyLand[k]) { const q = this.pos(k); x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); }
    const A = this.cssW() / this.cssH();
    // room above for the year bar and below for the dock
    const w = Math.max((x1 - x0 + TS * 6), (y1 - y0 + TS * 6) * 1.2 * A);
    this.bounds = { x0, x1, y0, y1 };
    this.fitW = w; this.minW = w / 9; this.maxW = w * 1.2;
    this.cam = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 + TS * 0.5, w };
    this.changed();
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
  /** The coastline (and borders) of one country as smooth curves in world-view pixels: the 0.5 line of
   *  the country's own land, softened and wobbled exactly as the painted shore is (marching squares). */
  outline(id) {
    if (this.outlines.has(id)) return this.outlines.get(id);
    const sh = this.shape, N = this.N, p = new Path2D();
    const at = (arr, i, j) => arr[clamp(j, 0, N - 1) * N + clamp(i, 0, N - 1)];
    let B = Float32Array.from(sh.owner, o => (o === id ? 1 : 0));
    for (let pass = 0; pass < 2; pass++) {
      const nb = new Float32Array(N * N);
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        let sum = 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) sum += at(B, i + di, j + dj) * (di ? 1 : 2) * (dj ? 1 : 2);
        nb[j * N + i] = sum / 16;
      }
      B = nb;
    }
    // only where this country is: its tiles' box, a little wider
    let i0 = N, i1 = 0, j0 = N, j1 = 0;
    for (let k = 0; k < N * N; k++) if (sh.owner[k] === id) { const i = k % N, j = (k / N) | 0; i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j); }
    const F = 4, ox = (i0 - 2) * F, oy = (j0 - 2) * F, w = (i1 - i0 + 5) * F, h = (j1 - j0 + 5) * F;
    const val = new Float32Array((w + 1) * (h + 1));
    for (let y = 0; y <= h; y++) for (let x = 0; x <= w; x++) {
      const fx = (ox + x) / F, fy = (oy + y) / F, i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j;
      const a = at(B, i, j), b = at(B, i + 1, j), c = at(B, i, j + 1), d = at(B, i + 1, j + 1);
      val[y * (w + 1) + x] = 0.06 + a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v + (vnoise(fx * 1.6, fy * 1.6, 91) - 0.5) * 0.2 + (vnoise(fx * 4, fy * 4, 93) - 0.5) * 0.07 - 0.5;
    }
    const P = (x, y) => [((ox + x) / F + 0.5) * TS, ((oy + y) / F + 0.5) * TS];
    const cut = (x0, y0, v0, x1, y1, v1) => { const t = v0 / (v0 - v1); return P(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t); };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const a = val[y * (w + 1) + x], b = val[y * (w + 1) + x + 1], c = val[(y + 1) * (w + 1) + x + 1], d = val[(y + 1) * (w + 1) + x];
      const pts = [];
      if ((a > 0) !== (b > 0)) pts.push(cut(x, y, a, x + 1, y, b));
      if ((b > 0) !== (c > 0)) pts.push(cut(x + 1, y, b, x + 1, y + 1, c));
      if ((c > 0) !== (d > 0)) pts.push(cut(x + 1, y + 1, c, x, y + 1, d));
      if ((d > 0) !== (a > 0)) pts.push(cut(x, y + 1, d, x, y, a));
      for (let m = 0; m + 1 < pts.length; m += 2) { p.moveTo(pts[m][0], pts[m][1]); p.lineTo(pts[m + 1][0], pts[m + 1][1]); }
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
      grd.addColorStop(0, `rgba(116, 94, 64, ${0.5 * a})`); grd.addColorStop(1, 'rgba(116, 94, 64, 0)');
      g.fillStyle = grd; g.fillRect(p.x - r, p.y - r, r * 2, r * 2);
    }
    this.drawMarks(g, k, V);
  }
}

// the open sea of the world view: the square tile grid as one repeating pattern, lined up with the tiles
let seaPat = null;
/** A town square: paving, a fountain in the middle, planters at two corners. */
function plazaIso(g, x, y, look) {
  const T = (fi, fj) => [x + (fi - fj) * TW / 2, y + (fi + fj) * TH / 2];
  diamond(g, x, y, TW * 0.94, TH * 0.94, look === 'dirty' ? 'rgb(176, 168, 150)' : 'rgb(216, 208, 188)');
  g.strokeStyle = 'rgba(120, 110, 96, .25)'; g.lineWidth = 0.4; g.beginPath();
  for (const f of [-0.25, 0, 0.25]) { g.moveTo(...T(f, -0.45)); g.lineTo(...T(f, 0.45)); g.moveTo(...T(-0.45, f)); g.lineTo(...T(0.45, f)); }
  g.stroke();
  // the fountain: a low stone rim round clear water, and a spout
  g.fillStyle = 'rgba(0, 0, 0, .14)'; g.beginPath(); g.ellipse(x + 1, y + 1.2, 7, 3.6, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = 'rgb(176, 170, 160)'; g.beginPath(); g.ellipse(x, y, 7, 3.6, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = look === 'dirty' ? 'rgb(110, 128, 108)' : 'rgb(98, 178, 214)'; g.beginPath(); g.ellipse(x, y - 0.4, 5.6, 2.7, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = 'rgb(200, 196, 186)'; g.fillRect(x - 0.8, y - 5, 1.6, 4.6);
  for (const [fi, fj] of [[-0.36, 0.36], [0.36, -0.36]]) { const [a, b] = T(fi, fj); box(g, a, b, 0.12, 1.6, [150, 140, 124]); circle(g, a, b - 2.6, 1.8, 'rgb(84, 142, 70)'); }
}

/** A park: a mown lawn with a gravel path across it and a bench. The trees are drawn over it. */
function parkIso(g, x, y, look, props) {
  const T = (fi, fj) => [x + (fi - fj) * TW / 2, y + (fi + fj) * TH / 2];
  diamond(g, x, y, TW * 0.94, TH * 0.94, look === 'dirty' ? 'rgb(132, 140, 84)' : look === 'verygood' ? 'rgb(96, 178, 82)' : 'rgb(108, 164, 80)');
  g.strokeStyle = 'rgb(214, 198, 160)'; g.lineWidth = 1.3; g.beginPath(); g.moveTo(...T(-0.45, 0.1)); g.quadraticCurveTo(...T(0, 0.02), ...T(0.45, -0.12)); g.stroke();
  if (props) return;
  const [bx, by] = T(0.1, -0.22);
  g.fillStyle = 'rgb(120, 82, 52)'; g.fillRect(bx - 2.4, by - 1.6, 4.8, 1.1); g.fillStyle = 'rgb(70, 60, 52)'; g.fillRect(bx - 2, by - 0.5, 0.6, 1.2); g.fillRect(bx + 1.4, by - 0.5, 0.6, 1.2);
}

/** How much oil is on the water: none once it is fairly clean, a lot when it is filthy, more after a spill. */
function slickRate(water, st) {
  const spill = st.disaster?.type === 'spill' || st.disaster?.type === 'waterpol';
  return clamp((48 - water) / 34, 0, 1) + (spill ? 0.8 : 0) - (st.upgrades?.includes('oceanclean') ? 0.5 : 0);
}
/** One oil slick: a ragged blot of film, fixed for this tile. */
function slick(x, y, k, size) {
  const r = size * (0.55 + hash2(k, 5, 78) * 0.7), pts = [];
  for (let n = 0; n < 11; n++) pts.push(0.68 + hash2(k, n, 79) * 0.42);
  return { x: x + (hash2(k, 1, 80) - 0.5) * size, y: y + (hash2(k, 2, 80) - 0.5) * size * 0.5, r, rot: hash2(k, 3, 80) * Math.PI, ph: hash2(k, 4, 80) * 6, pts };
}
/** Oil on the water: a dark film with a slow rainbow sheen at its edge. In the close-up it lies flat on the sea. */
function drawSlicks(g, slicks, t, flat) {
  const blob = (s, k) => {
    g.beginPath();
    const n = s.pts.length;
    for (let i = 0; i <= n; i++) {
      const a = (i % n) / n * Math.PI * 2, b = ((i + 0.5) % n) / n * Math.PI * 2, r = s.r * k * s.pts[i % n], r2 = s.r * k * (s.pts[i % n] + s.pts[(i + 1) % n]) / 2;
      if (!i) g.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else g.quadraticCurveTo(Math.cos(a - Math.PI / n) * r2 * 1.08, Math.sin(a - Math.PI / n) * r2 * 1.08, Math.cos(a) * r, Math.sin(a) * r);
    }
    g.closePath();
  };
  for (const s of slicks) {
    g.save(); g.translate(s.x, s.y); if (flat) g.scale(1, 0.5);
    g.rotate(s.rot + Math.sin(t * 0.05 + s.ph) * 0.12); g.scale(1.7, 0.62);
    const h = (t * 12 + s.ph * 60) % 360;
    // a thin dark film, its colour pooling a little darker in the middle
    const film = g.createRadialGradient(0, 0, 0, 0, 0, s.r);
    film.addColorStop(0, 'rgba(26,24,20,0.42)'); film.addColorStop(0.7, 'rgba(34,30,28,0.3)'); film.addColorStop(1, 'rgba(34,30,28,0.12)');
    blob(s, 1); g.fillStyle = film; g.fill();
    // the rainbow sheen: swirls of violet, green and gold that slowly shift
    g.lineWidth = s.r * 0.07; g.lineJoin = 'round';
    [[0.92, 0, 0.42], [0.74, 120, 0.36], [0.55, 240, 0.3]].forEach(([k, dh, a]) => { blob(s, k); g.strokeStyle = `hsla(${(h + dh) % 360},70%,62%,${a})`; g.stroke(); });
    g.restore();
  }
}

/** The open sea under the close-up, in screen pixels: hazy toward the horizon, deep below, with a slow swell. */
function openSea(g, w, h, t, z, smog = 0) {
  const grd = g.createLinearGradient(0, 0, 0, h), m = Math.max(seaMurk, 0);
  // a dirty sea is olive and dark; a smoggy sky turns the horizon brown
  grd.addColorStop(0, rgb(mixc(mixc([118, 158, 168], [128, 132, 104], m), [150, 122, 84], smog * 0.8)));
  grd.addColorStop(0.2, rgb(mixc(mixc([64, 118, 138], [80, 92, 68], m), [112, 96, 70], smog * 0.5)));
  grd.addColorStop(0.55, rgb(OPEN_SEA)); grd.addColorStop(1, rgb(mixc([30, 74, 98], [42, 52, 40], m)));
  g.fillStyle = grd; g.fillRect(0, 0, w, h);
  // the swell: long faint crests that drift toward you, closer together near the horizon
  g.strokeStyle = 'rgba(220, 240, 240, 0.07)'; g.lineWidth = Math.max(1, h / 700);
  g.beginPath();
  for (let n = 0; n < 34; n++) {
    const r = hash2(n, 3, 91), y = ((r * h + t * 6 * (0.4 + r)) % h), x = ((hash2(n, 4, 91) * 1.4 - 0.2) * w + t * 3) % (w * 1.2) - w * 0.1;
    const L = (40 + 120 * (y / h)) * Math.max(1, h / 900);
    g.moveTo(x, y); g.quadraticCurveTo(x + L / 2, y - 2, x + L, y);
  }
  g.stroke();
}

/** A road on one close-up tile: links (bits +i, −i, +j, −j) join it to its neighbours. Town roads get pavements. */
function roadIso(g, p, m, paved, town) {
  const T = (fi, fj) => [p.x + (fi - fj) * TW / 2, p.y + (fi + fj) * TH / 2];
  const rect = (a, b, c, d) => { const q = [T(a, b), T(c, b), T(c, d), T(a, d)]; g.moveTo(...q[0]); for (const v of q.slice(1)) g.lineTo(...v); g.closePath(); };
  const lay = (w, fill) => {
    g.fillStyle = fill; g.beginPath();
    rect(-w / 2, -w / 2, w / 2, w / 2);
    if (m & 1) rect(0, -w / 2, 0.5, w / 2); if (m & 2) rect(-0.5, -w / 2, 0, w / 2);
    if (m & 4) rect(-w / 2, 0, w / 2, 0.5); if (m & 8) rect(-w / 2, -0.5, w / 2, 0);
    g.fill();
  };
  if (town) lay(0.66, paved ? 'rgb(196, 192, 180)' : 'rgb(190, 176, 146)');
  lay(0.42, paved ? 'rgb(88, 92, 98)' : 'rgb(170, 146, 106)');
  if (!paved) return;
  // a dashed centre line along each arm
  g.strokeStyle = 'rgba(238, 214, 140, .75)'; g.lineWidth = 0.55; g.setLineDash([1.6, 1.6]);
  g.beginPath();
  for (const [b, fi, fj] of [[1, 0.5, 0], [2, -0.5, 0], [4, 0, 0.5], [8, 0, -0.5]]) if (m & b) { g.moveTo(...T(0, 0)); g.lineTo(...T(fi, fj)); }
  g.stroke(); g.setLineDash([]);
}

/** Foam where the water meets the shore on its land sides (+i, −i, +j, −j): a bright line, and a softer band out from it. */
function shoreFoam(g, x, y, sides, top) {
  const T = top ? (fi, fj) => [x + fi * TS, y + fj * TS] : (fi, fj) => [x + (fi - fj) * TW / 2, y + (fi + fj) * TH / 2];
  const E = [[[0.5, -0.5], [0.5, 0.5]], [[-0.5, -0.5], [-0.5, 0.5]], [[-0.5, 0.5], [0.5, 0.5]], [[-0.5, -0.5], [0.5, -0.5]]];
  const IN = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  g.lineCap = 'round';
  for (const [w, a, off] of [[top ? 3 : 3.4, 0.16, 0.16], [top ? 1.2 : 1.3, 0.6, 0.03]]) {
    g.strokeStyle = `rgba(246, 252, 248, ${a})`; g.lineWidth = w; g.beginPath();
    sides.forEach((on, n) => { if (!on) return; const [[a0, b0], [a1, b1]] = E[n], [di, dj] = IN[n]; g.moveTo(...T(a0 + di * off, b0 + dj * off)); g.lineTo(...T(a1 + di * off, b1 + dj * off)); });
    g.stroke();
  }
}

function seaPattern(g) {
  if (!seaPat) {
    // the open sea: a soft, seamless swell of deeper and lighter blue, a few tiles across
    const S = 256, c = document.createElement('canvas'); c.width = c.height = S;
    const q = c.getContext('2d'), im = q.createImageData(S, S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      let n = 0, amp = 0.55;
      for (const [cells, seed] of [[4, 31], [8, 33], [16, 35]]) {
        const f = cells / S, X = x * f, Y = y * f, i = Math.floor(X), j = Math.floor(Y), fx = X - i, fy = Y - j, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
        const h = (a, b) => hash2(((a % cells) + cells) % cells, ((b % cells) + cells) % cells, seed);
        const A = h(i, j), B = h(i + 1, j), C = h(i, j + 1), D2 = h(i + 1, j + 1);
        n += (A + (B - A) * u + (C - A) * v + (A - B - C + D2) * u * v) * amp; amp *= 0.5;
      }
      const k = 0.9 + n * 0.14, o = (y * S + x) * 4;
      im.data[o] = OPEN_SEA[0] * k; im.data[o + 1] = OPEN_SEA[1] * k; im.data[o + 2] = OPEN_SEA[2] * k; im.data[o + 3] = 255;
    }
    q.putImageData(im, 0, 0); seaPat = c;
  }
  const pat = g.createPattern(seaPat, 'repeat'); pat.setTransform?.(new DOMMatrix([0.5, 0, 0, 0.5, 0, 0]));
  return pat;
}

// ---------- drawing helpers ----------
/** Smooth value noise in 0–1: hash2 on whole numbers, eased between them. */
function vnoise(x, y, seed) {
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash2(i, j, seed), b = hash2(i + 1, j, seed), c = hash2(i, j + 1, seed), d = hash2(i + 1, j + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
/** A seamless square of fine mottle (dark and light flecks on clear), laid over the ground as a pattern. */
let grainC = null;
const GRAIN = () => grainC ||= (() => {
  const S = 128, c = document.createElement('canvas'); c.width = c.height = S;
  const q = c.getContext('2d'), im = q.createImageData(S, S);
  const wrap = (x, y, f, seed) => vnoise(x * f, y * f, seed);       // a period of S/f cells tiles seamlessly below
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    // three octaves, each wrapping on the square's edge
    let n = 0, amp = 0.5;
    for (const [cells, seed] of [[8, 3], [16, 5], [32, 7]]) {
      const f = cells / S, X = x * f, Y = y * f, i = Math.floor(X), j = Math.floor(Y), fx = X - i, fy = Y - j, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
      const h = (a, b) => hash2(((a % cells) + cells) % cells, ((b % cells) + cells) % cells, seed);
      const A = h(i, j), B = h(i + 1, j), C = h(i, j + 1), D2 = h(i + 1, j + 1);
      n += (A + (B - A) * u + (C - A) * v + (A - B - C + D2) * u * v) * amp; amp *= 0.5;
    }
    const fleck = hash2(x, y, 11), o = (y * S + x) * 4;
    const dark = n < 0.42 || fleck < 0.06, light = !dark && (n > 0.6 || fleck > 0.95);
    im.data[o] = im.data[o + 1] = im.data[o + 2] = light ? 255 : 0;
    im.data[o + 3] = dark ? Math.round((0.42 - Math.min(n, 0.42)) * 220 + (fleck < 0.06 ? 34 : 0)) : light ? Math.round((Math.max(n, 0.6) - 0.6) * 160 + (fleck > 0.95 ? 22 : 0)) : 0;
  }
  q.putImageData(im, 0, 0); return c;
})();
/** Blades of grass on a tile: a few darker and lighter strokes, set by the tile's hash. */
function grassTufts(g, x, y, k, top, sandy) {
  g.lineCap = 'round'; g.lineWidth = 0.42;
  for (const [tone, s0] of [[0.74, 0], [1.14, 20]]) {
    g.strokeStyle = rgb(sandy ? mixc(top, [120, 140, 80], 0.4) : top, tone); g.beginPath();
    for (let m = 0; m < (sandy ? 2 : 4); m++) {
      const u = hash2(k, m + s0, 71) - 0.5, v = hash2(k, m + s0, 73) - 0.5, px = x + (u - v) * TW * 0.42, py = y + (u + v) * TH * 0.42;
      const lean = (hash2(k, m + s0, 75) - 0.5) * 0.9, h = 1.1 + hash2(k, m + s0, 77) * 1.3;
      g.moveTo(px - 0.5, py); g.lineTo(px - 0.5 + lean, py - h); g.moveTo(px + 0.4, py); g.lineTo(px + 0.4 + lean * 1.3, py - h * 0.8);
    }
    g.stroke();
  }
}
/** Bands of rock along a cliff face, from (ax, ay) to (bx, by) along its top, `h` px tall. */
function strata(g, ax, ay, bx, by, h, c, k) {
  if (h < 4) return;
  g.strokeStyle = rgb(c, k * 0.82); g.lineWidth = 0.45; g.beginPath();
  for (let f = 0.38; f < 1; f += 0.34) { g.moveTo(ax, ay + h * f); g.lineTo(bx, by + h * f); }
  g.stroke();
}
/** Faint ripples on shallow water: two short arcs, lighter than the water under them. */
function ripplesIso(g, x, y, k, c, a) {
  g.strokeStyle = `rgba(${Math.min(255, c[0] + 60)}, ${Math.min(255, c[1] + 60)}, ${Math.min(255, c[2] + 50)}, ${0.35 * a})`; g.lineWidth = 0.5; g.beginPath();
  for (let m = 0; m < 2; m++) {
    const u = hash2(k, m, 81) - 0.5, v = hash2(k, m, 83) - 0.5, px = x + (u - v) * TW * 0.4, py = y + (u + v) * TH * 0.4, w = 2.5 + hash2(k, m, 85) * 3;
    g.moveTo(px - w, py); g.quadraticCurveTo(px, py - 0.8, px + w, py);
  }
  g.stroke();
}
// a reed bed on the water's edge: a soft green patch and a few stems (from above: clumps)
function reedBed(g, x, y, k, top) {
  const r = n => hash2(k, n, 59);
  if (top) {
    for (let n = 0; n < 5; n++) circle(g, x + (r(n) - 0.5) * 11, y + (r(n + 9) - 0.5) * 11, 1.4 + r(n + 20) * 1.2, n % 2 ? 'rgb(104,146,74)' : 'rgb(80,124,64)');
    return;
  }
  g.fillStyle = 'rgba(92, 136, 70, .5)'; g.beginPath(); g.ellipse(x, y, 9, 4, 0, 0, Math.PI * 2); g.fill();
  g.lineWidth = 1.1;
  for (let n = 0; n < 7; n++) {
    const sx = x + (r(n) - 0.5) * 14, sy = y + (r(n + 9) - 0.5) * 5, h = 4 + r(n + 20) * 5;
    g.strokeStyle = n % 3 ? 'rgb(86,128,62)' : 'rgb(120,156,78)'; line(g, sx, sy, sx + (r(n + 30) - 0.5) * 2, sy - h);
    if (n % 3 === 0) { g.fillStyle = 'rgb(122,92,60)'; g.fillRect(sx - 0.6, sy - h - 2, 1.2, 2.4); }
  }
}
// a boat's hull in tile units, bow to +x
function hull(g, dx, dy) {
  g.beginPath(); g.moveTo(0.3 + dx, dy); g.quadraticCurveTo(0.12 + dx, 0.13 + dy, -0.25 + dx, 0.1 + dy);
  g.lineTo(-0.25 + dx, -0.1 + dy); g.quadraticCurveTo(0.12 + dx, -0.13 + dy, 0.3 + dx, dy); g.closePath(); g.fill();
}
// a soft round puff of cloud, and its shadow, drawn once and scaled
let puffC = null, shadeC = null;
function puffCanvas(c0) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const q = c.getContext('2d'), grd = q.createRadialGradient(32, 32, 2, 32, 32, 32);
  grd.addColorStop(0, `rgba(${c0},.8)`); grd.addColorStop(0.45, `rgba(${c0},.5)`); grd.addColorStop(1, `rgba(${c0},0)`);
  q.fillStyle = grd; q.fillRect(0, 0, 64, 64); return c;
}
const PUFF = () => (puffC ||= puffCanvas('255,255,255'));
const PUFF_SHADE = () => (shadeC ||= puffCanvas('18,34,40'));
// bits of rubbish on a tile: paper, bottles, cans (or brown scum and bottles afloat)
const TRASH = [[226, 220, 204], [96, 142, 170], [176, 88, 70], [196, 180, 112], [120, 150, 104]];
function specks(g, x, y, k, n, wet, front) {
  for (let m = 0; m < n; m++) {
    // with a building on the tile, keep to its front edge, where the street is
    const u = hash2(k, m, 41) - 0.5, v = front ? 0.32 + hash2(k, m, 43) * 0.16 : hash2(k, m, 43) - 0.5;
    const px = x + (u - v) * TW * 0.5, py = y + (u + v) * TH * 0.5;
    const c = wet && m % 2 ? [120, 108, 70] : TRASH[Math.floor(hash2(k, m, 47) * TRASH.length)];
    if (wet && m % 2) { g.fillStyle = rgb(c, 0.85); g.beginPath(); g.ellipse(px, py, 3.4, 1.4, 0, 0, Math.PI * 2); g.fill(); continue; }
    // a small crumpled scrap, a bottle or a can lying flat, with its shadow: not a coloured tile
    const a = hash2(k, m, 49) * Math.PI, kind = hash2(k, m, 53);
    g.save(); g.translate(px, py); g.scale(1, 0.55); g.rotate(a);
    g.fillStyle = 'rgba(0,0,0,.2)'; g.beginPath(); g.ellipse(0.25, 0.5, 1.1, 0.7, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = rgb(c, wet ? 0.8 : 0.92);
    if (kind < 0.4) { g.beginPath(); g.moveTo(-0.9, -0.5); g.lineTo(0.2, -0.8); g.lineTo(0.9, 0.1); g.lineTo(0.1, 0.8); g.lineTo(-0.8, 0.4); g.closePath(); g.fill(); }
    else { g.fillRect(-1.1, -0.35, 2.2, 0.7); g.fillStyle = 'rgba(255,255,255,.45)'; g.fillRect(-1.1, -0.35, 2.2, 0.22); }
    g.restore();
  }
}
// litter seen from above: a few small flecks inside the tile
function specksTop(g, x, y, k, n) {
  for (let m = 0; m < n; m++) {
    const px = x + (hash2(k, m, 41) - 0.5) * TS * 0.8, py = y + (hash2(k, m, 43) - 0.5) * TS * 0.8;
    g.fillStyle = rgb(TRASH[Math.floor(hash2(k, m, 47) * TRASH.length)], 0.9); g.fillRect(px - 0.7, py - 0.5, 1.4, 1);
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
