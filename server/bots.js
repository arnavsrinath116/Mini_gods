// Computer rulers for solo games. They play by the same rules as people, through game.act(),
// and only see what a player could see (they never peek at the human's stores).
import { RES, RULES as R, UPGRADE } from '../shared/rules.js';

export const BOT_PROFILES = [
  { name: 'Queen Ysolde', style: 'steward',  give: 0.22, margin: 0.92, ally: 0.8,
    build: ['solar', 'clinics', 'schools', 'watertreat', 'hydro', 'transit', 'forests', 'hospitals', 'wetlands', 'cleanwater', 'colleges', 'recycling', 'roads', 'scrubbers', 'university', 'evs', 'regen', 'reclaim', 'wastewater', 'oceanclean', 'nuclear'] },
  { name: 'Lord Brannoc', style: 'hoarder',  give: 0.02, margin: 1.15, ally: 0.5,
    build: ['roads', 'schools', 'colleges', 'clinics', 'solar', 'hospitals', 'university', 'hydro', 'scrubbers', 'watertreat', 'transit', 'reclaim', 'cleanwater', 'nuclear', 'recycling', 'forests', 'wastewater', 'wetlands', 'regen', 'evs', 'oceanclean'] },
  { name: 'Chancellor Mira', style: 'merchant', give: 0.1, margin: 1.05, ally: 0.65,
    build: ['roads', 'solar', 'schools', 'clinics', 'colleges', 'hydro', 'hospitals', 'watertreat', 'wastewater', 'transit', 'university', 'scrubbers', 'cleanwater', 'nuclear', 'reclaim', 'recycling', 'forests', 'wetlands', 'oceanclean', 'regen', 'evs'] },
  { name: 'Old Tavish', style: 'builder',  give: 0.12, margin: 1.0, ally: 0.7,
    build: ['schools', 'solar', 'clinics', 'hydro', 'watertreat', 'hospitals', 'forests', 'transit', 'recycling', 'colleges', 'wetlands', 'roads', 'cleanwater', 'regen', 'university', 'scrubbers', 'evs', 'oceanclean', 'reclaim', 'wastewater', 'nuclear'] },
];

const RESERVE = 900;                       // gold a bot never spends below
const price = r => (r === 'gold' ? 1 : R.refPrice[r]);
const valueOf = b => (b.gold || 0) + RES.reduce((s, r) => s + (b[r] || 0) * R.refPrice[r], 0);
const pick = (rng, a) => a[Math.floor(rng() * a.length)];

function needs(game, c) {
  const me = game.viewFor(c.playerId).me, f = me.forecast;
  const food = Math.max(0, Math.ceil(f.foodNeed * 1.15 - f.produced.agri));          // food to hold in stock
  const fuelNeed = Math.max(0, f.energyNeed - me.cleanEnergy);
  const fuelHave = c.stock.coal + c.stock.oil * 1.5;
  return { me, f, food, fuelNeed, fuelHave, foodShort: Math.max(0, food - c.stock.agri), fuelShort: Math.max(0, Math.ceil(fuelNeed * 1.1 - fuelHave)) };
}
/** How much of a resource this bot can spare without hurting itself. */
function spare(game, c, r) {
  const n = needs(game, c);
  if (r === 'agri') return Math.max(0, c.stock.agri - n.food);
  if (r === 'coal') return Math.max(0, c.stock.coal - Math.ceil(n.fuelNeed * 1.1));
  if (r === 'oil') return Math.max(0, c.stock.oil - (c.stock.coal < n.fuelNeed ? Math.ceil((n.fuelNeed - c.stock.coal) / 1.5) : 0));
  if (r === 'copper') return Math.max(0, c.stock.copper - 25);
  return Math.max(0, c.gold - RESERVE);
}

/** Should bot c accept this offer (it receives `get` side = o.give, pays o.get)? */
const NAMES = { gold: 'gold', agri: 'food', coal: 'coal', oil: 'oil & gas', copper: 'copper' };
/** Returns { ok, why }: why is what the ruler tells you when it says no. */
export function judgeTrade(game, c, profile, o) {
  const n = needs(game, c);
  for (const k of ['gold', ...RES]) {
    const can = k === 'gold' ? Math.max(0, c.gold - RESERVE) : spare(game, c, k);
    if ((o.get[k] || 0) > can) return { ok: false, why: can > 0 ? `We can only spare about ${Math.floor(can)} ${NAMES[k]}.` : `We can't spare any ${NAMES[k]} this year.` };
  }
  let inV = 0;
  for (const k of ['gold', ...RES]) {
    let v = (o.give[k] || 0) * price(k);
    if (k === 'agri' && n.foodShort) v *= 1.3;
    if ((k === 'coal' || k === 'oil') && n.fuelShort) v *= 1.3;
    if (k === 'copper' && c.stock.copper < 40) v *= 1.2;
    inV += v;
  }
  const outV = valueOf(o.get);
  if (inV >= outV * profile.margin) return { ok: true };
  const fair = Math.ceil(outV * profile.margin - inV + (o.give.gold || 0));
  return { ok: false, why: o.give && Object.keys(o.give).every(k => k === 'gold' || !o.give[k]) ? `Not worth it. Offer about ${fair} gold and we have a deal.` : 'That is not a fair price.' };
}
export const wantsTrade = (...a) => judgeTrade(...a).ok;

