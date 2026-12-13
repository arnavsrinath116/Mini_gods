#!/usr/bin/env node
// Balance simulator for the game design in plan.md (gold-only version).
// Bots play many full 30-year games so we can see where the rules break.
// ALL numbers are drafts: change them and re-run to test balance.
//
// Usage:
//   node sim/simulate.js [games]            compare rules BEFORE vs AFTER the fixes
//   node sim/simulate.js [games] --detail   full stats for the fixed rules
//
// Rules modelled:
// - Gold is the only currency. No backup reserve: gold below 0 at year end means elimination.
// - Each country starts with ONE resource (amount from location, hidden quality) plus gold.
//   Other resources can be produced at low efficiency.
// - Gold mining is slow and varies by country. Taxes pay gold.
// - Everyone starts on coal power; upgrades: hydro, nuclear.
// - Trade happens only between players (approximated by a yearly exchange where
//   price rises when a resource is scarce). No world market.
// - Disasters are mild or severe at random. Maxed meters don't end the game.
//
// The FIXES (see plan.md §15) are switched on with the `fixes` flags below.
'use strict';

const args = process.argv.slice(2);
const RUNS = Number(args.find(a => /^\d+$/.test(a))) || 300;
const DETAIL = args.includes('--detail');
const RES = ['agri', 'coal', 'oil', 'copper'];

const BASE = {
  years: 30,
  startGold: 5000,
  startPop: 1000, popCap: 2200,
  startEnv: 30, goodLiving: 60,
  fixedIncome: 200, taxPerPop: 1.5, tourismPerPop: 0.5, servicesPerPop: 0.4,
  goldMine: [0, 60],
  yield: { agri: 14, coal: 8, oil: 6, copper: 4 },
  price: { agri: 6, coal: 5, oil: 9, copper: 12 },
  reserves: { coal: 1500, oil: 1200, copper: 900 },
  otherReserve: 100, otherEff: 0.4,
  location: [0.5, 1.5],
  quality: [0.6, 1.0, 1.3],
  foodPerPop: 0.1, energyPerPop: 0.04, energyPerUnit: 0.15,
  fuel: { coal: { energy: 1, co2: 1.0 }, oil: { energy: 1.5, co2: 0.6 } },
  warming0: 40, climate0: 30, winWarming: 20, winClimate: 25,
  co2ToWarming: 0.05, mitigationCost: 120, climateFollow: 0.15,
  airPerCo2: 0.06,
  disasterBase: 0.06,
  mild:   { chance: 0.7, cost: [300, 900],   deadline: 4 },
  severe: { chance: 0.3, cost: [1500, 4000], deadline: 2 },
  collapseYears: 2, lateFixMult: 1.5, upkeepRate: 0.03,
  fixes: {},
};

// ---- The fixes ----
const FIXES = {
  // 2. Deal starting resources from a shuffled deck so every resource appears.
  //    3-player games use agriculture, coal and copper (oil & gas is the backup fuel).
  fairDeal: true,
  // 3. Minerals are worth more per unit (they run out; food grows back), and harvests
  //    swing with the weather each year, so farming is steady demand but risky supply.
  balance: { yield: { agri: 14, coal: 8, oil: 6, copper: 4 }, price: { agri: 4.5, coal: 7, oil: 11, copper: 16 },
             copperUpkeep: 0, weather: [0.6, 1.3] },
  // 3c. Treasury upkeep: gold above 8,000 loses 5% a year (storage, corruption).
  //     Stops runaway leaders and gives late-game gold a use: spend it or lose it.
  wealthTax: { above: 8000, rate: 0.05 },
  // 3b. Just transition: after an education upgrade, a coal country can retrain workers
  //     to mine another resource at 70% efficiency instead of 40%.
  transition: { eff: 0.7, to: 'copper' },
  // 4. Quality is revealed on delivery and shown as a public seller rating.
  //    Low-quality deposits are bigger, so location stays fair.
  quality: { amount: { 0.6: 1.25, 1: 1.0, 1.3: 0.85 } },
  // 5. Carbon fee & dividend: emissions over the allowance pay a fee. Half funds the crisis,
  //    half is paid to countries under the allowance. Own pollution hurts own air more.
  //    Plus a public Legacy Score at the end (contributions revealed).
  carbon: { allowance: 20, fee: 25, airPerCo2: 0.1 },
  // 6. The planet heals slowly: warming can fall at most `maxDrop` per year, it creeps up
  //    `drift` per year on its own (so effort must continue), and the target must be held
  //    for the final 3 years.
  difficulty: { drift: 0.5, maxDrop: 1.8, holdYears: 3 },
  // 7. Comebacks: Climate Change follows Global Warming with a delay in BOTH directions
  //    (so it can recover), and a Climate Emergency (warming above 45) makes
  //    contributions count double. The Legacy Score gives everyone a personal goal either way.
  emergency: { at: 45, mult: 2, follow: 0.15 },
};

