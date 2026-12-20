// Mini Gods: life on your island's close-up.
// Traffic on the roads between towns, farms, mines and the harbour; people on the pavements and in
// the squares; cargo ships in and out of the harbour; and the small events that show how the island
// is doing: a festival when people live well, cranes over anything just built, clean-up crews and
// recycling lorries, litter vanishing as it is cleared.
//
// None of it touches the game: it is drawn from the island's layout (zoning.js, fixed by the map
// seed) and from the state the server sends, and every agent is cosmetic. What you see depends on
// how far in you are, so the frame stays cheap:
//   overview (zoom < 1.5)   districts and their names, ships, festival fireworks, cranes
//   mid      (1.5 – 2.6)    vehicles on the roads
//   close    (2.6 +)        people, street lights, parked cars, clean-up crews, confetti
// Anything off screen is neither drawn nor, for people, moved.

import { mulberry32, hashSeed } from '../shared/mapgen.js';
import { D } from './zoning.js';

const HZ = 5;                                         // px per height level, as in island.js
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
export const LOD = { vehicles: [1.25, 1.55], people: [2.3, 2.65], labels: [1.15, 1.6] };

const KINDS = {
  car:     { len: 0.34, wid: 0.19, h: 2.3, speed: 1.45, name: 'Car' },
  ev:      { len: 0.34, wid: 0.19, h: 2.3, speed: 1.45, name: 'Electric car' },
  truck:   { len: 0.5, wid: 0.22, h: 3.4, speed: 0.95, name: 'Lorry' },
  farm:    { len: 0.42, wid: 0.21, h: 2.8, speed: 0.9, name: 'Farm truck' },
  bus:     { len: 0.62, wid: 0.23, h: 3.6, speed: 1.1, name: 'Bus' },
  recycle: { len: 0.48, wid: 0.22, h: 3.3, speed: 0.85, name: 'Recycling lorry' },
};
const CAR_COLOURS = ['#d8473a', '#e8c45a', '#3f7fc0', '#eeeae0', '#4a4f58', '#7bb36a', '#c8ccd2'];
const EV_COLOURS = ['#5ec4b6', '#f2f2ee', '#8fd0e8', '#b8e0a0'];
const SHIRTS = ['#d8473a', '#3f7fc0', '#e8c45a', '#f2efe6', '#6aa86a', '#b066b8', '#e88a4a', '#4a4f58'];
const SKIN = ['#f1c9a5', '#d9a47c', '#b07850', '#8a5a3a', '#f5d6b8'];
const PARTY = ['#ff5a5a', '#ffd24a', '#5ad1ff', '#8aff7a', '#ff8ae6', '#ffffff'];

export class CityLife {
  /** @param {import('./island.js').IslandView} view  the close-up this life belongs to (its shape is set) */
  constructor(view) {
    const sh = view.shape, N = view.N;
    this.v = view; this.sh = sh; this.N = N;
    this.rnd = mulberry32(hashSeed(view.key + '|life'));
    this.t = 0;
    const isRoad = k => sh.roadSet.has(k);
    const nb = (k, ok) => DIRS.map(([di, dj]) => { const a = k % N + di, b = ((k / N) | 0) + dj; return a < 0 || b < 0 || a >= N || b >= N ? -1 : b * N + a; }).filter(n => n >= 0 && ok(n));
    this.adj = new Map(sh.roads.map(k => [k, nb(k, isRoad)]));
    const inTown = k => sh.district[k] === D.capital || sh.district[k] === D.town;
    this.walk = new Map(sh.roads.filter(inTown).map(k => [k, nb(k, n => isRoad(n) && inTown(n))]));
    this.walkTiles = [...this.walk.keys()];
    // every hub, and for each a way there from any road tile: next[h][k] is the next tile toward hub h
    this.hubs = (sh.hubs || []).filter(h => this.adj.has(h.road));
    this.next = this.hubs.map(h => {
      const nx = new Int32Array(N * N).fill(-2), q = [h.road]; nx[h.road] = -1;
      for (let n = 0; n < q.length; n++) for (const m of this.adj.get(q[n])) if (nx[m] === -2) { nx[m] = q[n]; q.push(m); }
      return nx;
    });
    // street lights on the corners of town streets, and cars parked along some kerbs
    this.lights = []; this.parked = [];
    for (const k of this.walkTiles) {
      const r = hash(k, 3), links = this.adj.get(k).length;
      if (links >= 3 || r < 0.28) this.lights.push({ k, i: k % N + (r < 0.5 ? 0.34 : -0.34), j: ((k / N) | 0) + (hash(k, 4) < 0.5 ? 0.34 : -0.34) });
      if (links === 2 && hash(k, 5) < 0.3) {
        const [a, b] = this.adj.get(k), along = Math.abs(a - b) === 2 ? [1, 0] : [0, 1];
        this.parked.push({ k, along, side: hash(k, 6) < 0.5 ? 1 : -1, col: CAR_COLOURS[(hash(k, 7) * CAR_COLOURS.length) | 0] });
      }
    }
    this.cars = []; this.people = []; this.crowd = []; this.crew = []; this.fx = []; this.cranes = [];
    this.ship = null; this.known = null; this.st = null; this.hover = null;
  }

  // ---------- state ----------
  /** The island's state changed: start building sites for anything new, and plan how busy the streets are. */
  setState(st) {
    const had = this.known;
    this.known = new Set(st.upgrades || []);
    if (had) for (const u of this.known) if (!had.has(u)) this.build(u);
    this.st = st;
    const has = u => this.known.has(u);
    const share = clamp(st.pop / Math.max(1, st.popCap), 0, 1);
    const alive = st.alive !== false;
    this.want = {
      cars: alive && this.hubs.length > 1 ? clamp(Math.round(this.sh.roads.length * 0.16 * (0.35 + 0.65 * share)), 5, 34) : 0,
      people: alive && this.walkTiles.length ? clamp(Math.round(this.walkTiles.length * 0.7 * (0.35 + 0.65 * share)), 8, 90) : 0,
      festival: alive && (st.living ?? 0) >= 70 && this.sh.plaza !== undefined,
      cleanup: alive && ['recycling', 'reclaim', 'wastewater', 'oceanclean'].some(has),
      recycling: alive && has('recycling'),
      evs: has('evs'), transit: has('transit'), port: alive && has('roads') && this.sh.slots?.port !== undefined,
    };
    // repaint the existing fleet when the island goes electric
    for (const c of this.cars) if (c.kind === 'car' && this.want.evs) { c.kind = 'ev'; c.col = pick(this.rnd, EV_COLOURS); }
    this.crowd = this.want.festival ? this.crowd.length ? this.crowd : this.makeCrowd() : [];
    if (this.want.cleanup && !this.crew.length) for (let n = 0; n < 3; n++) this.crew.push(this.walker(true));
    if (!this.want.cleanup) this.crew = [];
  }

