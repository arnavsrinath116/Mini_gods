// Mini Gods: how an island is laid out, district by district.
// Given an island's tiles (from the world map's shape, so the same seed always gives the same
// island), this splits the land into a capital, a market town or two, a harbour, an industrial and
// mining district, a clean-energy park and farmland, then lays a road network between them.
// Nothing here is random except through `rng`, which the caller seeds from the map seed and the
// island's id: every player who looks at this island sees the same streets.

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/**
 * @param {object} o
 * @param {number} o.N            grid size (tiles across)
 * @param {number[]} o.tiles      the island's tiles (k = j * N + i)
 * @param {Uint8Array} o.land     1 where the island is
 * @param {Int16Array} o.toWater  tiles from each land tile to the sea (1 on the coast)
 * @param {number} o.center       the capital's tile
 * @param {() => number} o.rng    seeded random numbers
 */
export function zoneIsland({ N, tiles, land, toWater, center, rng }) {
  const I = k => k % N, J = k => (k / N) | 0;
  const dist = (a, b) => Math.hypot(I(a) - I(b), J(a) - J(b));
  const n = tiles.length, span = Math.sqrt(n);
  const nearest = (to, pool) => [...pool].sort((a, b) => dist(a, to) - dist(b, to));
  /** The tile in `pool` farthest from every tile in `from` (at least `minD` away), or undefined. */
  const farthest = (from, pool, minD = 0) => {
    let best, bd = -1;
    for (const k of pool) { let d = Infinity; for (const f of from) d = Math.min(d, dist(k, f)); if (d > bd) { bd = d; best = k; } }
    return bd >= minD ? best : undefined;
  };

  // ---- district centres ----
  const capital = center;
  const inland = tiles.filter(k => toWater[k] >= 2);
  const coast = tiles.filter(k => toWater[k] === 1);
  const towns = [capital];
  const nSat = n > 520 ? 2 : n > 200 ? 1 : 0;
  for (let m = 0; m < nSat; m++) {
    const ring = inland.filter(k => { const d = dist(k, capital); return d > span * 0.3 && d < span * 0.62; });
    const k = farthest(towns, ring, span * 0.26);
    if (k !== undefined) towns.push(k);
  }
  const industry = farthest(towns, tiles) ?? capital;
  const energy = farthest([...towns, industry], coast.length ? coast : tiles) ?? capital;
  const harbour = nearest(capital, coast.length ? coast : tiles)[0];

  // ---- districts: each centre claims the tiles nearest it, in this order ----
  const district = new Int8Array(N * N).fill(-1);       // -1 sea; see KIND for the rest
  const claim = (kind, from, count, pool = tiles) => {
    const got = [];
    for (const k of nearest(from, pool)) { if (got.length >= count) break; if (district[k] < 0) { district[k] = kind; got.push(k); } }
    return got;
  };
  const capTiles = claim(D.capital, capital, Math.max(8, Math.round(n * 0.14)));
  const satTiles = towns.slice(1).map(t => claim(D.town, t, Math.max(5, Math.round(n * 0.045))));
  const portTiles = claim(D.port, harbour, Math.max(2, Math.round(n * 0.012)), coast.length ? coast : tiles);
  const indTiles = claim(D.industry, industry, Math.max(6, Math.round(n * 0.2)));
  const enTiles = claim(D.energy, energy, Math.max(4, Math.round(n * 0.05)));
  for (const k of tiles) if (district[k] < 0) district[k] = D.farm;

  // ---- roads ----
  // the capital is a grid of blocks three houses square; a market town has a high street and a cross street
  const roads = new Set();
  const ci = I(capital), cj = J(capital);
  for (const k of capTiles) { const di = I(k) - ci, dj = J(k) - cj; if (((di % 4) + 4) % 4 === 0 || ((dj % 4) + 4) % 4 === 0) roads.add(k); }
  satTiles.forEach((list, m) => { const t = towns[m + 1]; for (const k of list) if (I(k) === I(t) || J(k) === J(t)) roads.add(k); });
  // and a road from the capital to every other district, along the cheapest way over land
  // (an existing road is cheaper, so routes share a trunk instead of running side by side)
  const farmHubs = [];
  for (let m = 0; m < (n > 300 ? 2 : 1); m++) {
    const pool = tiles.filter(k => district[k] === D.farm && toWater[k] >= 2);
    const k = farthest([...towns, industry, energy, ...farmHubs], pool.length ? pool : tiles.filter(k => district[k] === D.farm));
    if (k !== undefined) farmHubs.push(k);
  }
  const route = (a, b) => {
    const cost = new Float64Array(N * N).fill(Infinity), from = new Int32Array(N * N).fill(-1), open = heap();
    cost[a] = 0; open.push([0, a]);
    while (open.size()) {
      const [c, k] = open.pop();
      if (k === b) break;
      if (c > cost[k]) continue;
      for (const [di, dj] of DIRS) {
        const x = I(k) + di, y = J(k) + dj; if (x < 0 || y < 0 || x >= N || y >= N) continue;
        const nk = y * N + x; if (!land[nk]) continue;
        const nc = c + (roads.has(nk) ? 0.35 : 1) + (toWater[nk] === 1 ? 0.6 : 0);
        if (nc < cost[nk]) { cost[nk] = nc; from[nk] = k; open.push([nc, nk]); }
      }
    }
    for (let k = b; k >= 0 && k !== a; k = from[k]) roads.add(k);
    roads.add(a);
  };
  for (const t of [...towns.slice(1), harbour, industry, energy, ...farmHubs]) if (t !== undefined && t !== capital) route(capital, t);

  // ---- landmarks: where each building goes, and the public squares ----
  const used = new Set(roads);
  const take = list => { const k = list.find(t => !used.has(t)); if (k !== undefined) used.add(k); return k; };
  const byCap = nearest(capital, capTiles);
  const coastOf = list => list.filter(k => toWater[k] === 1);
  const plaza = take(byCap);
  const ring = byCap.filter(k => dist(k, capital) >= 1.5);
  const slots = {
    port: take(portTiles.length ? portTiles : nearest(harbour, coast)),
    university: take(byCap.slice(1)),
    school: take(ring), colleges: take(ring.slice(2)), clinics: take(ring.slice(1)), hospitals: take(ring.slice(3)), cleanwater: take(ring.slice(4)),
    watertreat: take(nearest(harbour, coastOf([...portTiles, ...capTiles, ...tiles]))),
    filters: take(nearest(harbour, coastOf(tiles)).slice(2)),
    coalplant: take([...nearest(industry, coastOf(indTiles)), ...nearest(industry, indTiles)]),
    recycling: take(nearest(capital, indTiles)),
    dam: take([...nearest(energy, coastOf(enTiles)), ...nearest(energy, coastOf(tiles))]),
    nuclear: take([...nearest(energy, coastOf(enTiles)).slice(1), ...nearest(energy, enTiles)]),
  };
  // parks at the edge of the capital: lawns, trees and benches, where crowds gather on a good day
  const parks = [];
  for (const k of [...byCap].reverse()) { if (parks.length >= Math.max(1, Math.round(capTiles.length / 40))) break; if (!used.has(k)) { used.add(k); parks.push(k); } }
  const solar = nearest(energy, enTiles).filter(k => !used.has(k)).slice(0, 8);
  for (const k of solar) used.add(k);

  // ---- what the old layout called these, so the rest of the renderer reads them as before ----
  const city = [...capTiles, ...satTiles.flat()];
  // houses fill in from each town's centre outward, capital first, so a growing people builds out its towns
  const cityFree = [...nearest(capital, capTiles), ...satTiles.flatMap((l, m) => nearest(towns[m + 1], l))].filter(k => !used.has(k));
  // the land outside the towns, nearest the works first: mines open there, farms keep to the far side
  const outer = nearest(industry, tiles.filter(k => !used.has(k) && district[k] !== D.capital && district[k] !== D.town));
  const hubs = [
    { kind: 'town', k: capital, name: 'Capital' },
    ...towns.slice(1).map(t => ({ kind: 'town', k: t, name: compass(I(t) - ci, J(t) - cj) + ' town' })),
    { kind: 'port', k: harbour, name: 'Harbour' },
    { kind: 'industry', k: industry, name: 'Mines & works' },
    { kind: 'energy', k: energy, name: 'Energy park' },
    ...farmHubs.map((k, m) => ({ kind: 'farm', k, name: farmHubs.length > 1 ? compass(I(k) - ci, J(k) - cj) + ' farms' : 'Farmland' })),
  ];
  for (const h of hubs) h.road = nearest(h.k, [...roads])[0] ?? h.k;
  return { district, towns, harbour, industry, energy, farmHubs, hubs, roads: [...roads], plaza, parks, slots, solar, city, cityFree, outer, capTiles };
}