function chat(game, c, text) { game.act(c.playerId, { type: 'chat', channel: 'public', text }); }

/** One bot's whole year. Returns nothing; everything goes through game.act. */
export function botTurn(game, c, profile, human) {
  const rng = Math.random;
  const act = a => game.act(c.playerId, a);
  // withdraw last year's unanswered offers
  for (const t of game.trades) if (t.from === c.id && t.status === 'pending' && t.year < game.year) act({ type: 'cancelTrade', id: t.id });

  // 1. disasters first: a nation that doesn't fix one collapses
  if (c.disaster) {
    act({ type: 'payDisaster' });
    if (c.disaster) chat(game, c, pick(rng, [`${c.name} is struggling with a ${c.disaster.name.toLowerCase()}. Any aid would be remembered.`, `We can't cover the ${c.disaster.name.toLowerCase()} alone. Please send aid to ${c.name}.`]));
  }

  // 2. food and fuel: buy from other computer rulers, or ask the human
  let n = needs(game, c);
  const others = game.alive().filter(o => o.id !== c.id);
  const buy = (r, want) => {
    const unit = Math.ceil(R.refPrice[r] * 1.1);
    for (const o of others.filter(o => o.playerId !== human?.playerId).sort((a, b) => spare(game, b, r) - spare(game, a, r))) {
      const amt = Math.min(want, spare(game, o, r), Math.floor((c.gold - RESERVE) / unit));
      if (amt <= 0) continue;
      act({ type: 'offerTrade', to: o.id, give: { gold: amt * unit }, get: { [r]: amt } });
      const t = game.trades.at(-1);
      if (t?.status === 'pending' && t.from === c.id && t.to === o.id) game.act(o.playerId, { type: 'respondTrade', id: t.id, accept: true });
      want -= amt;
      if (want <= 0) return 0;
    }
    return want;
  };
  const askHuman = (r, want) => {
    if (!human || !human.alive || rng() < 0.4) return;
    const amt = Math.min(want, 60);
    const gold = Math.ceil(amt * R.refPrice[r] * (1.15 + rng() * 0.2));
    if (c.gold - gold < RESERVE) return;
    act({ type: 'offerTrade', to: human.id, give: { gold }, get: { [r]: amt } });
  };
  if (n.foodShort) { const left = buy('agri', n.foodShort); if (left) askHuman('agri', left); }
  n = needs(game, c);
  if (n.fuelShort) { const left = buy('coal', n.fuelShort); if (left) askHuman('coal', left); }

  // 3. build, keeping a reserve; copper from others if needed
  let asked = false;
  for (const id of profile.build) {
    if (c.upgrades.includes(id)) continue;
    const u = UPGRADE[id];
    if (c.gold - u.cost < RESERVE * 1.5) break;
    // buy whatever materials are missing, from the other rulers first
    let short = false;
    for (const [r, need] of Object.entries(u.mat || {})) {
      if (c.stock[r] >= need) continue;
      // a margin: low-quality goods arrive short
      const left = buy(r, Math.ceil((need - c.stock[r]) * 1.7));
      if (left) { if (!asked) { askHuman(r, left); asked = true; } short = true; break; }
    }
    if (short) continue;   // try something it can make from what it has
    const r = act({ type: 'build', id });
    if (r.ok) break;          // one building a year
  }

  // 4. land use: drift towards the specialty if food is comfortable, towards farms if not
  if (c.spec !== 'agri') {
    const lu = { ...c.landUse };
    const foodOk = c.stock.agri > n.food * 1.5;
    if (!foodOk && lu.agri < 60) { lu.agri += 10; lu[c.spec] -= 10; act({ type: 'setLandUse', landUse: lu }); }
    else if (foodOk && lu.agri > 20 && rng() < 0.4) { lu.agri -= 10; lu[c.spec] += 10; act({ type: 'setLandUse', landUse: lu }); }
  }
  if (profile.style === 'steward' && game.warming > 35 && c.policies.env !== 'strict' && c.gold > 3000) act({ type: 'setPolicy', key: 'env', value: 'strict' });
  if (profile.style === 'hoarder' && !c.cutCorners && game.year > 2) act({ type: 'setPolicy', key: 'cutCorners', value: true });

  // 5. the crisis fund (each in its own way)
  const surplus = c.gold - RESERVE * 2;
  const mult = game.warming >= game.viewFor(c.playerId).targets.emergencyAt ? 1.5 : 1;
  if (surplus > 0) {
    const amount = Math.floor(surplus * profile.give * mult);
    if (amount > 50) act({ type: 'contribute', bundle: { gold: amount } });
  }

  // 6. help others in trouble, sometimes
  for (const o of others) {
    if (!o.disaster || c.gold < RESERVE * 3) continue;
    const allied = game.allied(c.id, o.id);
    const chance = profile.style === 'steward' ? 0.6 : profile.style === 'hoarder' ? 0.05 : allied ? 0.5 : 0.2;
    if (rng() < chance) {
      const left = game.disasterLeft(o.disaster);
      const amount = Math.min(left, Math.floor((c.gold - RESERVE * 2) * 0.25));
      if (amount > 100) act({ type: 'sendAid', to: o.id, amount });
    }
  }

  // 7. now and then, ask the human for an alliance
  if (human?.alive && game.year >= 3 && !game.allied(c.id, human.id) && rng() < profile.ally * 0.12
      && !game.allyRequests.some(r => r.from === c.id && r.to === human.id)) act({ type: 'allyRequest', to: human.id });

  act({ type: 'ready', ready: true });
}