  /** Something was just built: scaffolding and a crane over its site for a while. */
  build(u) {
    const S = this.sh.slots || {}, sh = this.sh;
    const site = { schools: S.school, colleges: S.colleges, university: S.university, clinics: S.clinics, hospitals: S.hospitals, cleanwater: S.cleanwater,
      roads: S.port, hydro: S.dam, watertreat: S.watertreat, recycling: S.recycling, wastewater: S.filters, nuclear: S.nuclear, solar: sh.solar?.[0],
      scrubbers: S.coalplant, oceanclean: S.port, transit: sh.plaza, evs: sh.plaza, forests: sh.rural?.[0], reclaim: sh.industry, regen: sh.farmHubs?.[0],
      wetlands: sh.lowCoast?.[0] }[u];
    if (site === undefined) return;
    this.cranes = this.cranes.filter(c => c.k !== site);
    this.cranes.push({ k: site, t0: this.t, life: 40, a: this.rnd() * 6.28 });
  }

  /** Litter was cleared from these tiles: a sparkle where each pile was. */
  cleared(tiles) {
    for (const k of tiles.slice(0, 16)) this.fx.push({ kind: 'sparkle', i: k % this.N, j: (k / this.N) | 0, t: -this.rnd() * 0.6, max: 1.6 });
  }

  // ---------- agents ----------
  spawnCar() {
    const w = this.want, r = this.rnd(), kind = this.cars.filter(c => c.kind === 'recycle').length < (w.recycling ? 2 : 0) ? 'recycle'
      : r < 0.18 ? 'truck' : r < 0.28 ? 'farm' : w.transit && r < 0.42 ? 'bus' : w.evs ? 'ev' : 'car';
    const col = kind === 'ev' ? pick(this.rnd, EV_COLOURS) : kind === 'car' ? pick(this.rnd, CAR_COLOURS)
      : kind === 'bus' ? (w.evs ? '#4fb8a8' : '#e8b83c') : kind === 'truck' ? '#d9822b' : kind === 'farm' ? '#6f9a3e' : '#3f9a5a';
    const roads = this.sh.roads, a = roads[(this.rnd() * roads.length) | 0];
    const c = { kind, col, a, b: -1, u: 0, wait: this.rnd() * 2, goal: -1, from: -1, speed: KINDS[kind].speed * (0.85 + this.rnd() * 0.3), hop: 0, honk: 0, ph: this.rnd() * 6 };
    this.route(c);
    return c;
  }
  /** Where a vehicle goes next, by what it is: lorries between the works and the harbour, farm trucks between farms and towns… */
  route(c) {
    const H = this.hubs, of = kind => H.map((h, n) => h.kind === kind ? n : -1).filter(n => n >= 0);
    const at = c.goal, here = at >= 0 ? H[at].kind : null;
    const choose = list => { const l = list.filter(n => n !== at); return l.length ? l[(this.rnd() * l.length) | 0] : (this.rnd() * H.length) | 0; };
    const towns = of('town');
    c.goal = c.kind === 'truck' ? choose(here === 'industry' ? of('port') : of('industry'))
      : c.kind === 'farm' ? choose(here === 'farm' ? towns : of('farm'))
      : c.kind === 'recycle' ? choose(here === 'town' ? of('industry') : towns)
      : c.kind === 'bus' ? choose([...towns, ...of('port')])
      : choose(H.map((_, n) => n));
    if (c.goal < 0 || this.next[c.goal][c.a] === -2) { c.goal = (this.rnd() * H.length) | 0; }
    c.b = this.next[c.goal][c.a];
    if (c.b === -2) { c.a = H[c.goal].road; c.b = -1; }        // not joined up: start it at the hub
    c.u = 0;
  }
  stepCar(c, dt) {
    c.hop = Math.max(0, c.hop - dt); c.honk = Math.max(0, c.honk - dt);
    if (c.wait > 0) { c.wait -= dt; if (c.wait <= 0) this.route(c); return; }
    if (c.b < 0) { c.wait = 0.8 + this.rnd() * 2.2; return; }   // arrived: pause at the hub
    c.u += c.speed * dt;
    while (c.u >= 1) {
      c.u -= 1; c.a = c.b; c.b = this.next[c.goal][c.a];
      if (c.b < 0) { c.u = 0; c.wait = 0.8 + this.rnd() * 2.2; break; }
    }
  }

