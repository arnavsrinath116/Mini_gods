/**
 * Isle: an island of land pillars on a tile of sea, with a hut on the plain and
 * a pine on the hill's shoulder. The pointer is a god's hand: land rises under
 * it and falls off with distance, each pillar on its own spring, and the hut and
 * the pine ride their pillars up. At rest the island has one hill, a low beach
 * all round, and the hut's roof holds the bright stroke. A dashed surf line
 * follows the shore. The slider is the hand's reach, in cells.
 *
 * Pattern: a continuous field (as Terrain), cut to an island's outline.
 */
const {
  Cam, clamp, facing, fit, prism, proj, rings, rrect, ringAt, run, hull, poly, open,
  unproj, spring, stepS, mk, pointer, put, register, disposer, solid,
} = HL;

const N = 9, CELL = 14, FOOT = 11, HMAX = 56, EXT = N * CELL, PB = 5, MID = EXT / 2;

/** The island's edge, in cells from the centre, at angle a: a wobbling round. */
const edge = (a) => 4.25 + 0.55 * Math.sin(3 * a + 0.6) + 0.3 * Math.cos(5 * a - 0.4);
/** The share of full height at u radii from the hand: 1 → .31 at 42% → .09 beyond. */
const falloff = (u) =>
  u <= 0 ? 1 : u <= 0.417 ? 1 - (u / 0.417) * 0.6875 : u <= 1 ? 0.3125 - ((u - 0.417) / 0.583) * 0.2185 : 0.094;

/** A solid whose top is smaller than its foot: a roof, a crown. */
function taper(P, front, foot, top, b, z0, z1) {
  const inner = rrect(top.u0 + b, top.v0 + b, top.u1 - b, top.v1 - b, Math.max(0.1, top.r - b), 4);
  const f = rrect(foot.u0, foot.v0, foot.u1, foot.v1, foot.r, 4), t = rrect(top.u0, top.v0, top.u1, top.v1, top.r, 4);
  return { sil: poly(hull(ringAt(P, f, z0).concat(ringAt(P, t, z1)))), crease: open(ringAt(P, run(inner, front), z1)) };
}