// Optional tuning override, e.g. TUNE='{"difficulty":{"maxDrop":1.5}}' node sim/simulate.js
if (process.env.TUNE) { const t = JSON.parse(process.env.TUNE); for (const k in t) FIXES[k] = { ...FIXES[k], ...t[k] }; }
let CFG = { ...BASE };
const F = k => CFG.fixes[k];

const LEVEL_UPG = [{ cost: 1500, cu: 10 }, { cost: 3000, cu: 20 }, { cost: 5000, cu: 30 }];
const ENERGY = {
  hydro:   { cost: 3000, cu: 30, clean: 50,  max: 2, req: c => c.env.water >= 40 },
  nuclear: { cost: 7000, cu: 40, clean: 150, max: 1, req: c => c.lvl.edu >= 2 && c.pop >= 1200 },
};
const BOT = {
  green:    { buffer: 1200, contrib: 0.20, help: 1.0 },
  balanced: { buffer: 1500, contrib: 0.10, help: 0.5 },
  greedy:   { buffer: 1000, contrib: 0.00, help: 0.0 },
};
// 'late' = greedy for the first 10 years, then green (tests comebacks)
const LATE_YEARS = 10;
const mode = (c, year) => (c.strat === 'late' ? (year <= LATE_YEARS ? 'greedy' : 'green') : c.strat);