  walker(crew = false) {
    const W = this.walkTiles, a = W.length ? W[(this.rnd() * W.length) | 0] : this.sh.roads[0];
    return { a, b: a, u: 1, fi: crew ? a % this.N : undefined, fj: crew ? (a / this.N) | 0 : undefined, side: this.rnd() < 0.5 ? -1 : 1, speed: 0.22 + this.rnd() * 0.18, col: crew ? '#f08a24' : pick(this.rnd, SHIRTS), skin: pick(this.rnd, SKIN),
      ph: this.rnd() * 6, idle: 0, hop: 0, crew, task: 0, ti: 0, tj: 0 };
  }
  stepWalker(p, dt) {
    p.hop = Math.max(0, p.hop - dt);
    if (p.idle > 0) { p.idle -= dt; return; }
    if (p.crew) {
      // a clean-up crew walks straight to the next pile of litter and spends a while picking it up
      const L = this.v.litterTiles || [];
      if (p.task <= 0) {
        const k = L.length ? L[(this.rnd() * L.length) | 0] : this.walkTiles[(this.rnd() * this.walkTiles.length) | 0];
        if (k === undefined) return;
        p.ti = k % this.N + (this.rnd() - 0.5) * 0.6; p.tj = ((k / this.N) | 0) + (this.rnd() - 0.5) * 0.6; p.task = 1;
        if (p.fi === undefined) { p.fi = p.ti + 1.5; p.fj = p.tj; }
      }
      const di = p.ti - p.fi, dj = p.tj - p.fj, d = Math.hypot(di, dj);
      if (d < 0.05) { p.idle = 2 + this.rnd() * 2; p.task = 0; p.picking = 1; return; }
      p.picking = 0;
      const s = Math.min(d, p.speed * dt); p.fi += di / d * s; p.fj += dj / d * s; p.dir = [di / d, dj / d];
      return;
    }
    p.u += p.speed * dt;
    if (p.u >= 1) {
      p.u = 0;
      const from = p.a; p.a = p.b;
      const opts = (this.walk.get(p.a) || []).filter(n => n !== from);
      const all = this.walk.get(p.a) || [];
      p.b = opts.length ? opts[(this.rnd() * opts.length) | 0] : all.length ? all[0] : p.a;
      if (this.rnd() < 0.12) p.idle = 0.8 + this.rnd() * 2.5;
    }
  }
  makeCrowd() {
    const k = this.sh.plaza, N = this.N, out = [];
    for (let n = 0; n < 16; n++) {
      const a = n / 16 * 6.283 + this.rnd() * 0.3, r = 0.3 + this.rnd() * 0.16;
      out.push({ i: k % N + Math.cos(a) * r, j: ((k / N) | 0) + Math.sin(a) * r, col: pick(this.rnd, SHIRTS), skin: pick(this.rnd, SKIN), ph: this.rnd() * 6, hop: 0 });
    }
    return out;
  }

  // ---------- where things are ----------
  /** Ground height (in levels) under a point in tile coordinates. */
  hAt(fi, fj) { const N = this.N, i = clamp(Math.round(fi), 0, N - 1), j = clamp(Math.round(fj), 0, N - 1); return this.sh.height[j * N + i]; }
  /** Screen point (view px) for tile coordinates (fi, fj), `lift` px above ground at height h. */
  S(fi, fj, h, lift = 0) { const p = this.v.tileXY(fi, fj); return [p.x, p.y - 2 - h * HZ - lift]; }
  carAt(c) {
    const N = this.N, ia = c.a % N, ja = (c.a / N) | 0;
    if (c.b < 0) return { fi: ia, fj: ja, di: c.di ?? 1, dj: c.dj ?? 0, h: this.sh.height[c.a] };
    const ib = c.b % N, jb = (c.b / N) | 0, di = ib - ia, dj = jb - ja;
    c.di = di; c.dj = dj;
    // keep to the left-hand lane of the way it's going, so traffic passes both ways
    const lane = 0.1;
    return { fi: ia + di * c.u - dj * lane, fj: ja + dj * c.u + di * lane, di, dj, h: this.sh.height[c.a] + (this.sh.height[c.b] - this.sh.height[c.a]) * c.u };
  }
  walkerAt(p) {
    if (p.crew) return { fi: p.fi ?? 0, fj: p.fj ?? 0, h: this.hAt(p.fi ?? 0, p.fj ?? 0) };
    const N = this.N, ia = p.a % N, ja = (p.a / N) | 0, ib = p.b % N, jb = (p.b / N) | 0, di = ib - ia, dj = jb - ja;
    const off = 0.27 * p.side;
    return { fi: ia + di * p.u - dj * off, fj: ja + dj * p.u + di * off, h: this.sh.height[p.a] + (this.sh.height[p.b] - this.sh.height[p.a]) * p.u };
  }

  // ---------- drawing ----------
  /** Cargo ships, under everything on land: drawn with the other boats. */
  drawSea(g, dt, V) {
    const v = this.v, ts = v.tileSize();
    // the small boats answer a click with a ripple, and glow while the pointer is on them
    for (const b of v.amb?.boats || []) {
      const p = v.tileXY(b.i, b.j);
      if (b.ripple > 0) { b.ripple -= dt; ripples(g, p.x, p.y, ts, 1 - b.ripple / 1.4); }
      if (b.toot > 0) { b.toot -= dt; bubble(g, p.x, p.y - 12 - (1.2 - b.toot) * 4, 'toot!', clamp(b.toot / 0.3, 0, 1)); g.globalAlpha = 1; }
      if (this.hover?.ref === b) ring(g, p.x, p.y, ts * 0.45, this.t);
    }
    if (!this.want?.port) return;
    const sh = this.sh, N = this.N;
    if (!this.ship) {
      // from the harbour straight out to sea, away from the middle of the island
      const k = sh.slots.port, i = k % N, j = (k / N) | 0;
      let best = null;
      for (const [di, dj] of DIRS) { const a = i + di, b = j + dj, n = b * N + a; if (a >= 0 && b >= 0 && a < N && b < N && !sh.anyLand[n] && (!best || sh.toLand[n] < best.d)) best = { a, b, d: sh.toLand[n], di, dj }; }
      if (!best) { this.want.port = false; return; }
      let ox = i - sh.ci, oy = j - sh.cj; const L = Math.hypot(ox, oy) || 1; ox /= L; oy /= L;
      const dock = [best.a + best.di * 0.5, best.b + best.dj * 0.5], far = [dock[0] + ox * 15, dock[1] + oy * 15];
      // only sail lanes that stay off the land
      const clear = [0.25, 0.5, 0.75, 1].every(f => { const a = Math.round(dock[0] + (far[0] - dock[0]) * f), b = Math.round(dock[1] + (far[1] - dock[1]) * f); return a < 0 || b < 0 || a >= N || b >= N || !sh.anyLand[b * N + a]; });
      this.ship = { dock, far: clear ? far : [dock[0] + best.di * 15, dock[1] + best.dj * 15], f: 0.6, dir: -1, wait: 0, trail: [], tt: 0, col: pick(this.rnd, ['#2f5d8a', '#8a2f2f', '#2f6a4a']) };
    }
    const s = this.ship;
    if (dt) {
      if (s.wait > 0) s.wait -= dt;
      else { s.f += s.dir * dt * 0.05; if (s.f <= 0) { s.f = 0; s.dir = 1; s.wait = 7; } if (s.f >= 1) { s.f = 1; s.dir = -1; s.wait = 5; } }
      if ((s.tt += dt) > 0.3 && s.wait <= 0) { s.tt = 0; s.trail.unshift(this.shipPos().slice(0, 2)); if (s.trail.length > 10) s.trail.pop(); }
    }
    const [fi, fj, a] = this.shipPos(), p = v.tileXY(fi, fj);
    if (p.x < V.x - 80 || p.x > V.x + V.w + 80 || p.y < V.y - 80 || p.y > V.y + V.h + 80) return;
    let prev = p;
    s.trail.forEach((q, n) => { const r = v.tileXY(q[0], q[1]); g.strokeStyle = `rgba(245,250,250,${0.35 * (1 - n / s.trail.length)})`; g.lineWidth = ts * (0.14 + n * 0.03); g.beginPath(); g.moveTo(prev.x, prev.y); g.lineTo(r.x, r.y); g.stroke(); prev = r; });
    const [ax, ay, bx, by] = v.tileAxes(), bob = Math.sin(this.t * 1.4) * 0.3;
    g.save(); g.transform(ax, ay, bx, by, p.x, p.y + bob); g.rotate(a);
    g.fillStyle = 'rgba(0,0,0,.2)'; shipHull(g, 0.06, 0.05);
    g.fillStyle = s.col; shipHull(g, 0, 0);
    g.fillStyle = '#d8d2c4'; g.fillRect(-0.5, -0.1, 0.9, 0.2);
    // containers, in rows
    const C = ['#d8473a', '#e8c45a', '#3f7fc0', '#6aa86a', '#e88a4a'];
    for (let n = 0; n < 6; n++) for (let m = 0; m < 2; m++) { g.fillStyle = C[(n * 2 + m + 3) % C.length]; g.fillRect(-0.32 + n * 0.11, -0.095 + m * 0.1, 0.1, 0.09); }
    g.fillStyle = '#f2efe6'; g.fillRect(-0.5, -0.09, 0.13, 0.18);
    g.restore();
    if (this.hover?.ref === s) ring(g, p.x, p.y, ts * 0.9, this.t);
    if (s.ripple > 0) { s.ripple -= dt; ripples(g, p.x, p.y, ts, 1 - s.ripple / 1.4); }
    if (s.toot > 0) { s.toot -= dt; bubble(g, p.x, p.y - 16 - (1.2 - s.toot) * 4, 'honk!', clamp(s.toot / 0.3, 0, 1)); g.globalAlpha = 1; }
  }
  shipPos() {
    const s = this.ship, e = s.f * s.f * (3 - 2 * s.f);
    const fi = s.dock[0] + (s.far[0] - s.dock[0]) * e, fj = s.dock[1] + (s.far[1] - s.dock[1]) * e;
    const a = Math.atan2((s.far[1] - s.dock[1]) * s.dir, (s.far[0] - s.dock[0]) * s.dir);
    return [fi, fj, a];
  }

