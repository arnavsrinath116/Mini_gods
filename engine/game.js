// The game engine. Holds the full secret state of one game and hands each player
// only what they are allowed to see (viewFor).
import { generateMap, mulberry32, hashSeed } from '../shared/mapgen.js';
import { RES, RES_NAMES, RULES as R, SEVERITY, DISASTERS, UPGRADES, UPGRADE, SERVICE_CATS, POLICIES, SUMMIT, MOTIONS, MOTION } from '../shared/rules.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const between = (rng, [a, b]) => a + rng() * (b - a);
const pairKey = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);
const emptyBundle = () => ({ gold: 0, agri: 0, coal: 0, oil: 0, copper: 0 });
const r1 = x => Math.round(x * 10) / 10;

function shuffle(rng, a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// Fix 2: deal starting resources like cards so every resource shows up
function dealSpecs(rng, n) {
  if (n === 3) return shuffle(rng, ['agri', 'coal', 'copper']);
  const out = [];
  while (out.length < n) out.push(...shuffle(rng, [...RES]));
  return shuffle(rng, out.slice(0, n));
}

export class Game {
  /** players: [{ id, name }] in seat order. settings: { years } */
  constructor(players, settings = {}) {
    const years = settings.years === 15 ? 15 : R.years;
    this.settings = { years, speed: years === 15 ? 2 : 1, hold: years === 15 ? 2 : R.holdYears };
    this.seed = Math.random().toString(36).slice(2, 10);
    const rng = this.rng = mulberry32(hashSeed(this.seed + '|game'));
    this.map = generateMap({ seed: this.seed, players: players.length });
    const N = this.N = players.length;
    const avgArea = this.map.countries.reduce((s, c) => s + c.area, 0) / N;
    const specs = dealSpecs(rng, N);

    this.countries = players.map((p, i) => {
      const island = this.map.countries[i];
      const spec = specs[i];
      const qTier = rng() < 0.3 ? 0 : rng() < 0.6 ? 1 : 2;         // Low 30%, Normal 42%, High 28%
      const tier = R.qualityTiers[qTier];
      // Location: islands near the poles have richer mineral deposits; middle latitudes farm better
      const lat = Math.abs(island.latitude - 0.5) * 2;
      const loc = between(rng, R.location) * (spec === 'agri' ? 1.15 - lat * 0.3 : 0.85 + lat * 0.3);
      const reserves = {};
      for (const r of ['coal', 'oil', 'copper']) reserves[r] = Math.round(r === spec ? R.reserves[r] * loc * tier.amount : R.otherReserve);
      const pop = Math.round(R.basePop * island.area / avgArea);
      const landUse = spec === 'agri' ? { agri: 100, coal: 0, oil: 0, copper: 0 } : { agri: 30, coal: 0, oil: 0, copper: 0, [spec]: 70 };
      const stock = { agri: Math.round(pop * R.foodPerPop * R.startFoodYears), coal: 70, oil: 20, copper: 20 };
      stock[spec] += 100;
      return {
        id: i, playerId: p.id, playerName: p.name, name: island.name,
        alive: true, spec, qTier, locMult: r1(loc), mine: Math.round(between(rng, R.goldMine)),
        gold: R.startGold, pop, startPop: pop, popCap: Math.round(pop * R.popCapMult),
        env: { air: R.startEnv, land: R.startEnv, water: R.startEnv },
        stock, reserves, landUse,
        policies: { tax: 'normal', work: 'normal', env: 'standard', family: 'neutral' },
        cutCorners: false, upgrades: [], retrained: null, buildCost: 0,
        energyRatio: 1, weather: 1, shortfall: 0, disaster: null,
        contributed: 0, feesPaid: 0, dividends: 0, aidGiven: 0, delivered: { amount: 0, qsum: 0 },
        lastCo2: 0, gdp: 0, poverty: 50, lastIncome: 0, lastReport: null, trend: [],
        ready: false, elimYear: null, cause: null,
      };
    });
    for (const c of this.countries) { c.gdp = this.gdpOf(c, null); c.poverty = this.povertyOf(c); this.recordTrend(c, 0); }

    this.year = 1;
    this.warming = R.warming0;
    this.climate = R.climate0;
    this.holdStreak = 0;
    this.contribYear = 0;
    this.history = [{ year: 0, warming: this.warming, climate: this.climate }];
    this.trades = [];          // { id, from, to, give, get, status, year }
    this.allyRequests = [];    // { from, to }
    this.alliances = new Set();
    this.chats = { public: [] };
    this.news = [];            // { year, text, to: countryId | null (public), kind }
    this.laws = [];            // motions passed at a Global Summit: they apply to every nation
    this.summit = null;        // the summit open this year: { year, motions, votes: { countryId: { motionId: 'yes'|'no' } } }
    this.summits = [];         // past summits: { year, results: [{ id, yes, no, abstain, passed }] }. Only totals: the ballot is secret.
    this.nextId = 1;
    this.over = false;
    this.result = null;
    this.rollWeather();
    this.addNews(null, `Year 1. Warming ${this.warming}, Climate ${this.climate}. Every nation runs on coal. Cool the planet in ${years} years, or everyone loses.`, 'year');
    // solo: the human player never runs out of gold or goods
    for (const id of settings.unlimited || []) { const c = this.countryOf(id); if (c) c.unlimited = true; }
    for (const id of settings.bots || []) { const c = this.countryOf(id); if (c) c.bot = true; }
    this.deadline = null;     // when this year's timer runs out (ms), if the room has one
    this.refill();
  }

  /** Top up anyone with unlimited gold and goods. */
  refill() {
    for (const c of this.countries) if (c.unlimited && c.alive) {
      c.gold = Math.max(c.gold, R.unlimited);
      for (const r of RES) c.stock[r] = Math.max(c.stock[r], R.unlimited);
    }
  }

  // ---------- helpers ----------
  addNews(to, text, kind = 'info') { this.news.push({ year: this.year, text, to, kind, id: this.nextId++ }); }
  countryOf(playerId) { return this.countries.find(c => c.playerId === playerId); }
  alive() { return this.countries.filter(c => c.alive); }
  allied(a, b) { return this.alliances.has(pairKey(a, b)); }
  alliesOf(id) { return this.countries.filter(c => c.id !== id && this.allied(c.id, id)).map(c => c.id); }
  has(c, r) { return r === 'upgrades' ? false : c.upgrades.includes(r); }
  allowance() {
    const base = Math.max(R.allowanceEnd, R.allowanceStart - (this.year - 1) * R.allowanceStep * this.settings.speed);
    return this.law('tightcap') ? Math.max(5, base - 15) : base;
  }
  /** Has this Global Summit motion passed? */
  law(id) { return (this.laws || []).includes(id); }
  carbonFee() { return this.law('carbontax') ? 40 : R.carbonFee; }
  /** What an upgrade costs in gold now, after any summit discounts. */
  costOf(u) {
    let k = 1;
    if (this.law('greentech') && u.cat === 'Energy') k *= 0.7;
    if (this.law('education') && (u.cat === 'Education' || u.cat === 'Health')) k *= 0.6;
    return Math.round(u.cost * k);
  }
  isSummitYear(y) { return y % SUMMIT.every === 0 && y < this.settings.years; }
  nextSummit() { for (let y = this.year + 1; y < this.settings.years; y++) if (this.isSummitYear(y)) return y; return null; }
  quality(c) { return R.qualityTiers[Math.max(0, c.qTier - (c.cutCorners ? 1 : 0))]; }
  rating(c) { return c.delivered.amount > 0 ? c.delivered.qsum / c.delivered.amount : null; }

  /** What dirties land and water from around them (per year): litter from people who were never
   *  taught not to, dirty air settling as acid rain, dirty land washing into the water, and the shared sea. */
  envFactors(c, seaAvg = this.seaAverage()) {
    const has = id => c.upgrades.includes(id);
    const edu = (has('schools') ? R.eduSchools : 0) + (has('colleges') ? R.eduColleges : 0) + (has('university') ? R.eduUniversity : 0);
    const recycle = this.upSum(c, 'litterCut'), held = Math.min(0.8, this.upSum(c, 'runoffCut'));
    const litter = c.pop / 1000 * Math.max(0, 1 - edu) * Math.max(0, 1 - recycle);
    const sea = (seaAvg - c.env.water) * R.seaMix;
    return {
      edu: Math.min(1, edu), recycle: Math.min(1, recycle), held,
      litterLand: r1(litter * R.litterLand), litterWater: r1(litter * R.litterWater),
      fallout: r1(Math.max(0, 50 - c.env.air) * R.fallout),
      runoff: r1(Math.max(0, 50 - c.env.land) * R.runoff * (1 - held)),
      sea: r1(this.upSum(c, 'seaGuard') ? Math.max(0, sea) : sea),
    };
  }
  /** The sum of one effect over everything a country has built. */
  upSum(c, key) { return c.upgrades.reduce((s, u) => s + (+UPGRADE[u][key] || 0), 0); }
  seaAverage() {
    const a = this.alive();
    return a.length ? a.reduce((s, c) => s + c.env.water, 0) / a.length : 50;
  }

  living(c) {
    const env = (c.env.air + c.env.land + c.env.water) / 3;
    const services = c.upgrades.filter(u => SERVICE_CATS.includes(UPGRADE[u].cat)).length * 4;
    const work = { relaxed: 3, normal: 0, overtime: -4 }[c.policies.work] + (this.law('workweek') ? 3 : 0);
    return clamp(0.75 * env + services + work - c.shortfall * R.hungerLiving, 0, 100);
  }
  productivity(c) {
    const boosts = c.upgrades.reduce((s, u) => s + (UPGRADE[u].prod || 0), 0);
    const work = { relaxed: 0.9, normal: 1, overtime: 1.15 }[c.policies.work];
    return (0.5 + boosts) * (0.6 + 0.4 * this.living(c) / 100) * work;
  }
  cleanEnergy(c) { return c.upgrades.reduce((s, u) => s + (UPGRADE[u].clean || 0), 0); }
  eff(c, r) { return r === c.spec ? 1 : r === c.retrained ? R.retrainEff : r === 'agri' ? R.agriEff : R.otherEff; }
  /** p: what is produced this year, by good */
  energyNeed(c, p) { return c.pop * R.energyPerPop + RES.reduce((s, r) => s + (p[r] || 0) * R.energyPerUnit[r], 0); }
  gdpOf(c, produced) {
    const prod = produced ? RES.reduce((s, r) => s + produced[r] * R.refPrice[r], 0) : 0;
    return Math.round(prod + c.pop * R.taxPerPop);
  }
  povertyOf(c) {
    const perCap = c.gdp / Math.max(1, c.pop);
    const tax = { low: -4, normal: 0, high: 6 }[c.policies.tax];
    return Math.round(clamp(80 - 0.7 * this.living(c) - 8 * perCap + tax, 2, 95));
  }

  // Predicted production for the coming year (also used by the year-end resolution)
  production(c) {
    const workersK = c.pop * 0.5 * this.productivity(c) / 10;
    const d = c.disaster;
    const collapse = d && d.collapse ? (d.collapse === 1 ? 0.5 : 0) : 1;
    const disasterHit = d && !d.collapse ? 0.9 : 1;
    const out = (c.upgrades.includes('colleges') ? 1.15 : 1) * { lax: 1.1, standard: 1, strict: 0.9 }[c.policies.env]
      * (this.law('industry') ? 1.1 : 1) * (this.law('workweek') ? 0.92 : 1);
    const base = (1 - this.climate / 200) * c.energyRatio * collapse * disasterHit * out;
    const p = {};
    for (const r of RES) {
      let amt = workersK * (c.landUse[r] / 100) * R.yield[r] * this.eff(c, r) * base;
      // Farms need less energy than mines: an energy shortage only hurts them half as much
      if (r === 'agri') amt *= c.weather * (d && d.type === 'drought' ? 0.7 : 1) * (0.5 + 0.5 * c.energyRatio) / c.energyRatio;
      if (r === c.spec && c.cutCorners) amt *= R.cutCornersOutput;
      if (r !== 'agri' && this.law('mining')) amt *= 0.8;
      if (r !== 'agri') amt = Math.min(amt, c.reserves[r]);
      p[r] = Math.max(0, amt);
    }
    return p;
  }

  recordTrend(c, year) {
    (c.trend ||= []).push({ year, pop: c.pop, living: Math.round(this.living(c)), air: Math.round(c.env.air), land: Math.round(c.env.land), water: Math.round(c.env.water), co2: Math.round(c.lastCo2) });
  }

  rollWeather() {
    for (const c of this.alive()) c.weather = r1(between(this.rng, R.weather));
  }

  // ---------- player actions ----------
  act(playerId, a) {
    if (this.over) return { error: 'The game is over.' };
    const c = this.countryOf(playerId);
    if (!c) return { error: 'You are not in this game.' };
    const needAlive = !['chat'].includes(a.type);
    if (needAlive && !c.alive) return { error: 'Your country has collapsed. You can still chat.' };
    const fn = this['do_' + a.type];
    if (!fn) return { error: 'Unknown action.' };
    // a finished year is locked in: only talking is still allowed (computer rulers still answer offers)
    if (c.ready && !c.bot && !['chat', 'ready', 'vote'].includes(a.type)) return { error: 'Your year is locked in. Wait for the next one.' };
    try { const res = fn.call(this, c, a) || { ok: true }; this.refill(); return res; }
    catch (e) { console.error(e); return { error: 'Something went wrong.' }; }
  }

  do_setLandUse(c, { landUse }) {
    const lu = {};
    let sum = 0;
    for (const r of RES) { lu[r] = clamp(Math.round(Number(landUse?.[r]) || 0), 0, 100); sum += lu[r]; }
    if (sum !== 100) return { error: 'Land use must add up to 100%.' };
    c.landUse = lu;
  }
  do_setPolicy(c, { key, value }) {
    if (key === 'cutCorners') { c.cutCorners = !!value; return; }
    if (!POLICIES[key] || !(value in POLICIES[key].options)) return { error: 'Unknown policy.' };
    c.policies[key] = value;
  }
  do_retrain(c, { resource }) {
    if (c.spec !== 'coal') return { error: 'Only coal countries can retrain workers.' };
    if (!c.upgrades.includes('schools')) return { error: 'Build Public schools first.' };
    if (c.retrained) return { error: 'Your workers are already retrained.' };
    if (!['agri', 'oil', 'copper'].includes(resource)) return { error: 'Pick agriculture, oil & gas or copper.' };
    c.retrained = resource;
    if (resource !== 'agri') c.reserves[resource] += Math.round(R.reserves[resource] * 0.5);
    this.addNews(c.id, `Your coal workers retrained for ${RES_NAMES[resource]} (${R.retrainEff * 100}%).`, 'good');
  }
  do_build(c, { id }) {
    const u = UPGRADE[id];
    if (!u) return { error: 'Unknown upgrade.' };
    if (c.upgrades.includes(id)) return { error: 'Already built.' };
    if (u.ok && !u.ok(c)) return { error: `Requires: ${u.req}.` };
    const cost = this.costOf(u);
    if (c.gold < cost) return { error: `Not enough gold (need ${cost}).` };
    const mat = u.mat || {};
    for (const r in mat) if (c.stock[r] < mat[r]) return { error: `Not enough ${RES_NAMES[r]} (need ${mat[r]}).` };
    c.gold -= cost;
    for (const r in mat) c.stock[r] -= mat[r];
    c.upgrades.push(id); c.buildCost += cost;
    this.addNews(c.id, `Built ${u.name}.`, 'good');
  }
  do_contribute(c, { bundle }) {
    const b = this.cleanBundle(bundle);
    if (!b) return { error: 'Enter amounts to contribute.' };
    if (!this.canAfford(c, b)) return { error: 'You don’t have that much.' };
    let value = b.gold;
    c.gold -= b.gold;
    for (const r of RES) { c.stock[r] -= b[r]; value += b[r] * R.refPrice[r]; }
    c.contributed += value; this.contribYear += value;
    this.addNews(c.id, `You gave ${Math.round(value)} gold worth to the crisis fund, in secret.`, 'good');
  }
  do_payDisaster(c, { amount }) {
    const d = c.disaster;
    if (!d) return { error: 'No disaster to fix.' };
    const left = this.disasterLeft(d);
    const pay = Math.min(left, Math.floor(Number(amount) || left), c.gold);
    if (pay <= 0) return { error: 'Not enough gold.' };
    c.gold -= pay; d.paid += pay;
    this.checkDisasterFixed(c);
  }
  do_sendAid(c, { to, amount }) {
    const t = this.countries[to];
    if (!t || !t.alive || t.id === c.id) return { error: 'Pick another country.' };
    if (!t.disaster) return { error: `${t.name} has no disaster to fix.` };
    const pay = Math.min(this.disasterLeft(t.disaster), Math.floor(Number(amount) || 0), c.gold);
    if (pay <= 0) return { error: 'Enter an amount of gold you have.' };
    c.gold -= pay; t.disaster.paid += pay; c.aidGiven += pay;
    this.addNews(c.id, `You sent ${pay} gold of disaster aid to ${t.name}.`, 'good');
    this.addNews(t.id, `${c.name} sent you ${pay} gold of disaster aid.`, 'good');
    this.checkDisasterFixed(t);
  }
  do_offerTrade(c, { to, give, get }) {
    const pub = to === 'all' || to === null;
    const t = pub ? null : this.countries[to];
    if (!pub && (!t || !t.alive || t.id === c.id)) return { error: 'Pick another country.' };
    const g = this.cleanBundle(give, true), w = this.cleanBundle(get, true);
    if (!g || !w) return { error: 'Amounts must be whole numbers.' };
    if (this.bundleEmpty(g) && this.bundleEmpty(w)) return { error: 'The offer is empty.' };
    if (!this.canAfford(c, g)) return { error: 'You don’t have what you’re offering.' };
    if (pub && this.trades.filter(o => o.from === c.id && o.public && o.status === 'pending').length >= 3) return { error: 'You already have 3 public offers up. Withdraw one first.' };
    const offer = { id: this.nextId++, from: c.id, to: pub ? null : t.id, public: pub, give: g, get: w, status: 'pending', year: this.year };
    this.trades.push(offer);
    if (pub) this.addNews(null, `${c.name} posted a public trade offer.`, 'trade');
    else this.addNews(t.id, `${c.name} sent you a trade offer.`, 'trade');
    return { ok: true, id: offer.id };
  }
  do_respondTrade(c, { id, accept }) {
    const o = this.trades.find(t => t.id === id && t.status === 'pending');
    if (!o || (o.public ? o.from === c.id : o.to !== c.id)) return { error: 'That offer is no longer available.' };
    const from = this.countries[o.from];
    if (!accept) {
      if (o.public) return;              // a public offer stays up for the others
      o.status = 'declined';
      this.addNews(from.id, `${c.name} declined your trade offer.`, 'trade');
      return;
    }
    if (!from.alive) { o.status = 'cancelled'; return { error: 'That country has collapsed.' }; }
    if (!this.canAfford(from, o.give)) { o.status = 'failed'; return { error: `${from.name} no longer has what they offered.` }; }
    if (!this.canAfford(c, o.get)) return { error: 'You don’t have what they asked for.' };
    o.q = { give: this.qualityOf(from, o.give), get: this.qualityOf(c, o.get) };
    this.transfer(from, c, o.give);
    this.transfer(c, from, o.get);
    o.status = 'accepted';
    if (o.public) o.to = c.id;
    this.addNews(from.id, o.public ? `${c.name} took your public trade offer.` : `${c.name} accepted your trade.`, 'trade');
  }
  do_cancelTrade(c, { id }) {
    const o = this.trades.find(t => t.id === id && t.status === 'pending' && t.from === c.id);
    if (!o) return { error: 'Offer not found.' };
    o.status = 'cancelled';
  }
  do_allyRequest(c, { to }) {
    const t = this.countries[to];
    if (!t || !t.alive || t.id === c.id) return { error: 'Pick another country.' };
    if (this.allied(c.id, t.id)) return { error: 'Already allied.' };
    const back = this.allyRequests.find(r => r.from === t.id && r.to === c.id);
    if (back) return this.do_allyRespond(c, { from: t.id, accept: true });
    if (this.allyRequests.some(r => r.from === c.id && r.to === t.id)) return { error: 'Request already sent.' };
    this.allyRequests.push({ from: c.id, to: t.id });
    this.addNews(t.id, `${c.name} secretly asked to form an alliance with you.`, 'ally');
  }
  do_allyRespond(c, { from, accept }) {
    const i = this.allyRequests.findIndex(r => r.from === from && r.to === c.id);
    if (i < 0) return { error: 'Request not found.' };
    this.allyRequests.splice(i, 1);
    const f = this.countries[from];
    if (accept && f.alive) {
      const key = pairKey(c.id, f.id);
      this.alliances.add(key);
      this.chats[key] ||= [];
      this.addNews(f.id, `${c.name} accepted your alliance.`, 'ally');
      this.addNews(c.id, `You are now allied with ${f.name}.`, 'ally');
    } else {
      this.addNews(f.id, `${c.name} declined your alliance request.`, 'ally');
    }
  }
  do_leaveAlliance(c, { with: other }) {
    const key = pairKey(c.id, other);
    if (!this.alliances.has(key)) return { error: 'Not allied.' };
    this.alliances.delete(key);
    this.addNews(other, `${c.name} ended your alliance.`, 'ally');
    this.addNews(c.id, `You ended your alliance with ${this.countries[other].name}.`, 'ally');
  }
  do_chat(c, { channel, text }) {
    text = String(text || '').trim().slice(0, 300);
    if (!text) return { error: 'Empty message.' };
    if (channel !== 'public') {
      const [a, b] = String(channel).split('-').map(Number);
      if (![a, b].includes(c.id) || !this.alliances.has(channel)) return { error: 'You can only chat privately with allies.' };
    }
    const log = this.chats[channel] ||= [];
    log.push({ from: c.id, name: c.name, player: c.playerName, text, year: this.year, id: this.nextId++ });
    if (log.length > 300) log.shift();
  }
  do_ready(c, { ready }) {
    if (!ready) return c.ready ? { error: 'Your year is locked in. It can’t be taken back.' } : { ok: true };
    if (c.ready) return { ok: true };
    c.ready = true;
    if (this.alive().every(x => x.ready)) this.resolveYear();
  }
  forceEndYear() { if (!this.over) { this.resolveYear(); this.refill(); } }

  // ---------- bundle helpers ----------
  cleanBundle(b, allowEmpty = false) {
    const out = emptyBundle();
    for (const k in out) {
      const v = Number(b?.[k] || 0);
      if (!Number.isFinite(v) || v < 0) return null;
      out[k] = Math.floor(v);
    }
    return allowEmpty || !this.bundleEmpty(out) ? out : null;
  }
  bundleEmpty(b) { return Object.values(b).every(v => v === 0); }
  /** The quality each good in a bundle arrives at: a seller's specialty at its real quality, the rest Normal. */
  qualityOf(c, b) {
    const out = {};
    for (const r of RES) if (b[r] > 0) { const t = r === c.spec ? this.quality(c) : R.qualityTiers[1]; out[r] = { name: t.name, q: t.q }; }
    return out;
  }
  canAfford(c, b) { return c.gold >= b.gold && RES.every(r => c.stock[r] >= b[r]); }
  transfer(from, to, b) {
    from.gold -= b.gold; to.gold += b.gold;
    const notes = [];
    for (const r of RES) {
      if (!b[r]) continue;
      from.stock[r] -= b[r];
      // Fix 4: the quality of the seller's specialty is revealed on delivery
      const tier = r === from.spec ? this.quality(from) : R.qualityTiers[1];
      const got = Math.round(b[r] * tier.q);
      to.stock[r] += got;
      if (r === from.spec) {
        from.delivered.amount += b[r]; from.delivered.qsum += b[r] * tier.q;
        notes.push(`${b[r]} ${RES_NAMES[r]} (${tier.name} quality, worth ${got})`);
      } else notes.push(`${b[r]} ${RES_NAMES[r]}`);
    }
    if (b.gold) notes.unshift(`${b.gold} gold`);
    if (notes.length) this.addNews(to.id, `Received from ${from.name}: ${notes.join(', ')}.`, 'trade');
  }

  // ---------- disasters ----------
  disasterLeft(d) { return Math.max(0, Math.ceil(d.cost * (d.collapse ? R.lateFixMult : 1) * (this.law('relief') ? 0.6 : 1) - d.paid)); }
  checkDisasterFixed(c) {
    if (c.disaster && this.disasterLeft(c.disaster) <= 0) {
      this.addNews(null, `${c.name} has recovered from its ${c.disaster.name.toLowerCase()}.`, 'good');
      c.disaster = null;
    }
  }
  spawnDisasters() {
    for (const c of this.alive()) {
      if (c.disaster) continue;
      const dirty = Math.min(c.env.air, c.env.water) < 25 ? 1.5 : 1;
      if (this.rng() >= R.disasterBase * (1 + this.climate / 50) * dirty) continue;
      const severe = this.rng() < 0.3;
      const sev = severe ? SEVERITY.severe : SEVERITY.mild;
      const t = DISASTERS[Math.floor(this.rng() * DISASTERS.length)];
      c.disaster = {
        type: t.id, name: t.name, env: t.env, severity: severe ? 'severe' : 'mild',
        cost: Math.round(between(this.rng, sev.cost) * (1 + this.climate / 100)),
        deadline: sev.deadline, collapse: 0, paid: 0,
      };
      this.addNews(null, `⚠️ ${c.name}: ${t.name} (${sev.name.toLowerCase()}). ${c.disaster.cost} gold to fix, ${sev.deadline} years left.`, 'disaster');
    }
  }

  // ---------- end of year ----------
  resolveYear() {
    const N = this.N, speed = this.settings.speed;
    const alive = this.alive();
    let co2Total = 0;
    const allowance = this.allowance();
    const seaAvg = this.seaAverage();   // the sea is shared: measured before anyone changes it this year

    for (const c of alive) {
      const L0 = this.living(c);
      // 1. Production
      const p = this.production(c);
      for (const r of RES) { c.stock[r] += p[r]; if (r !== 'agri') c.reserves[r] = Math.max(0, c.reserves[r] - p[r]); }
      const produced = RES.reduce((s, r) => s + p[r], 0);

      // 2. Food
      const foodNeed = c.pop * R.foodPerPop;
      const food = Math.min(c.stock.agri, foodNeed);
      c.stock.agri -= food;
      c.stock.agri *= 1 - R.spoil;
      c.shortfall = 1 - food / foodNeed;

      // 3. Energy: clean energy first, then burn coal, then oil & gas
      const need = this.energyNeed(c, p);
      let energy = Math.min(this.cleanEnergy(c), need), co2 = 0;
      for (const f of ['coal', 'oil']) {
        const want = (need - energy) / R.fuel[f].energy;
        if (want <= 0) break;
        const use = Math.min(c.stock[f], want);
        c.stock[f] -= use; energy += use * R.fuel[f].energy; co2 += use * R.fuel[f].co2;
      }
      const pollMult = { lax: 1.4, standard: 1, strict: 0.6 }[c.policies.env] * (c.cutCorners ? R.cutCornersPollution : 1) * (this.law('industry') ? 1.25 : 1);
      c.energyRatio = clamp(energy / Math.max(1, need), 0.3, 1);
      c.lastCo2 = co2; co2Total += co2;

      // 4. Gold
      const L = this.living(c);
      const taxMult = { low: 0.75, normal: 1, high: 1.3 }[c.policies.tax] * (c.upgrades.includes('roads') ? 1.1 : 1);
      const taxes = (R.fixedIncome + c.pop * R.taxPerPop * (0.5 + L / 100)) * taxMult;
      const tourism = L >= R.goodLiving ? c.pop * R.tourismPerPop : 0;
      const mined = c.mine * (1 - this.climate / 200);
      const running = c.pop * R.servicesPerPop * (c.upgrades.includes('roads') ? 0.9 : 1) + c.buildCost * R.upkeepRate;
      c.gold += taxes + tourism + mined - running;
      let treasury = 0;
      // no hoarding upkeep on the solo player's endless gold
      if (c.gold > R.treasuryAbove && !c.unlimited) { treasury = (c.gold - R.treasuryAbove) * R.treasuryRate; c.gold -= treasury; }
      // summit levies: paid from what a nation has, never into debt
      const levy = this.law('levy') ? Math.min(150, Math.max(0, Math.floor(c.gold))) : 0;
      c.gold -= levy; c.contributed += levy; this.contribYear += levy;
      const relief = this.law('relief') ? Math.min(60, Math.max(0, Math.floor(c.gold))) : 0;
      c.gold -= relief;
      c.lastReport = {
        produced: Object.fromEntries(RES.map(r => [r, Math.round(p[r])])), foodNeed: Math.round(foodNeed), shortfall: r1(c.shortfall),
        energyNeed: Math.round(need), cleanEnergy: this.cleanEnergy(c), energyRatio: r1(c.energyRatio), co2: Math.round(co2),
        taxes: Math.round(taxes), tourism: Math.round(tourism), mined: Math.round(mined), running: Math.round(running), treasury: Math.round(treasury),
        levy, relief,
      };
      c.gdp = this.gdpOf(c, p);

      // 5. Environment
      const cd = this.climate / 50;
      const has = id => c.upgrades.includes(id);
      const f = this.envFactors(c, seaAvg);
      c.lastReport.env = f;
      const up = k => this.upSum(c, k), cut = k => Math.max(0, 1 - up(k)) * (k !== 'airCut' && this.law('mining') ? 0.5 : 1);
      c.env.air += 2 + up('air') - co2 * 0.1 * pollMult * cut('airCut') - cd;
      c.env.land += R.envHeal + up('land') - (p.coal * 0.04 + p.copper * 0.04) * pollMult * cut('mineCut') - (c.landUse.agri > 60 && !up('farmOk') ? 1 : 0) - cd
        - f.litterLand - f.fallout;
      c.env.water += R.envHeal + up('water') - (p.copper * 0.04 + p.oil * 0.03) * pollMult * cut('waterCut') - cd
        - f.litterWater - f.fallout - f.runoff + f.sea;
      if (c.disaster) c.env[c.disaster.env] -= SEVERITY[c.disaster.severity].envHit;
      for (const k in c.env) c.env[k] = r1(clamp(c.env[k], 0, 100));

      // 6. Population
      const g = (this.living(c) - 30) / 400
        + (has('clinics') ? 0.005 : 0)
        + { encourage: 0.01, neutral: 0, limit: -0.01 }[c.policies.family]
        + { low: 0.005, normal: 0, high: -0.008 }[c.policies.tax]
        - c.shortfall * R.hungerGrowth;
      c.pop = Math.round(clamp(c.pop * (1 + g), 100, c.popCap));
      c.poverty = this.povertyOf(c);
      c.lastReport.livingBefore = Math.round(L0);
      this.recordTrend(c, this.year);
    }

    // 7. Carbon fee & dividend (Fix 5)
    let pool = 0;
    for (const c of alive) {
      const over = Math.max(0, c.lastCo2 - allowance);
      const fee = Math.round(over * this.carbonFee());
      if (fee > 0) { c.gold -= fee; c.feesPaid += fee; pool += fee; }
      c.lastReport.fee = fee;
    }
    const under = alive.filter(c => c.lastCo2 < allowance);
    let toFund = pool / 2;
    if (under.length && pool > 0) {
      const each = Math.floor(pool / 2 / under.length);
      for (const c of under) { c.gold += each; c.dividends += each; c.lastReport.dividend = each; }
    } else toFund = pool;

    // 8. Global meters (Fix 6 and 7)
    const emergency = this.warming >= R.emergencyAt;
    let cleanup = (this.contribYear + toFund) / R.mitigationCost;
    if (emergency) cleanup *= R.emergencyMult;
    let dW = (co2Total * R.co2ToWarming - cleanup) / N + R.drift;
    dW = Math.max(dW, -R.maxDrop * (emergency ? R.emergencyMult : 1));
    this.warming = r1(clamp(this.warming + dW * speed, 0, 100));
    const dC = (this.warming - this.climate) * R.climateFollow + Math.max(0, this.warming - 50) * 0.1;
    this.climate = r1(clamp(this.climate + dC * speed, 0, 100));
    const onTarget = this.warming <= R.winWarming && this.climate <= R.winClimate;
    this.holdStreak = onTarget ? this.holdStreak + 1 : 0;
    this.history.push({ year: this.year, warming: this.warming, climate: this.climate, contributions: Math.round(this.contribYear + toFund) });
    this.contribYear = 0;

    // 9. Disaster deadlines, collapse, bankruptcy
    for (const c of alive) {
      const d = c.disaster;
      if (d) {
        if (d.collapse) d.collapse++;
        else if (--d.deadline <= 0) {
          d.collapse = 1;
          this.addNews(null, `🔥 ${c.name} is collapsing! ${this.disasterLeft(d)} gold can still save it.`, 'disaster');
        }
        if (d.collapse > R.collapseYears) { this.eliminate(c, 'collapsed after an unfixed disaster'); continue; }
      }
      if (c.gold < 0) this.eliminate(c, 'ran out of gold');
    }

    // 9b. The Global Summit closes: the votes are counted and passed motions apply from next year
    if (this.summit && this.summit.year === this.year) this.closeSummit();

    // 10. Next year or game over
    const ended = this.year;
    if (this.year >= this.settings.years || !this.alive().length) return this.endGame();
    this.year++;
    for (const c of this.alive()) c.ready = false;
    this.rollWeather();
    this.addNews(null, `📅 Year ${this.year}. Warming ${this.warming} (${dW >= 0 ? '+' : ''}${r1(dW * speed)}), Climate ${this.climate}.${onTarget ? ' On target!' : ''}${this.warming >= R.emergencyAt ? ' 🚨 Emergency: gifts count double.' : ''}`, 'year');
    for (const c of this.alive()) {
      const rep = c.lastReport;
      const net = rep.taxes + (rep.tourism || 0) + (rep.mined || 0) + (rep.dividend || 0) - rep.running - (rep.treasury || 0) - (rep.fee || 0) - (rep.levy || 0) - (rep.relief || 0);
      this.addNews(c.id, `Year ${ended}: ${net >= 0 ? '+' : '−'}${Math.abs(net).toLocaleString('en-US')} gold. Details in your Nation.`, 'report');
      if (rep.shortfall > 0.05) this.addNews(c.id, `🍞 Hunger: ${Math.round(rep.shortfall * 100)}% of your food was missing.`, 'bad');
      if (rep.energyRatio < 0.99) this.addNews(c.id, `⚡ Energy shortage: only ${Math.round(rep.energyRatio * 100)}% met, so output drops.`, 'bad');
      if (c.weather <= 0.75) this.addNews(c.id, `🌧️ Bad weather: farms at ${Math.round(c.weather * 100)}% this year.`, 'info');
      if (c.weather >= 1.2) this.addNews(c.id, `☀️ Great weather: farms at ${Math.round(c.weather * 100)}% this year.`, 'info');
    }
    this.spawnDisasters();
    if (this.isSummitYear(this.year)) this.openSummit();
  }

  // ---------- the Global Summit ----------
  openSummit() {
    const open = shuffle(this.rng, MOTIONS.filter(m => !this.law(m.id)).map(m => m.id)).slice(0, SUMMIT.motions);
    if (!open.length) return;
    this.summit = { year: this.year, motions: open, votes: {} };
    this.addNews(null, `🏛️ The Global Summit meets. Vote on: ${open.map(id => MOTION[id].name).join(', ')}. What passes applies to every nation from next year.`, 'summit');
  }
  /** A secret ballot: one Yes or No for every motion, cast once. */
  do_vote(c, { ballot }) {
    const s = this.summit;
    if (!s || s.year !== this.year) return { error: 'There is no summit this year.' };
    if (s.votes[c.id]) return { error: 'You have already cast your ballot.' };
    const b = {};
    for (const id of s.motions) {
      const v = ballot?.[id];
      if (v !== 'yes' && v !== 'no') return { error: 'Vote Yes or No on every motion.' };
      b[id] = v;
    }
    if (Object.keys(ballot).some(id => !s.motions.includes(id))) return { error: 'That motion is not on the table.' };
    s.votes[c.id] = b;
  }
  closeSummit() {
    const s = this.summit, voters = this.alive();
    const results = s.motions.map(id => {
      // count, then forget: no record is kept of how any nation voted
      const cast = voters.map(c => s.votes[c.id]?.[id]).filter(Boolean);
      const yes = cast.filter(v => v === 'yes').length, no = cast.length - yes;
      const passed = yes > no;
      if (passed) this.laws.push(id);
      return { id, yes, no, abstain: voters.length - cast.length, passed };
    });
    this.summits.push({ year: s.year, results });
    this.summit = null;
    this.addNews(null, `🏛️ Summit results: ${results.map(r => `${MOTION[r.id].name} ${r.passed ? 'passed' : 'failed'} (${r.yes}–${r.no})`).join('. ')}.`, 'summit');
  }

  eliminate(c, cause) {
    c.alive = false; c.cause = cause; c.elimYear = this.year; c.ready = false; c.disaster = null;
    for (const o of this.trades) if (o.status === 'pending' && (o.from === c.id || o.to === c.id)) o.status = 'cancelled';
    this.addNews(null, `💀 ${c.name} has ${cause} and is out of the game.`, 'disaster');
  }

  endGame() {
    this.over = true;
    const survivors = this.alive();
    const win = survivors.length > 0 && this.holdStreak >= this.settings.hold;
    const credit = c => c.contributed + c.feesPaid / 2;
    const avgC = Math.max(1, survivors.reduce((s, c) => s + credit(c), 0) / Math.max(1, survivors.length));
    const avgG = Math.max(1, survivors.reduce((s, c) => s + Math.max(0, c.gold), 0) / Math.max(1, survivors.length));
    for (const c of this.countries) {
      c.legacy = c.alive ? Math.round(this.living(c) + 20 * c.pop / c.startPop + 30 * credit(c) / avgC + 15 * Math.max(0, c.gold) / avgG) : 0;
    }
    const ranked = [...survivors].sort((a, b) => b.legacy - a.legacy).map(c => c.id);
    this.result = { win, ranked, holdStreak: this.holdStreak };
    this.addNews(null, win
      ? `🌍 The planet is saved! Global Warming ${this.warming}, Climate Change ${this.climate}. Every surviving country wins.`
      : `🌋 Time is up. The planet was not saved (Warming ${this.warming}, Climate ${this.climate}). Every country collapses. Everyone loses.`, 'year');
  }

  // ---------- saving & loading (so a server restart doesn't lose the game) ----------
  toJSON() {
    const { rng, map, alliances, ...rest } = this;
    return { ...rest, alliances: [...alliances] };
  }
  static fromJSON(data) {
    const g = Object.create(Game.prototype);
    Object.assign(g, data);
    g.alliances = new Set(data.alliances);
    g.laws ||= []; g.summits ||= []; g.summit ??= null;   // games saved before the summit existed
    g.map = generateMap({ seed: g.seed, players: g.N });
    g.rng = mulberry32(hashSeed(`${g.seed}|resume|${g.year}|${g.nextId}`));
    // such a game sitting in a summit year missed its vote: hold it now
    if (!g.over && !g.summit && g.isSummitYear(g.year) && !g.summits.some(x => x.year === g.year)) g.openSummit();
    return g;
  }

  // ---------- what one player is allowed to see ----------
  viewFor(playerId) {
    const me = this.countryOf(playerId);
    const allies = me ? this.alliesOf(me.id) : [];
    const pub = c => ({
      id: c.id, name: c.name, playerName: c.playerName, alive: c.alive, cause: c.cause, elimYear: c.elimYear,
      pop: c.pop, gdp: c.gdp, poverty: c.poverty, emissions: Math.round(c.lastCo2), living: Math.round(this.living(c)),
      rating: this.rating(c) === null ? null : r1(this.rating(c)),
      spec: c.spec, quality: this.quality(c).name,
      disaster: c.disaster ? { type: c.disaster.type, name: c.disaster.name, severity: c.disaster.severity, left: this.disasterLeft(c.disaster), deadline: c.disaster.deadline, collapse: c.disaster.collapse } : null,
      ready: c.ready,
      gifts: this.law('openbooks') ? Math.round(c.contributed) : null,
    });
    const full = c => ({
      ...pub(c), spec: c.spec, unlimited: !!c.unlimited, gold: Math.floor(c.gold), stock: Object.fromEntries(RES.map(r => [r, Math.floor(c.stock[r])])),
      reserves: Object.fromEntries(['coal', 'oil', 'copper'].map(r => [r, Math.floor(c.reserves[r])])),
      env: c.env, upgrades: c.upgrades,
    });
    const countries = this.countries.map(c => {
      if (me && c.id === me.id) return full(c);
      if (allies.includes(c.id) || this.over) return { ...full(c), ally: allies.includes(c.id) };
      return pub(c);
    });
    let mine = null;
    if (me) {
      const p = this.production(me);
      const produced = RES.reduce((s, r) => s + p[r], 0);
      mine = {
        ...full(me), qTier: me.qTier, quality: this.quality(me).name, baseQuality: R.qualityTiers[me.qTier].name,
        mine: me.mine, weather: me.weather, landUse: me.landUse, policies: me.policies, cutCorners: me.cutCorners,
        retrained: me.retrained, energyRatio: me.energyRatio, shortfall: me.shortfall, popCap: me.popCap,
        contributed: Math.round(me.contributed), feesPaid: me.feesPaid, dividends: me.dividends,
        productivity: r1(this.productivity(me)), cleanEnergy: this.cleanEnergy(me),
        forecast: {
          produced: Object.fromEntries(RES.map(r => [r, Math.round(p[r])])),
          foodNeed: Math.round(me.pop * R.foodPerPop),
          energyNeed: Math.round(this.energyNeed(me, p)),
          co2: Math.round(Math.max(0, this.energyNeed(me, p) - this.cleanEnergy(me))),
        },
        envFactors: this.envFactors(me),
        lastReport: me.lastReport, trend: me.trend || [],
        buildable: UPGRADES.map(u => ({ id: u.id, ok: !u.ok || u.ok(me), cost: this.costOf(u) })),
      };
    }
    const visibleChannels = ['public', ...(me ? allies.map(a => pairKey(me.id, a)) : [])];
    const chats = {};
    for (const ch of visibleChannels) chats[ch] = (this.chats[ch] || []).slice(-150);
    return {
      seed: this.seed, players: this.N, year: this.year, years: this.settings.years, hold: this.settings.hold,
      deadline: this.over ? null : this.deadline, now: Date.now(),
      warming: this.warming, climate: this.climate, holdStreak: this.holdStreak,
      emergency: this.warming >= R.emergencyAt, allowance: this.allowance(), carbonFee: this.carbonFee(),
      laws: this.laws, summits: this.summits, nextSummit: this.over ? null : this.nextSummit(),
      summit: this.summit && !this.over ? {
        year: this.summit.year, motions: this.summit.motions,
        myBallot: me ? this.summit.votes[me.id] || null : null,
        voted: Object.keys(this.summit.votes).filter(id => this.countries[id]?.alive).length,
        voters: this.alive().length,
      } : null,
      targets: { warming: R.winWarming, climate: R.winClimate, emergencyAt: R.emergencyAt },
      history: this.history,
      me: mine, myId: me ? me.id : null, allies,
      countries,
      trades: me ? this.trades.filter(t => (t.from === me.id || t.to === me.id || (t.public && t.status === 'pending'))
        && (t.status === 'pending' || (t.status === 'accepted' && t.year >= this.year - 1))).slice(-50)
        .map(t => ({ ...t, q: t.q || { give: this.qualityOf(this.countries[t.from], t.give), get: this.qualityOf(t.to != null ? this.countries[t.to] : me, t.get) } })) : [],
      allyRequests: me ? this.allyRequests.filter(r => r.to === me.id || r.from === me.id) : [],
      chats,
      news: this.news.filter(n => n.to === null || (me && n.to === me.id)).slice(-120),
      over: this.over,
      result: this.over ? {
        ...this.result,
        reckoning: this.countries.map(c => ({ id: c.id, name: c.name, playerName: c.playerName, alive: c.alive,
          contributed: Math.round(c.contributed), feesPaid: c.feesPaid, aidGiven: c.aidGiven, legacy: c.legacy,
          living: Math.round(this.living(c)), pop: c.pop, gold: Math.floor(c.gold) })),
      } : null,
    };
  }
}