function rng32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const between = (rng, [a, b]) => a + rng() * (b - a);
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
function shuffle(rng, a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

function dealSpecs(rng, N) {
  if (!F('fairDeal')) return Array.from({ length: N }, () => pick(rng, RES));
  if (N === 3) return shuffle(rng, ['agri', 'coal', 'copper']);
  const out = [];
  while (out.length < N) out.push(...shuffle(rng, [...RES]));
  return shuffle(rng, out.slice(0, N));
}

function makeCountry(id, strat, spec, rng) {
  const loc = between(rng, CFG.location);
  const quality = pick(rng, CFG.quality);
  const qAmt = F('quality') ? F('quality').amount[quality] : 1;
  const reserves = {};
  for (const r of ['coal', 'oil', 'copper']) reserves[r] = r === spec ? CFG.reserves[r] * loc * qAmt : CFG.otherReserve;
  return {
    id, strat, spec, quality, qAmt, mine: between(rng, CFG.goldMine),
    alive: true, gold: CFG.startGold, pop: CFG.startPop,
    env: { air: CFG.startEnv, land: CFG.startEnv, water: CFG.startEnv },
    lvl: { edu: 0, health: 0, infra: 0 }, built: { hydro: 0, nuclear: 0 },
    stock: { agri: 0, coal: 0, oil: 0, copper: 20 }, reserves,
    disaster: null, energyRatio: 1, buildCost: 0, lastIncome: 1000, maint: 1,
    contributed: 0, feesPaid: 0, dividends: 0, elimYear: null, cause: null, goodYear: null,
    shortfall: 0, starvedYears: 0, foodAdj: 0, co2: 0, co2Year: 0,
  };
}

const services = c => 4 * (c.lvl.edu + c.lvl.health + c.lvl.infra) * c.maint;
const living = c => clamp(0.75 * (c.env.air + c.env.land + c.env.water) / 3 + services(c), 0, 100);
const productivity = c => (0.5 + 0.08 * (c.lvl.edu + c.lvl.health) * c.maint) * (0.6 + 0.4 * living(c) / 100);
const clean = c => Object.keys(ENERGY).reduce((s, k) => s + c.built[k] * ENERGY[k].clean, 0);
const eff = (c, r) => (r === c.spec ? 1 : c.retrained === r ? F('transition').eff
  : r === 'agri' && F('balance') && F('balance').homeFarmEff ? F('balance').homeFarmEff : CFG.otherEff);
const upgradesOwned = c => c.lvl.edu + c.lvl.health + c.lvl.infra + c.built.hydro + c.built.nuclear;

function chooseAlloc(c, workersK, m) {
  const alloc = { agri: 0, coal: 0, oil: 0, copper: 0 };
  const foodNeed = c.pop * CFG.foodPerPop;
  if (c.spec === 'agri') {
    alloc.agri = clamp(0.7 + c.foodAdj, 0.5, 1);
    const rest = m === 'greedy' ? 'coal' : 'copper';
    alloc[rest] = c.reserves[rest] > 1 ? 1 - alloc.agri : 0; alloc.agri = 1 - alloc[rest];
    return alloc;
  }
  if (c.spec === 'coal' && F('transition') && c.lvl.edu >= 1 && m !== 'greedy') {
    const to = F('transition').to;
    if (!c.retrained) { c.retrained = to; c.reserves[to] += CFG.reserves[to] * 0.5; }
  }
  const selfFood = clamp((m === 'greedy' ? 0.2 : 0.4) + c.foodAdj, 0, 1);
  alloc.agri = clamp(selfFood * foodNeed / (workersK * CFG.yield.agri * eff(c, 'agri') + 1e-9), 0, 0.8);
  if (c.retrained) { alloc[c.retrained] = (1 - alloc.agri) * 0.6; alloc.coal = c.reserves.coal > 1 ? (1 - alloc.agri) * 0.4 : 0; return alloc; }
  if (c.reserves[c.spec] > 1) alloc[c.spec] = 1 - alloc.agri; else alloc.agri = 1;
  return alloc;
}

// Yearly exchange between players. Price rises when demand > supply.
// With the quality fix, buyers pay for the quality they actually receive and sellers are paid by their rating.
function exchange(alive, wants, has, log) {
  for (const r of RES) {
    const buyers = alive.filter(c => wants.get(c)[r] > 0);
    const sellers = alive.filter(c => has.get(c)[r] > 0);
    const D = buyers.reduce((s, c) => s + wants.get(c)[r], 0);
    const S = sellers.reduce((s, c) => s + has.get(c)[r], 0);
    if (D <= 0 || S <= 0) continue;
    const price = CFG.price[r] * clamp(Math.sqrt(D / S), 0.5, 3);
    const q = c => (r === c.spec ? c.quality : 1);
    const avgQ = sellers.reduce((s, c) => s + has.get(c)[r] * q(c), 0) / S;
    const unit = F('quality') ? price * avgQ : price;          // what a buyer pays per unit
    const orders = buyers.map(c => [c, Math.min(wants.get(c)[r], Math.max(0, c.gold) / unit)]);
    const Dok = orders.reduce((s, [, x]) => s + x, 0);
    const volume = Math.min(Dok, S);
    if (volume <= 0) continue;
    for (const [c, x] of orders) {
      const got = x * volume / Dok;
      c.gold -= got * unit; c.stock[r] += got * avgQ;
    }
    for (const c of sellers) {
      const sold = has.get(c)[r] * volume / S;
      const paid = sold * (F('quality') ? price * q(c) : price);
      c.stock[r] -= sold; c.gold += paid; c.sales = (c.sales || 0) + paid;
    }
  }
}

function tryUpgrade(c, kind, m) {
  if (kind in ENERGY) {
    const e = ENERGY[kind];
    if (c.built[kind] >= e.max || (e.req && !e.req(c))) return false;
    return pay(c, e.cost, e.cu, m) && (c.built[kind]++, c.buildCost += e.cost, true);
  }
  const lvl = c.lvl[kind];
  if (lvl >= LEVEL_UPG.length) return false;
  const u = LEVEL_UPG[lvl];
  return pay(c, u.cost, u.cu, m) && (c.lvl[kind]++, c.buildCost += u.cost, true);
}
function pay(c, cost, cu, m) {
  if (c.stock.copper < cu || c.gold - BOT[m].buffer < cost) return false;
  c.gold -= cost; c.stock.copper -= cu;
  return true;
}
const lowest = c => ['infra', 'health', 'edu'].sort((a, b) => c.lvl[a] - c.lvl[b]);
const eliminate = (c, year, cause) => { c.alive = false; c.elimYear = year; c.cause = cause; };

function playGame(strats, seed, fixes) {
  CFG = { ...BASE, fixes };
  if (F('balance')) { CFG.yield = F('balance').yield; CFG.price = F('balance').price; }
  if (F('carbon')) CFG.airPerCo2 = F('carbon').airPerCo2;
  const rng = rng32(seed);
  const N = strats.length;
  const specs = dealSpecs(rng, N);
  const cs = strats.map((s, i) => makeCountry(i, s, specs[i], rng));
  let warming = CFG.warming0, climate = CFG.climate0;
  let maxedYear = null, targetYear = null, holdStreak = 0, recovered = false;
  const log = { disasters: 0, helped: 0 };
  const missing = RES.filter(r => !cs.some(c => c.spec === r));

  for (let year = 1; year <= CFG.years; year++) {
    const alive = cs.filter(c => c.alive);
    if (!alive.length) break;
    let co2Total = 0, contribTotal = 0;

    // 1. Disasters
    for (const c of alive) {
      if (c.disaster) continue;
      const dirty = Math.min(c.env.air, c.env.water) < 25 ? 1.5 : 1;
      if (rng() < CFG.disasterBase * (1 + climate / 50) * dirty) {
        const sev = rng() < CFG.severe.chance ? CFG.severe : CFG.mild;
        c.disaster = { cost: between(rng, sev.cost) * (1 + climate / 100), deadline: sev.deadline, collapse: 0,
          hits: pick(rng, ['air', 'land', 'water']) };
        log.disasters++;
      }
    }

    // 2. Production
    const produced = new Map();
    for (const c of alive) {
      const m = mode(c, year);
      const workersK = c.pop * 0.5 * productivity(c) / 10;
      const alloc = chooseAlloc(c, workersK, m);
      const collapseMult = c.disaster && c.disaster.collapse ? (c.disaster.collapse === 1 ? 0.5 : 0) : 1;
      const mult = (1 - climate / 200) * collapseMult * c.energyRatio;
      const soil = F('balance') ? between(rng, F('balance').weather) : 1;   // weather
      const p = {};
      for (const r of RES) {
        let amt = workersK * alloc[r] * CFG.yield[r] * eff(c, r) * mult;
        if (r === 'agri') amt *= soil * (c.spec === 'agri' ? c.qAmt : 1);
        else { amt = Math.min(amt, c.reserves[r]); c.reserves[r] -= amt; }
        p[r] = amt; c.stock[r] += amt;
      }
      p.total = RES.reduce((s, r) => s + p[r], 0);
      produced.set(c, p);
      c.gold += c.mine * mult;
    }

    // 3. Trade
    const wants = new Map(), has = new Map();
    for (const c of alive) {
      const p = produced.get(c);
      const foodNeed = c.pop * CFG.foodPerPop;
      c.energyNeed = Math.max(0, c.pop * CFG.energyPerPop + p.total * CFG.energyPerUnit - clean(c));
      c.cuUpkeep = F('balance') ? F('balance').copperUpkeep * upgradesOwned(c) : 0;
      const cuKeep = 40 + c.cuUpkeep;
      wants.set(c, { agri: Math.max(0, foodNeed - c.stock.agri),
        coal: Math.max(0, c.energyNeed - c.stock.coal - c.stock.oil * 1.5), oil: 0,
        copper: Math.max(0, cuKeep - c.stock.copper) });
      const keep = { agri: foodNeed, coal: c.energyNeed, oil: 0, copper: cuKeep };
      const h = {};
      for (const r of RES) h[r] = Math.max(0, c.stock[r] - keep[r]);
      has.set(c, h);
    }
    exchange(alive, wants, has, log);
    const wants2 = new Map(), has2 = new Map();
    for (const c of alive) {
      const short = Math.max(0, c.energyNeed - c.stock.coal - c.stock.oil * 1.5);
      wants2.set(c, { agri: 0, coal: 0, oil: short / 1.5, copper: 0 });
      has2.set(c, { agri: 0, coal: 0, oil: c.spec === 'oil' ? Math.max(0, c.stock.oil - 20) : 0, copper: 0 });
    }
    exchange(alive, wants2, has2, log);

    // 4. Consume, income, environment
    for (const c of alive) {
      const foodNeed = c.pop * CFG.foodPerPop;
      const food = Math.min(c.stock.agri, foodNeed); c.stock.agri -= food;
      c.stock.agri *= 0.5;
      c.shortfall = 1 - food / foodNeed;
      if (c.shortfall > 0.2) c.starvedYears++;
      c.foodAdj = clamp(c.foodAdj + (c.shortfall > 0.1 ? 0.15 : -0.03), 0, 0.6);   // adapt farmland to hunger

      if (c.cuUpkeep) {   // upgrades without copper maintenance work at reduced strength
        const used = Math.min(c.stock.copper, c.cuUpkeep); c.stock.copper -= used;
        c.maint = 0.5 + 0.5 * used / c.cuUpkeep;
      }

      let energy = clean(c), need = c.energyNeed;
      c.co2Year = 0;
      for (const f of ['coal', 'oil']) {
        const use = Math.min(c.stock[f], need / CFG.fuel[f].energy);
        c.stock[f] -= use; need -= use * CFG.fuel[f].energy;
        energy += use * CFG.fuel[f].energy;
        co2Total += use * CFG.fuel[f].co2; c.co2Year += use * CFG.fuel[f].co2;
      }
      c.energyRatio = clamp(energy / Math.max(1, c.energyNeed + clean(c)), 0.3, 1);

      const L = living(c);
      let income = CFG.fixedIncome + c.pop * CFG.taxPerPop * (0.5 + L / 100);
      if (L >= CFG.goodLiving) income += c.pop * CFG.tourismPerPop;
      c.gold += income; c.lastIncome = income + (c.sales || 0); c.sales = 0;
      c.gold -= c.pop * CFG.servicesPerPop + c.buildCost * CFG.upkeepRate;
      if (F('wealthTax') && c.gold > F('wealthTax').above) c.gold -= (c.gold - F('wealthTax').above) * F('wealthTax').rate;

      const p = produced.get(c);
      const cd = climate / 50, inf = 2 * c.lvl.infra * c.maint;
      c.env.air += 2 + inf - c.co2Year * CFG.airPerCo2 - cd;
      c.env.land += 2 + 0.5 * inf - p.coal * 0.04 - p.copper * 0.05 - cd;
      c.env.water += 2 + inf - p.copper * 0.05 - p.oil * 0.03 - cd;
      if (c.disaster) c.env[c.disaster.hits] -= 2;
      for (const k in c.env) c.env[k] = clamp(c.env[k], 0, 100);
    }

    // 4b. Carbon fee & dividend
    if (F('carbon')) {
      const { allowance, fee } = F('carbon');
      let pool = 0;
      for (const c of alive) {
        const over = Math.max(0, c.co2Year - allowance);
        const f = over * fee; c.gold -= f; c.feesPaid += f; pool += f;
      }
      contribTotal += pool / 2;
      const under = alive.filter(c => c.co2Year < allowance);
      for (const c of under) { c.gold += pool / 2 / under.length; c.dividends += pool / 2 / under.length; }
    }

    // 5. Disasters: pay or ask for help
    for (const c of alive) {
      const d = c.disaster;
      if (!d) continue;
      const cost = d.cost * (d.collapse ? CFG.lateFixMult : 1);
      if (c.gold >= cost) { c.gold -= cost; c.disaster = null; continue; }
      if (d.deadline > 1 && !d.collapse) continue;
      let gap = cost - Math.max(0, c.gold);
      const pledges = [];
      for (const h of alive) {
        const hb = BOT[mode(h, year)];
        if (h === c || gap <= 0 || rng() >= hb.help) continue;
        const give = Math.min(gap, Math.max(0, h.gold - hb.buffer));
        if (give > 0) { pledges.push([h, give]); gap -= give; }
      }
      if (gap <= 0) {
        let got = 0;
        for (const [h, g] of pledges) { h.gold -= g; got += g; }
        c.gold -= cost - got; c.disaster = null; log.helped++;
      }
    }

    // 6. Contributions and upgrades
    for (const c of alive) {
      const m = mode(c, year), b = BOT[m];
      const give = Math.max(0, Math.min(c.lastIncome * b.contrib, c.gold - b.buffer));
      c.gold -= give; c.contributed += give; contribTotal += give;
      const list = m === 'green' ? ['nuclear', 'hydro', ...lowest(c)] : m === 'balanced' ? [...lowest(c), 'hydro'] : ['edu', 'infra'];
      for (const k of list) if (tryUpgrade(c, k, m)) break;
    }

    // 7. Population
    for (const c of alive) {
      const g = (living(c) - 30) / 400 + 0.005 * c.lvl.health - c.shortfall * 0.15;
      c.pop = clamp(c.pop * (1 + g), 100, CFG.popCap);
      if (!c.goodYear && living(c) >= CFG.goodLiving) c.goodYear = year;
    }

    // 8. Global meters
    let cleanup = contribTotal / CFG.mitigationCost;
    if (F('difficulty')) cleanup *= 0.5 + warming / 80;                       // diminishing returns
    const emergency = F('emergency') && warming >= F('emergency').at;
    if (emergency) cleanup *= F('emergency').mult;
    let dW = (co2Total * CFG.co2ToWarming - cleanup) / N + (F('difficulty') ? F('difficulty').drift : 0);
    if (F('difficulty')) {
      const d = F('difficulty');
      const cap = d.maxDrop;
      dW = Math.max(dW, -cap * (emergency ? F('emergency').mult : 1));
    }
    warming += dW;
    warming = clamp(warming, 0, 100);
    climate = F('emergency')
      ? clamp(climate + (warming - climate) * F('emergency').follow + Math.max(0, warming - 50) * 0.1, 0, 100)  // follows warming with a delay, both ways
      : clamp(climate + (warming - 30) * CFG.climateFollow, 0, 100);
    if (!maxedYear && (warming >= 100 || climate >= 100)) maxedYear = year;
    const onTarget = warming <= CFG.winWarming && climate <= CFG.winClimate;
    holdStreak = onTarget ? holdStreak + 1 : 0;
    if (onTarget && !targetYear) targetYear = year;
    if (maxedYear && onTarget) recovered = true;

    // 9. Deadlines, collapse, bankruptcy
    for (const c of alive) {
      const d = c.disaster;
      if (d) {
        if (d.collapse) d.collapse++;
        else if (--d.deadline <= 0) d.collapse = 1;
        if (d.collapse > CFG.collapseYears) { eliminate(c, year, 'disaster'); continue; }
      }
      if (c.gold < 0) eliminate(c, year, 'bankrupt');
    }
  }

  const survivors = cs.filter(c => c.alive);
  const need = F('difficulty') ? F('difficulty').holdYears : 1;
  const win = survivors.length > 0 && holdStreak >= need;

  // Legacy Score: living conditions, population, crisis contributions (revealed at the end), gold
  const avgC = Math.max(1, survivors.reduce((s, c) => s + c.contributed + c.feesPaid / 2, 0) / Math.max(1, survivors.length));
  const avgG = Math.max(1, survivors.reduce((s, c) => s + Math.max(0, c.gold), 0) / Math.max(1, survivors.length));
  for (const c of survivors) {
    c.legacy = living(c) + 20 * c.pop / CFG.startPop + 30 * (c.contributed + c.feesPaid / 2) / avgC + 15 * Math.max(0, c.gold) / avgG;
  }
  survivors.sort((a, b) => b.legacy - a.legacy).forEach((c, i) => { c.rank = i + 1; c.rankFrac = survivors.length > 1 ? i / (survivors.length - 1) : 0; });
  return { cs, survivors, win, warming, climate, maxedYear, targetYear, recovered, log, missing };
}

// ---------- Reporting ----------
const rep = (s, n) => Array(n).fill(s);
const SCENARIOS = [
  ['All green, 3p', rep('green', 3)],
  ['All green, 8p', rep('green', 8)],
  ['All green, 15p', rep('green', 15)],
  ['All balanced, 8p', rep('balanced', 8)],
  ['All greedy, 8p', rep('greedy', 8)],
  ['7 green + 1 greedy', [...rep('green', 7), 'greedy']],
  ['4 green + 4 greedy', [...rep('green', 4), ...rep('greedy', 4)]],
  ['2 green + 1 greedy, 3p', ['green', 'green', 'greedy']],
  ['Late wake-up (greedy 10 yrs, then green)', rep('late', 8)],
];
const pct = x => (isNaN(x) ? '  -' : ((100 * x).toFixed(0) + '%').padStart(4));
const avg = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN);
const f1 = x => (isNaN(x) || !isFinite(x) ? '-' : x.toFixed(1));