  /** Everything on land: traffic, people, props and events, painted back to front with the buildings in front of them. */
  draw(g, dt, V) {
    const st = this.st; if (!st || !this.want) return;
    this.t += dt;
    const z = this.v.zoom(), u = this.v.cssPx();
    const aCar = smooth(...LOD.vehicles, z), aPpl = smooth(...LOD.people, z);
    // keep the numbers where they should be, one at a time
    if (this.cars.length < this.want.cars && this.hubs.length > 1) this.cars.push(this.spawnCar());
    else if (this.cars.length > this.want.cars) this.cars.pop();
    if (this.people.length < this.want.people) this.people.push(this.walker());
    else if (this.people.length > this.want.people) this.people.pop();
    const pad = 40, inView = (x, y) => x > V.x - pad && x < V.x + V.w + pad && y > V.y - pad && y < V.y + V.h + pad;
    const items = [], near = new Set(), N = this.N;
    const occl = (fi, fj) => {
      const i = Math.round(fi), j = Math.round(fj);
      for (let di = 0; di <= 2; di++) for (let dj = 0; dj <= 2; dj++) if (di || dj) { const a = i + di, b = j + dj; if (a < N && b < N) near.add(b * N + a); }
    };

    // vehicles: always moving, drawn from mid zoom
    for (const c of this.cars) {
      if (dt) this.stepCar(c, dt);
      if (aCar <= 0.01) continue;
      const q = this.carAt(c), [x, y] = this.S(q.fi, q.fj, q.h);
      if (!inView(x, y)) continue;
      items.push([q.fi + q.fj, () => this.drawCar(g, c, q, aCar, aPpl)]);
      occl(q.fi, q.fj);
    }
    // people: moved and drawn only up close, and only where you are looking
    if (aPpl > 0.01) {
      for (const p of [...this.people, ...this.crew]) {
        const q = this.walkerAt(p), [x, y] = this.S(q.fi, q.fj, q.h);
        if (!inView(x, y)) continue;
        if (dt) this.stepWalker(p, dt);
        items.push([q.fi + q.fj, () => this.drawPerson(g, p, q, aPpl)]);
        occl(q.fi, q.fj);
      }
      for (const p of this.crowd) {
        const [x, y] = this.S(p.i, p.j, this.hAt(p.i, p.j));
        if (!inView(x, y)) continue;
        items.push([p.i + p.j, () => this.drawPerson(g, p, { fi: p.i, fj: p.j, h: this.hAt(p.i, p.j) }, aPpl, true)]);
      }
      for (const L of this.lights) {
        const h = this.sh.height[L.k], [x, y] = this.S(L.i, L.j, h);
        if (inView(x, y)) items.push([L.i + L.j, () => this.drawLight(g, L, h, aPpl)]);
      }
      for (const P of this.parked) {
        const N2 = this.N, i = P.k % N2, j = (P.k / N2) | 0, [ai, aj] = P.along, h = this.sh.height[P.k];
        const fi = i + aj * 0.3 * P.side, fj = j + ai * 0.3 * P.side, [x, y] = this.S(fi, fj, h);
        if (inView(x, y)) items.push([fi + fj, () => { g.globalAlpha = aPpl; vehicle(g, this, fi, fj, h, ai, aj, 'car', P.col, 0); g.globalAlpha = 1; }]);
      }
    }
    // building sites: scaffolding and a turning crane, seen from any distance
    this.cranes = this.cranes.filter(c => this.t - c.t0 < c.life);
    for (const c of this.cranes) {
      const i = c.k % N, j = (c.k / N) | 0, h = this.sh.height[c.k], [x, y] = this.S(i, j, h);
      if (inView(x, y - 40)) items.push([i + j + 0.6, () => this.drawCrane(g, c, i, j, h)]);
    }
    // the buildings just in front of anything that moves are painted again over it, so a lorry goes behind a house
    for (const k of near) if (this.v.objAt?.has(k) && !FLAT.has(this.v.objAt.get(k))) items.push([(k % N) + ((k / N) | 0), () => this.v.redrawPiece(g, k)]);
    items.sort((a, b) => a[0] - b[0]);
    for (const [, f] of items) f();
    this.drawFestival(g, dt, V, z, aPpl);
    this.drawFx(g, dt);
    const hv = this.hover;
    if (hv?.kind === 'vehicle') { const q = this.carAt(hv.ref), [x, y] = this.S(q.fi, q.fj, q.h); ring(g, x, y, 0.5 * this.v.tileSize(), this.t); }
    else if (hv?.kind === 'place') { const [x, y] = this.S(hv.i, hv.j, hv.h); ring(g, x, y, 1.4 * this.v.tileSize(), this.t); }
  }