function mount({ stage, svg, read }, value) {
  const bag = disposer();
  const C = Cam(45, 0.5, 1.62);
  fit(C, [[-6, -6, -PB], [EXT + 6, EXT + 6, -PB], [EXT + 6, -6, -PB], [-6, EXT + 6, -PB], [MID, MID, HMAX * 0.8]], 200, 166);
  const P = proj(C), front = facing(C);
  let R = value * CELL, over = null;

  const g = mk("g", {}, svg), cols = [];
  const [pr, pi] = rings(-6, -6, EXT + 6, EXT + 6, 14, 2.2);
  put(solid(g), prism(P, front, pr, pi, -PB, 0));
  // the surf: one dashed line on the water, a little off the shore
  const surf = [];
  for (let k = 0; k < 72; k++) {
    const a = (k / 72) * Math.PI * 2, r = (edge(a) + 0.75) * CELL;
    surf.push(P(MID + Math.cos(a) * r, MID + Math.sin(a) * r, 0));
  }
  mk("path", { d: poly(surf), class: "dash nf" }, g);

  // diagonal by diagonal from the back corner, so appending paints back to front
  for (let s = 0; s <= 2 * (N - 1); s++) for (let i = 0; i < N; i++) {
    const j = s - i;
    if (j < 0 || j >= N) continue;
    const du = i + 0.5 - N / 2, dv = j + 0.5 - N / 2, d = Math.hypot(du, dv), lim = edge(Math.atan2(dv, du));
    if (d > lim) continue;
    const shore = clamp((lim - d) / 2.2, 0, 1);
    const hill = 17 * Math.exp(-((du - 1.4) ** 2 + (dv + 1.2) ** 2) / 3.2);
    const h0 = 1 + 8 * shore ** 1.4 + hill;
    const x0 = i * CELL + (CELL - FOOT) / 2, y0 = j * CELL + (CELL - FOOT) / 2;
    const [ring, inner] = rings(x0, y0, x0 + FOOT, y0 + FOOT, 2.6, 0.9);
    cols.push({ i, j, h0, ring, inner, sp: spring(h0, { eps: 0.04 }), el: solid(g), drawn: NaN });
  }
  const at = (i, j) => cols.find((c) => c.i === i && c.j === j);

  // the hut: walls, then a gable roof whose ridge runs along y
  const hutC = at(3, 5), cx = hutC.i * CELL + CELL / 2, cy = hutC.j * CELL + CELL / 2;
  const hutG = mk("g", {}, g), walls = solid(hutG), roof = solid(hutG);
  const [wr, wi] = rings(cx - 4.6, cy - 3.8, cx + 4.6, cy + 3.8, 0.9, 0.7);
  hutC.el.g.after(hutG);
  // the pine: a trunk, then a crown that tapers to a point
  const treeC = at(5, 2), tx = treeC.i * CELL + CELL / 2, ty = treeC.j * CELL + CELL / 2;
  const treeG = mk("g", {}, g), trunk = solid(treeG), crown = solid(treeG);
  const [kr, ki] = rings(tx - 0.9, ty - 0.9, tx + 0.9, ty + 0.9, 0.8, 0.3);
  treeC.el.g.after(treeG);
  let rider = NaN;

  function drawRiders() {
    const hz = Math.max(0.6, hutC.sp.x), tz = Math.max(0.6, treeC.sp.x);
    if (hz + tz * 1e3 === rider) return;
    rider = hz + tz * 1e3;
    put(walls, prism(P, front, wr, wi, hz, hz + 6));
    put(roof, taper(P, front, { u0: cx - 5.8, v0: cy - 4.9, u1: cx + 5.8, v1: cy + 4.9, r: 0.9 },
      { u0: cx - 0.5, v0: cy - 4.6, u1: cx + 0.5, v1: cy + 4.6, r: 0.4 }, 0.15, hz + 6, hz + 12.5));
    put(trunk, prism(P, front, kr, ki, tz, tz + 3.4));
    put(crown, taper(P, front, { u0: tx - 4, v0: ty - 4, u1: tx + 4, v1: ty + 4, r: 3.6 },
      { u0: tx - 0.35, v0: ty - 0.35, u1: tx + 0.35, v1: ty + 0.35, r: 0.3 }, 0.1, tz + 3, tz + 18));
  }
  function drawCol(c) {
    const h = Math.max(0.6, c.sp.x);
    if (h === c.drawn) return;
    c.drawn = h;
    put(c.el, prism(P, front, c.ring, c.inner, 0, h));
    c.el.sil.classList.toggle("hi", h > HMAX * 0.5);
  }

  const B = register(stage, (dt) => {
    let m = false;
    for (const c of cols) { if (stepS(c.sp, dt)) m = true; drawCol(c); }
    drawRiders();
    return m;
  });
  bag.add(B.unregister);

  function retarget() {
    for (const c of cols) {
      if (!over) { c.sp.t = c.h0; continue; }
      const dx = (c.i + 0.5) * CELL - over[0], dy = (c.j + 0.5) * CELL - over[1];
      c.sp.t = Math.max(c.h0 * 0.6, HMAX * falloff(Math.hypot(dx, dy) / R));
    }
    // the roof is the rest mark; it gives the bright up while the hand is on the land
    roof.sil.classList.toggle("hi", !over);
    if (over) {
      const i = clamp(Math.floor(over[0] / CELL), 0, N - 1), j = clamp(Math.floor(over[1] / CELL), 0, N - 1);
      read.textContent = cols.some((c) => c.i === i && c.j === j) ? `land ${i}·${j}` : "sea";
    } else read.textContent = "rest";
    B.wake();
  }
  roof.sil.classList.add("hi");

  bag.add(pointer(stage, {
    move: (p) => { over = unproj(C, p[0], p[1], 0); retarget(); },
    leave: () => { over = null; retarget(); },
  }));
  bag.add(() => svg.replaceChildren());

  return {
    set: (v) => { R = v * CELL; if (over) retarget(); },
    destroy: bag.dispose,
  };
}

hairline({
  name: "isle",
  means: "An island of land pillars: the hand raises the ground beneath it, and the hut and pine ride up with it.",
  rules: [1, 3, 5, 9],
  range: [1.5, 2.6, 4],
  tour: [[150, 170], [232, 130], [236, 212], null],
  mount,
});