function stats(strats, fixes) {
  const res = [];
  for (let i = 0; i < RUNS; i++) res.push(playGame(strats, 1000 + i, fixes));
  const all = res.flatMap(r => r.cs);
  const goldOf = s => avg(all.filter(c => c.alive && c.strat === s).map(c => c.gold));
  const bySpec = RES.map(r => avg(all.filter(c => c.alive && c.spec === r).map(c => c.gold))).filter(x => !isNaN(x));
  const byQ = q => avg(all.filter(c => c.alive && c.quality === q).map(c => c.gold));
  const greedyRank = avg(all.filter(c => c.alive && c.strat === 'greedy' && c.rankFrac !== undefined).map(c => c.rankFrac));
  return {
    win: avg(res.map(r => +r.win)),
    survive: avg(all.map(c => +c.alive)),
    targetYear: avg(res.filter(r => r.targetYear).map(r => r.targetYear)),
    maxed: avg(res.map(r => +!!r.maxedYear)),
    recovered: avg(res.filter(r => r.maxedYear).map(r => +r.recovered)),
    greedyVsGreen: goldOf('greedy') / goldOf('green'),
    greedyRank,
    resGap: Math.max(...bySpec) / Math.min(...bySpec),
    qualityGap: byQ(0.6) / byQ(1.3),
    starving: avg(all.map(c => c.starvedYears)),
    living: avg(all.filter(c => c.alive).map(living)),
    res, all,
  };
}