  drawCar(g, c, q, a, aPpl) {
    g.globalAlpha = a;
    const lift = c.hop > 0 ? Math.sin(c.hop / 0.5 * Math.PI) * 3 : 0;
    vehicle(g, this, q.fi, q.fj, q.h, q.di, q.dj, c.kind, c.col, lift);
    // fuel engines leave a faint puff when you are close; electric ones don't
    if (aPpl > 0.3 && c.wait <= 0 && (c.kind === 'car' || c.kind === 'truck' || c.kind === 'farm' || (c.kind === 'bus' && !this.want.evs)) && this.rnd() < 0.05) {
      this.fx.push({ kind: 'puff', i: q.fi - q.di * 0.22, j: q.fj - q.dj * 0.22, h: q.h, t: 0, max: 1.1 });
    }
    if (c.honk > 0) {
      const [x, y] = this.S(q.fi, q.fj, q.h, 10 + (1.2 - c.honk) * 4);
      bubble(g, x, y, c.kind === 'bus' ? 'ding!' : 'beep!', clamp(c.honk / 0.3, 0, 1));
    }
    g.globalAlpha = 1;
  }

  drawPerson(g, p, q, a, dancing = false) {
    const [x, y] = this.S(q.fi, q.fj, q.h);
    const walk = !dancing && p.idle <= 0 && !p.picking;
    const bob = dancing ? Math.abs(Math.sin(this.t * 6 + p.ph)) * 1.4 : walk ? Math.abs(Math.sin(this.t * 9 + p.ph)) * 0.35 : 0;
    const hop = p.hop > 0 ? Math.sin(p.hop / 0.45 * Math.PI) * 2.4 : 0;
    const bend = p.crew && p.idle > 0 ? 1.1 : 0;
    g.globalAlpha = a;
    g.fillStyle = 'rgba(0,0,0,.22)'; g.beginPath(); g.ellipse(x + 0.5, y + 0.2, 1.3, 0.6, 0, 0, Math.PI * 2); g.fill();
    const yb = y - bob - hop;
    // legs, then a body in the shirt colour, then the head
    g.fillStyle = '#3a3e46'; g.fillRect(x - 0.7, yb - 1.7, 0.55, 1.7); g.fillRect(x + 0.15, yb - 1.7, 0.55, 1.7);
    g.fillStyle = p.col; g.fillRect(x - 0.85 + bend * 0.4, yb - 3.6 + bend, 1.7, 2);
    if (p.crew) { g.fillStyle = '#f4e04a'; g.fillRect(x - 0.85 + bend * 0.4, yb - 2.7 + bend, 1.7, 0.35); }
    g.fillStyle = p.skin; g.beginPath(); g.arc(x + bend * 0.7, yb - 4.3 + bend * 1.2, 0.75, 0, Math.PI * 2); g.fill();
    if (dancing) { g.strokeStyle = p.skin; g.lineWidth = 0.4; const w = Math.sin(this.t * 6 + p.ph) * 0.8; g.beginPath(); g.moveTo(x - 0.8, yb - 3.3); g.lineTo(x - 1.6, yb - 4.6 - w); g.moveTo(x + 0.8, yb - 3.3); g.lineTo(x + 1.6, yb - 4.6 + w); g.stroke(); }
    g.globalAlpha = 1;
  }