/** A small binary min-heap of [cost, value] pairs. */
function heap() {
  const h = [];
  const up = i => { while (i) { const p = (i - 1) >> 1; if (h[p][0] <= h[i][0]) break; [h[p], h[i]] = [h[i], h[p]]; i = p; } };
  const down = i => { for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < h.length && h[l][0] < h[m][0]) m = l; if (r < h.length && h[r][0] < h[m][0]) m = r; if (m === i) return; [h[m], h[i]] = [h[i], h[m]]; i = m; } };
  return { size: () => h.length, push: x => { h.push(x); up(h.length - 1); }, pop: () => { const t = h[0], e = h.pop(); if (h.length) { h[0] = e; down(0); } return t; } };
}

/** District kinds, as stored in `district`. */
export const D = { capital: 0, town: 1, port: 2, industry: 3, energy: 4, farm: 5 };
export const DISTRICT_NAMES = ['Capital', 'Town', 'Harbour', 'Mines & works', 'Energy park', 'Farmland'];

/** "North", "South-east"…: which way (di, dj) points on the close-up, where i runs to the lower right and j to the lower left. */
function compass(di, dj) {
  // screen direction of a tile step: x = i - j, y = i + j (y grows downward)
  const x = di - dj, y = di + dj, a = Math.atan2(-y, x);
  return ['East', 'North-east', 'North', 'North-west', 'West', 'South-west', 'South', 'South-east'][((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8];
}

/** Which of the four neighbours of road tile k are roads too: bits 1 (+i), 2 (−i), 4 (+j), 8 (−j). */
export function roadLinks(roads, N, k) {
  const i = k % N, j = (k / N) | 0; let m = 0;
  DIRS.forEach(([di, dj], b) => { const a = i + di, c = j + dj; if (a >= 0 && c >= 0 && a < N && c < N && roads.has(c * N + a)) m |= 1 << b; });
  return m;
}