if (args.includes("--ablate")) {} else if (!DETAIL) {
  console.log(`Games per scenario: ${RUNS}.  B = before fixes, A = after fixes\n`);
  console.log('Scenario'.padEnd(42) + 'team win    survive   target yr   maxed     greedy/green gold   greedy rank*   richest/poorest res   lowQ/highQ gold   starving yrs');
  for (const [name, strats] of SCENARIOS) {
    const b = stats(strats, {}), a = stats(strats, FIXES);
    const col = (k, fmt, w = 12) => `${fmt(b[k])}→${fmt(a[k])}`.padEnd(w);
    console.log(name.padEnd(42)
      + col('win', pct) + col('survive', pct, 10) + col('targetYear', f1) + col('maxed', pct, 10)
      + col('greedyVsGreen', f1, 20) + col('greedyRank', x => (isNaN(x) ? '-' : x.toFixed(2)), 15)
      + col('resGap', f1, 22) + col('qualityGap', f1, 18) + col('starving', f1));
  }
  console.log('\n* greedy rank: where greedy countries finish on the Legacy Score (0 = 1st place, 1 = last place)');
} else {
  for (const [name, strats] of SCENARIOS) {
    const a = stats(strats, FIXES);
    console.log(`=== ${name} (fixed rules) ===`);
    console.log(`  team win ${pct(a.win)}, survive ${pct(a.survive)}, target first reached year ${f1(a.targetYear)}, meter maxed ${pct(a.maxed)} (recovered ${pct(a.recovered)}), living ${f1(a.living)}`);
    const all = a.all;
    for (const r of RES) {
      const l = all.filter(c => c.spec === r);
      if (l.length) console.log(`   ${r.padEnd(7)} survive ${pct(avg(l.map(c => +c.alive)))}, end gold ${f1(avg(l.filter(c => c.alive).map(c => c.gold)))}`);
    }
  }
}

// --ablate: turn on one fix at a time to see what each one does
if (args.includes('--ablate')) {
  const scen = [['All green, 8p', rep('green', 8)], ['All balanced, 8p', rep('balanced', 8)], ['7 green + 1 greedy', [...rep('green', 7), 'greedy']]];
  for (const [name, strats] of scen) {
    console.log(`\n${name}`);
    for (const k of ['none', ...Object.keys(FIXES), 'all']) {
      const fx = k === 'none' ? {} : k === 'all' ? FIXES : { [k]: FIXES[k] };
      const s = stats(strats, fx);
      console.log(`  ${k.padEnd(11)} win ${pct(s.win)} target yr ${f1(s.targetYear)} starving ${f1(s.starving)} living ${f1(s.living)} resGap ${f1(s.resGap)} qGap ${f1(s.qualityGap)} greedy/green ${f1(s.greedyVsGreen)}`);
    }
  }
}