  drawLight(g, L, h, a) {
    const [x, y] = this.S(L.i, L.j, h);
    g.globalAlpha = a;
    // the rendered lamp post when the sheets are in; the drawn one until then
    if (this.v.spriteAt(g, 'lamp', x, y, this.v.objLook || 'good')) { g.globalAlpha = 1; return; }
    g.fillStyle = 'rgba(0,0,0,.18)'; g.beginPath(); g.ellipse(x + 2, y + 0.4, 2.6, 0.5, 0.2, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#4a4e54'; g.lineWidth = 0.45; g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - 7.5); g.lineTo(x + 1.4, y - 8); g.stroke();
    g.fillStyle = this.st.living >= 40 ? '#fff4c8' : '#c8c0a8'; g.fillRect(x + 0.9, y - 8.2, 1.2, 0.6);
    g.globalAlpha = 1;
  }

  drawCrane(g, c, i, j, h) {
    const age = this.t - c.t0, rise = smooth(0, 1.2, age), fade = 1 - smooth(c.life - 2, c.life, age);
    if (fade <= 0) return;
    g.globalAlpha = fade;
    const [x, y] = this.S(i, j, h);
    // scaffolding: a frame of poles and boards round the site
    const T = (fi, fj, lift) => this.S(i + fi, j + fj, h, lift);
    g.strokeStyle = 'rgba(214, 168, 72, .9)'; g.lineWidth = 0.5;
    const ring4 = lift => [T(-0.42, -0.42, lift), T(0.42, -0.42, lift), T(0.42, 0.42, lift), T(-0.42, 0.42, lift)];
    const H = 14 * rise;
    g.beginPath();
    for (const lift of [0, H * 0.5, H]) { const r = ring4(lift); g.moveTo(...r[0]); for (const p of [...r.slice(1), r[0]]) g.lineTo(...p); }
    for (const [a, b] of [[-0.42, -0.42], [0.42, -0.42], [0.42, 0.42], [-0.42, 0.42]]) { g.moveTo(...T(a, b, 0)); g.lineTo(...T(a, b, H)); }
    g.stroke();
    // the crane: a lattice mast, a jib that slowly swings, and a hook on a cable
    const mx = x + 9, my = y - 2, M = 46 * rise;
    g.strokeStyle = '#e8b83c'; g.lineWidth = 1.1; g.beginPath(); g.moveTo(mx - 1, my); g.lineTo(mx - 1, my - M); g.moveTo(mx + 1, my); g.lineTo(mx + 1, my - M); g.stroke();
    g.lineWidth = 0.4; g.beginPath(); for (let n = 0; n < M - 3; n += 3) { g.moveTo(mx - 1, my - n); g.lineTo(mx + 1, my - n - 3); } g.stroke();
    const a = c.a + Math.sin(this.t * 0.35 + c.a) * 0.9, jx = Math.cos(a) * 30, jy = Math.sin(a) * 15;
    g.lineWidth = 1; g.beginPath(); g.moveTo(mx - jx * 0.3, my - M - jy * 0.3); g.lineTo(mx + jx, my - M + jy); g.stroke();
    g.fillStyle = '#6a6e74'; g.fillRect(mx - jx * 0.3 - 1.5, my - M - jy * 0.3 - 1, 3, 2.4);
    g.fillStyle = '#e8b83c'; g.fillRect(mx - 1.6, my - M - 2.4, 3.2, 2.6);
    const hx = mx + jx * 0.7, hy = my - M + jy * 0.7, drop = 18 + Math.sin(this.t * 0.8 + c.a) * 6;
    g.strokeStyle = '#2e3034'; g.lineWidth = 0.3; g.beginPath(); g.moveTo(hx, hy); g.lineTo(hx, hy + drop); g.stroke();
    g.fillStyle = '#c8574a'; g.fillRect(hx - 1.6, hy + drop, 3.2, 2);
    g.globalAlpha = 1;
  }

  drawFestival(g, dt, V, z, aPpl) {
    if (!this.want.festival) return;
    const k = this.sh.plaza, N = this.N, i = k % N, j = (k / N) | 0, h = this.sh.height[k];
    // bunting over the square, up close
    if (aPpl > 0.01) {
      g.globalAlpha = aPpl;
      const P = [this.S(i - 0.48, j - 0.48, h, 9), this.S(i + 0.48, j + 0.48, h, 9), this.S(i + 0.48, j - 0.48, h, 9), this.S(i - 0.48, j + 0.48, h, 9)];
      for (const [a, b] of [[P[0], P[1]], [P[2], P[3]]]) {
        g.strokeStyle = 'rgba(60,60,60,.6)'; g.lineWidth = 0.25; g.beginPath(); g.moveTo(...a); g.quadraticCurveTo((a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 3, ...b); g.stroke();
        for (let n = 1; n < 10; n++) {
          const f = n / 10, x = a[0] + (b[0] - a[0]) * f, y = a[1] + (b[1] - a[1]) * f + Math.sin(f * Math.PI) * 3;
          g.fillStyle = PARTY[n % PARTY.length]; g.beginPath(); g.moveTo(x - 0.8, y); g.lineTo(x + 0.8, y); g.lineTo(x, y + 1.6); g.closePath(); g.fill();
        }
      }
      if (dt && this.rnd() < dt * 8) this.fx.push({ kind: 'confetti', i: i + (this.rnd() - 0.5) * 0.8, j: j + (this.rnd() - 0.5) * 0.8, h, lift: 12 + this.rnd() * 6, col: pick(this.rnd, PARTY), t: 0, max: 1.6, vx: (this.rnd() - 0.5) * 4 });
      g.globalAlpha = 1;
    }
    // from far out, now and then a firework over the capital
    if (dt && z < LOD.people[0] && this.rnd() < dt * 0.35) this.fx.push({ kind: 'firework', i: i + (this.rnd() - 0.5) * 3, j: j + (this.rnd() - 0.5) * 3, h, lift: 50 + this.rnd() * 25, col: pick(this.rnd, PARTY), t: 0, max: 1.4 });
  }

  drawFx(g, dt) {
    this.fx = this.fx.filter(f => (f.t += dt) < f.max);
    for (const f of this.fx) {
      if (f.t < 0) continue;
      const u = f.t / f.max;
      if (f.kind === 'puff') {
        const [x, y] = this.S(f.i, f.j, f.h, 1.5 + u * 4);
        g.fillStyle = `rgba(150,146,140,${0.35 * (1 - u)})`; g.beginPath(); g.arc(x, y, 0.8 + u * 1.8, 0, Math.PI * 2); g.fill();
      } else if (f.kind === 'sparkle') {
        const [x, y] = this.S(f.i, f.j, this.hAt(f.i, f.j), 3 + u * 6), r = 2 + u * 5, a = Math.sin(u * Math.PI);
        g.strokeStyle = `rgba(255, 250, 210, ${a})`; g.lineWidth = 0.7;
        g.beginPath(); g.moveTo(x - r, y); g.lineTo(x + r, y); g.moveTo(x, y - r); g.lineTo(x, y + r); g.stroke();
        g.fillStyle = `rgba(255,255,255,${a})`; g.beginPath(); g.arc(x, y, 0.9, 0, Math.PI * 2); g.fill();
      } else if (f.kind === 'confetti') {
        const [x, y] = this.S(f.i, f.j, f.h, f.lift * (1 - u));
        g.fillStyle = f.col; g.globalAlpha = 1 - u * u; g.fillRect(x + f.vx * u + Math.sin(f.t * 9) * 0.8, y, 0.8, 0.5); g.globalAlpha = 1;
      } else if (f.kind === 'firework') {
        const [x, y] = this.S(f.i, f.j, f.h, f.lift), r = 4 + u * 14, a = 1 - u;
        g.strokeStyle = f.col; g.globalAlpha = a; g.lineWidth = 0.9; g.beginPath();
        for (let n = 0; n < 12; n++) { const an = n / 12 * 6.283; g.moveTo(x + Math.cos(an) * r * 0.55, y + Math.sin(an) * r * 0.55 + u * 4); g.lineTo(x + Math.cos(an) * r, y + Math.sin(an) * r + u * 6); }
        g.stroke(); g.globalAlpha = 1;
      } else if (f.kind === 'pulse') {
        const [x, y] = this.S(f.i, f.j, f.h);
        g.strokeStyle = `rgba(255, 226, 150, ${1 - u})`; g.lineWidth = 1.2; g.beginPath(); g.ellipse(x, y, 6 + u * 40, (6 + u * 40) / 2, 0, 0, Math.PI * 2); g.stroke();
      }
    }
  }

  /** District names over the island, from far out; they fade as you go in. Screen space. */
  drawLabels(g, clear) {
    const a = 1 - smooth(...LOD.labels, this.v.zoom());
    if (a <= 0.01) return;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const placed = [];
    // plain names over the land, no badges: towns brighter and larger than farms and works,
    // with a soft dark halo so they read on any ground. Where two would touch, the later waits.
    for (const hb of [...this.hubs].sort((a, b) => (a.kind === 'town' ? 0 : 1) - (b.kind === 'town' ? 0 : 1))) {
      const N = this.N, i = hb.k % N, j = (hb.k / N) | 0, p = this.v.tileXY(i, j);
      let [x, y] = this.v.worldToScreen(p.x, p.y - 2 - this.sh.height[hb.k] * HZ - 26);
      if (clear && (x < clear.l || y < clear.t || x > this.v.cssW() - clear.r || y > this.v.cssH() - clear.b)) continue;
      const town = hb.kind === 'town', text = hb.name.replace(/^./, c => c.toUpperCase());
      g.font = town ? '600 13px "Inter", system-ui, sans-serif' : '500 11.5px "Inter", system-ui, sans-serif';
      const w = g.measureText(text).width + 10;
      x = clamp(x, w / 2 + 8, this.v.cssW() - (clear?.r ?? 0) - w / 2 - 8);       // a name near the edge stays whole
      if (placed.some(r => Math.abs(r.x - x) < (r.w + w) / 2 + 8 && Math.abs(r.y - y) < 20)) continue;
      placed.push({ x, y, w });
      g.globalAlpha = a * (town ? 1 : 0.82);
      g.lineJoin = 'round'; g.lineWidth = 3; g.strokeStyle = 'rgba(8, 16, 18, .42)'; g.strokeText(text, x, y);
      g.shadowColor = 'rgba(0, 0, 0, .5)'; g.shadowBlur = 6;
      g.fillStyle = town ? '#fff6e2' : '#e2ece6'; g.fillText(text, x, y);
      g.shadowBlur = 0;
    }
    if ('letterSpacing' in g) g.letterSpacing = '0px';
    g.globalAlpha = 1;
  }

  // ---------- pointer ----------
  /** What is under a view point (wx, wy): a vehicle, a boat or ship, or the district. `tol` is in view px. */
  pick(wx, wy, tol) {
    const z = this.v.zoom(), N = this.N;
    if (smooth(...LOD.vehicles, z) > 0.3) {
      let best = null, bd = tol;
      for (const c of this.cars) { const q = this.carAt(c), [x, y] = this.S(q.fi, q.fj, q.h, 1.5), d = Math.hypot(x - wx, y - wy); if (d < bd) { bd = d; best = { c, q }; } }
      if (best) {
        const { c, q } = best, H = this.hubs[c.goal];
        return { kind: 'vehicle', ref: c, label: KINDS[c.kind].name + (c.b < 0 ? (H ? ' · stopped at ' + H.name : '') : H ? ' → ' + H.name : ''), i: q.fi, j: q.fj, h: q.h };
      }
    }
    if (this.ship && this.want?.port) {
      const [fi, fj] = this.shipPos(), p = this.v.tileXY(fi, fj);
      if (Math.hypot(p.x - wx, p.y - wy) < tol + this.v.tileSize() * 0.6) return { kind: 'ship', ref: this.ship, label: this.ship.wait > 0 && this.ship.f < 0.05 ? 'Cargo ship · unloading' : 'Cargo ship' };
    }
    for (const b of this.v.amb?.boats || []) {
      const p = this.v.tileXY(b.i, b.j);
      if (Math.hypot(p.x - wx, p.y - wy) < tol + 3) return { kind: 'boat', ref: b, label: b.clean ? 'Clean-up boat' : b.sail ? 'Sailing boat' : 'Fishing boat' };
    }
    const k = this.v.tileAt(wx, wy);
    if (k < 0 || !this.sh.land[k]) return null;
    const d = this.sh.district[k];
    // the district's hub: the nearest of that kind
    const kind = ['town', 'town', 'port', 'industry', 'energy', 'farm'][d];
    let hb = null, hd = Infinity;
    for (const h of this.hubs) if (h.kind === kind) { const dd = Math.hypot(h.k % N - k % N, ((h.k / N) | 0) - ((k / N) | 0)); if (dd < hd) { hd = dd; hb = h; } }
    if (!hb) return null;
    const what = this.v.objAt?.get(k), detail = PLACE[what] ? ' · ' + PLACE[what] : '';
    return { kind: 'place', label: hb.name + detail, i: hb.k % N, j: (hb.k / N) | 0, h: this.sh.height[hb.k], hub: hb };
  }
  /** A click: vehicles honk and hop, boats toot and ripple, a district pulses and its people jump. */
  poke(hit) {
    if (!hit) return;
    if (hit.kind === 'vehicle') { hit.ref.honk = 1.2; hit.ref.hop = 0.5; }
    else if (hit.kind === 'ship' || hit.kind === 'boat') { hit.ref.ripple = 1.4; hit.ref.toot = 1.2; }
    else if (hit.kind === 'place') {
      this.fx.push({ kind: 'pulse', i: hit.i, j: hit.j, h: hit.h, t: 0, max: 1.1 });
      for (const p of [...this.people, ...this.crowd]) { const q = p.i !== undefined ? { fi: p.i, fj: p.j } : this.walkerAt(p); if (Math.hypot(q.fi - hit.i, q.fj - hit.j) < 6) p.hop = 0.45 + this.rnd() * 0.2; }
    }
  }
}

const FLAT = new Set(['field', 'plaza', 'mine-coal', 'mine-copper']);
const PLACE = { house: 'homes', hut: 'homes', tower: 'flats', school: 'school', colleges: 'college', university: 'university', clinics: 'clinic', hospitals: 'hospital',
  cleanwater: 'water tower', port: 'docks', dam: 'hydro dam', tanks: 'water treatment', filters: 'wastewater beds', nuclear: 'nuclear plant', solar: 'solar farm',
  turbine: 'wind turbine', coalplant: 'power station', recycling: 'recycling yard', 'mine-coal': 'coal mine', 'mine-copper': 'copper mine', 'mine-oil': 'oil well',
  field: 'fields', tree: 'woods', plaza: 'town square', park: 'park' };

function hash(k, s) { let h = Math.imul(k, 374761393) + Math.imul(s, 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
function pick(rnd, list) { return list[(rnd() * list.length) | 0]; }
function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
function shipHull(g, dx, dy) { g.beginPath(); g.moveTo(0.62 + dx, dy); g.lineTo(0.42 + dx, -0.16 + dy); g.lineTo(-0.58 + dx, -0.15 + dy); g.lineTo(-0.6 + dx, 0.15 + dy); g.lineTo(0.42 + dx, 0.16 + dy); g.closePath(); g.fill(); }
/** A soft pulsing ring round what the pointer is on. */
function ring(g, x, y, r, t) {
  const a = 0.55 + 0.3 * Math.sin(t * 5);
  g.strokeStyle = `rgba(255, 236, 170, ${a})`; g.lineWidth = Math.max(0.8, r * 0.06);
  g.beginPath(); g.ellipse(x, y, r * (1 + 0.06 * Math.sin(t * 5)), r * 0.5 * (1 + 0.06 * Math.sin(t * 5)), 0, 0, Math.PI * 2); g.stroke();
}
function ripples(g, x, y, ts, u) {
  for (let n = 0; n < 3; n++) { const f = clamp(u * 1.4 - n * 0.2, 0, 1); if (f <= 0 || f >= 1) continue; g.strokeStyle = `rgba(240, 250, 250, ${0.7 * (1 - f)})`; g.lineWidth = 0.8; g.beginPath(); g.ellipse(x, y, ts * (0.4 + f * 1.4), ts * (0.2 + f * 0.7), 0, 0, Math.PI * 2); g.stroke(); }
}
function bubble(g, x, y, text, a) {
  g.globalAlpha *= a;
  g.font = '700 5px "Inter", system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  const w = g.measureText(text).width + 4;
  g.fillStyle = 'rgba(255,255,255,.92)'; roundRect(g, x - w / 2, y - 3.5, w, 7, 3); g.fill();
  g.fillStyle = '#20262a'; g.fillText(text, x, y + 0.2);
}

/**
 * A vehicle as a small box (or two) on the ground at tile point (fi, fj), facing (di, dj).
 * Faces that look toward the viewer are shaded like the land's cliffs: lit on the left, darker on the right.
 */
export function vehicle(g, life, fi, fj, h, di, dj, kind, col, lift) {
  const K = KINDS[kind] || KINDS.car, L = K.len, W = K.wid, pi = -dj, pj = di;
  const S = (a, b, up) => life.S(fi + di * a + pi * b, fj + dj * a + pj * b, h, lift + up);
  const box = (a0, a1, w, z0, z1, side, top, band) => {
    const c = [[a1, w / 2], [a1, -w / 2], [a0, -w / 2], [a0, w / 2]];
    const lo = c.map(([a, b]) => S(a, b, z0)), hi = c.map(([a, b]) => S(a, b, z1));
    for (let n = 0; n < 4; n++) {
      const m = (n + 1) % 4, ma = (c[n][0] + c[m][0]) / 2, mb = (c[n][1] + c[m][1]) / 2;
      const ni = di * ma + pi * mb, nj = dj * ma + pj * mb;              // outward, in tile axes
      if (ni + nj <= 0.0001) continue;                                     // faces away from the viewer
      g.fillStyle = shade(side, ni - nj > 0 ? 0.7 : 0.86);
      g.beginPath(); g.moveTo(...lo[n]); g.lineTo(...lo[m]); g.lineTo(...hi[m]); g.lineTo(...hi[n]); g.closePath(); g.fill();
      if (band) { const b0 = z0 + (z1 - z0) * 0.5, b1 = z0 + (z1 - z0) * 0.82; const p = [S(c[n][0], c[n][1], b0), S(c[m][0], c[m][1], b0), S(c[m][0], c[m][1], b1), S(c[n][0], c[n][1], b1)]; g.fillStyle = 'rgba(30, 44, 58, .8)'; g.beginPath(); g.moveTo(...p[0]); for (const q of p.slice(1)) g.lineTo(...q); g.closePath(); g.fill(); }
    }
    g.fillStyle = top; g.beginPath(); g.moveTo(...hi[0]); for (const q of hi.slice(1)) g.lineTo(...q); g.closePath(); g.fill();
  };
  // contact shadow, a little toward the lower right, away from the sun
  const sh = [[L / 2, W / 2], [L / 2, -W / 2], [-L / 2, -W / 2], [-L / 2, W / 2]].map(([a, b]) => { const [x, y] = S(a, b, -lift); return [x + 0.7, y + 0.35]; });
  g.fillStyle = 'rgba(0, 0, 0, .26)'; g.beginPath(); g.moveTo(...sh[0]); for (const q of sh.slice(1)) g.lineTo(...q); g.closePath(); g.fill();
  const H = K.h;
  if (kind === 'truck' || kind === 'recycle' || kind === 'farm') {
    box(L * 0.18, L / 2, W, 0.4, H * 0.8, col, shade(col, 1.1));
    box(-L / 2, L * 0.14, W * 1.02, 0.4, H, kind === 'recycle' ? '#e8eee6' : kind === 'farm' ? '#c8a860' : '#e8e2d4', kind === 'recycle' ? '#dfe8dc' : shade(kind === 'farm' ? '#c8a860' : '#e8e2d4', 1.05));
  } else if (kind === 'bus') {
    box(-L / 2, L / 2, W, 0.4, H, col, shade(col, 1.12), true);
  } else {
    box(-L / 2, L / 2, W, 0.35, H * 0.55, col, shade(col, 1.08));
    box(-L * 0.22, L * 0.2, W * 0.88, H * 0.55, H, '#34404c', col);
  }
}
function shade(hex, k) {
  const n = parseInt(hex.slice(1), 16), r = n >> 16, gg = (n >> 8) & 255, b = n & 255;
  return `rgb(${Math.min(255, Math.round(r * k))},${Math.min(255, Math.round(gg * k))},${Math.min(255, Math.round(b * k))})`;
}