/** Public remarks at the start of a year: one or two rulers speak. */
export function yearTalk(game, bots) {
  const rng = Math.random;
  const speakers = bots.filter(b => b.c.alive).sort(() => rng() - 0.5).slice(0, rng() < 0.5 ? 1 : 2);
  const t = game.viewFor(speakers[0]?.c.playerId)?.targets;
  for (const { c, profile } of speakers) {
    const lines = [];
    if (game.warming >= (t?.emergencyAt ?? 45)) lines.push('Warming is at emergency levels. Every gift counts double now. Give what you can.', 'We are running out of time. The fund needs everyone.');
    else if (game.warming > (t?.warming ?? 20) + 10) lines.push(`Warming is ${game.warming}. We need it under ${t?.warming ?? 20}. That only happens if we all give.`, 'Burning coal is cheap today and ruinous tomorrow.');
    else lines.push('The numbers are moving the right way. Keep it up.', 'We might actually pull this off.');
    if (profile.style === 'hoarder') lines.push(`${c.name} gave generously to the fund this year. Did you?`, 'I gave plenty. Someone else is holding back.');
    if (profile.style === 'merchant') lines.push(`${c.name} is trading. Send me an offer.`, 'Copper, coal, food: I pay fair prices.');
    if (profile.style === 'steward') lines.push('Clean energy first. Solar pays for itself.', 'If a disaster hits you, say so. We help each other or we all go down.');
    chat(game, c, pick(rng, lines));
  }
}

/** Short replies when the human talks in public. */
export function replyTo(game, bots, text) {
  const alive = bots.filter(b => b.c.alive);
  if (!alive.length || Math.random() < 0.35) return;
  const { c, profile } = pick(Math.random, alive);
  const t = text.toLowerCase();
  let line;
  if (/food|grain|agri|hungry|farm/.test(t)) line = c.spec === 'agri' ? 'I grow food. Send me an offer with gold or copper.' : 'Food is tight here too. Try whoever farms.';
  else if (/coal|oil|fuel|energy/.test(t)) line = c.spec === 'coal' || c.spec === 'oil' ? `${c.name} has fuel to sell. Make me an offer.` : 'We need fuel ourselves.';
  else if (/copper/.test(t)) line = c.spec === 'copper' ? 'I have copper. Name your price.' : 'Copper is scarce here.';
  else if (/ally|alliance|team/.test(t)) line = profile.ally > 0.6 ? 'An alliance? Send me a request and I will think about it.' : 'I trust no one. Yet.';
  else if (/fund|give|contribut|donat/.test(t)) line = profile.style === 'hoarder' ? 'Of course I give. Lots. You will see at the Reckoning.' : 'I give every year. It is the only way we win.';
  else if (/help|aid|disaster/.test(t)) line = profile.style === 'steward' ? 'Tell me how much you need.' : 'Times are hard for everyone.';
  else line = pick(Math.random, ['Agreed.', 'We will see.', 'Interesting.', 'Talk is cheap. Trade is better.', 'Hm. Noted.']);
  chat(game, c, line);
}
