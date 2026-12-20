// Automated multiplayer test: starts the real server, connects 3 players over
// Socket.IO, plays a full game and checks lobby, secrets, trading, alliances,
// chat, reconnecting and the end screen. Run: npm test
import { spawn } from 'child_process';
import { io } from 'socket.io-client';
import assert from 'assert/strict';
import { UPGRADES, RES } from '../shared/rules.js';
import { generateMap, mulberry32, hashSeed } from '../shared/mapgen.js';
import { zoneIsland, D } from '../public/js/zoning.js';

const PORT = 3999 + Math.floor(Math.random() * 500);
const URL = `http://localhost:${PORT}`;
const DATA_FILE = `${(await import('os')).tmpdir()}/eco-test-${PORT}.json`;
let server;
async function startServer() {
  server = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, PORT: String(PORT), DATA_FILE }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((res, rej) => {
    server.stdout.on('data', d => { if (String(d).includes('server running')) res(); });
    server.on('exit', c => rej(new Error('server exited ' + c)));
  });
}
await startServer();

const wait = ms => new Promise(r => setTimeout(r, ms));
const emit = (s, ev, data) => new Promise(r => s.emit(ev, data, r));
let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };

function client(name) {
  const s = io(URL, { transports: ['websocket'], forceNew: true });
  const c = { s, name, lobby: null, view: null };
  s.on('room:update', l => { c.lobby = l; });
  s.on('game:state', v => { c.view = v; });
  c.act = (type, data = {}) => emit(s, 'game:action', { type, ...data });
  return c;
}
async function until(fn, what, ms = 3000) {
  const t = Date.now();
  while (!fn()) { if (Date.now() - t > ms) throw new Error('Timed out waiting for ' + what); await wait(20); }
}

try {
  // ---- Lobby ----
  const A = client('Arnav'), B = client('Bea'), C = client('Cam');
  await Promise.all([A, B, C].map(c => new Promise(r => c.s.on('connect', r))));
  const made = await emit(A.s, 'room:create', { name: 'Arnav' });
  ok(made.ok && /^[A-Z]{4}$/.test(made.code), 'room created with 4-letter code');
  const code = made.code;
  ok((await emit(B.s, 'room:join', { code: 'ZZZZ', name: 'Bea' })).error, 'bad code rejected');
  ok((await emit(B.s, 'room:join', { code, name: 'arnav' })).error, 'duplicate name rejected');
  const jb = await emit(B.s, 'room:join', { code: code.toLowerCase(), name: 'Bea' });
  ok(jb.ok, 'B joined (lowercase code)');
  ok((await emit(B.s, 'room:start', {})).error, 'non-host cannot start');
  ok((await emit(A.s, 'room:start', {})).error, 'cannot start with 2 players');
  const jc = await emit(C.s, 'room:join', { code, name: 'Cam' });
  ok(jc.ok, 'C joined');
  await until(() => A.lobby?.players.length === 3, 'lobby of 3');
  ok(A.lobby.hostId === A.lobby.you, 'A is host');
  ok((await emit(A.s, 'room:start', {})).ok, 'host started game');
  await until(() => A.view && B.view && C.view, 'game state for all');
  ok(A.view.deadline > A.view.now + 170000, 'a multiplayer year has a 3 minute timer');
  ok(A.view.countries.every(c => c.spec && c.quality), 'everyone can see each specialty and its quality');

  // ---- Secrets ----
  const [a, b, c] = [A, B, C].map(x => x.view.myId);
  ok(new Set([a, b, c]).size === 3, 'each player has their own country');
  ok(A.view.countries[b].gold === undefined && A.view.countries[b].stock === undefined, 'cannot see non-ally gold/stock');
  ok(A.view.me.gold === 5000, 'start with 5000 gold');
  ok(new Set([A, B, C].map(x => x.view.me.spec)).size === 3, '3 players get agri, coal, copper (one each)');
  ok(!JSON.stringify(A.view.countries[b]).includes('contributed'), 'contributions hidden');

  // ---- Trade (gold for specialty, quality revealed) ----
  const bSpec = B.view.me.spec;
  const r1 = await A.act('offerTrade', { to: b, give: { gold: 300 }, get: { [bSpec]: 30 } });
  ok(r1.ok, 'offer sent');
  ok((await A.act('offerTrade', { to: b, give: { gold: 999999 }, get: {} })).error, 'cannot offer gold you do not have');
  await until(() => B.view.trades.some(t => t.status === 'pending' && t.to === b), 'B sees offer');
  const offer = B.view.trades.find(t => t.status === 'pending');
  const aStockBefore = A.view.me.stock[bSpec];
  ok((await B.act('respondTrade', { id: offer.id, accept: true })).ok, 'B accepted');
  await until(() => A.view.me.gold === 4700, 'A paid 300');
  ok(A.view.me.stock[bSpec] > aStockBefore, 'A received goods');
  ok(A.view.countries[b].rating !== null, 'seller now has public rating');
  ok(A.view.news.some(n => n.text.includes('quality')), 'quality revealed on delivery');
  ok((await B.act('respondTrade', { id: offer.id, accept: true })).error, 'trade cannot be accepted twice');

  // ---- Alliances & chat ----
  ok((await A.act('chat', { channel: 'public', text: 'hello world' })).ok, 'public chat');
  ok((await A.act('chat', { channel: [a, c].sort().join('-'), text: 'psst' })).error, 'no private chat without alliance');
  await A.act('allyRequest', { to: c });
  await until(() => C.view.allyRequests.some(r => r.from === a), 'C sees ally request');
  ok(B.view.allyRequests.length === 0, 'B cannot see the A-C request');
  await C.act('allyRespond', { from: a, accept: true });
  await until(() => A.view.allies.includes(c), 'A allied with C');
  ok(A.view.countries[c].gold !== undefined, 'ally sees ally gold');
  ok(B.view.allies.length === 0 && B.view.countries[a].gold === undefined, 'alliance is secret from B');
  const key = [a, c].sort((x, y) => x - y).join('-');
  ok((await C.act('chat', { channel: key, text: 'secret plan' })).ok, 'ally private chat');
  await until(() => A.view.chats[key]?.length === 1, 'A gets private msg');
  ok(!B.view.chats[key] && !JSON.stringify(B.view).includes('secret plan'), 'B cannot read private chat');
  ok(B.view.chats.public.some(m => m.text === 'hello world'), 'B reads public chat');

  // ---- Build, policies, contribute ----
  ok((await A.act('build', { id: 'schools' })).ok, 'build schools');
  ok((await A.act('build', { id: 'nuclear' })).error, 'nuclear locked');
  ok((await A.act('setPolicy', { key: 'env', value: 'strict' })).ok, 'set policy');
  ok((await A.act('setLandUse', { landUse: { agri: 50, coal: 20, oil: 0, copper: 20 } })).error, 'land use must total 100');
  ok((await A.act('contribute', { bundle: { gold: 100 } })).ok, 'contribute');

  // ---- Reconnect mid-game ----
  B.s.disconnect();
  await until(() => A.lobby.players.find(p => p.name === 'Bea')?.connected === false, 'B shown offline');
  const B2 = client('Bea');
  await new Promise(r => B2.s.on('connect', r));
  const rj = await emit(B2.s, 'room:join', { code, name: 'Bea' });
  ok(rj.ok, 'B rejoined by name');
  await until(() => B2.view?.myId === b, 'B got their country back');
  ok((await emit(client('Zed').s, 'room:join', { code, name: 'Zed' })).error, 'strangers cannot join a started game');
  const players = [A, B2, C];

  // ---- Server restart mid-game: the game must resume where it was ----
  const before = { year: A.view.year, gold: A.view.me.gold, allies: A.view.allies.join(), chat: A.view.chats.public.length };
  server.removeAllListeners('exit');
  const exited = new Promise(r => server.on('exit', r));
  server.kill('SIGTERM');
  await exited;
  await startServer();
  for (const p of players) {
    const tok = { A: made.token, B2: rj.token, C: jc.token }[p === A ? 'A' : p === B2 ? 'B2' : 'C'];
    await until(() => p.s.connected, 'reconnect after restart', 8000);
    p.view = null;
    ok((await emit(p.s, 'room:join', { code, token: tok })).ok, 'rejoined after server restart');
  }
  await until(() => players.every(p => p.view), 'state after restart');
  ok(A.view.year === before.year && A.view.me.gold === before.gold, 'year and gold survived the restart');
  ok(A.view.allies.join() === before.allies && A.view.chats.public.length === before.chat, 'alliances and chat survived the restart');

  // ---- Play all 30 years with simple, cooperative behaviour ----
  let year = 1;
  while (!A.view.over) {
    for (const p of players) {
      const m = p.view.me;
      if (!m.alive) continue;
      if (m.disaster) await p.act('payDisaster', {});
      // feed yourself: buy food from the farmer if short
      const farmer = p.view.countries.find(x => x.alive && x.id !== m.id && (p.view.allies.includes(x.id) || true));
      if (m.forecast.produced.agri + m.stock.agri < m.forecast.foodNeed && farmer && m.gold > 800) {
        await p.act('offerTrade', { to: farmer.id, give: { gold: 300 }, get: { agri: 40 } });
      }
      for (const u of ['solar', 'transit', 'watertreat', 'clinics', 'hydro', 'roads']) if ((await p.act('build', { id: u })).ok) break;
      if (m.gold > 3000) await p.act('contribute', { bundle: { gold: Math.floor(m.gold * 0.25) } });
      // the Global Summit: everyone backs the first motion, and only the first player the second
      if (p.view.summit) {
        const [m1, m2, m3] = p.view.summit.motions;
        const ballot = { [m1]: 'yes', ...(m2 && { [m2]: p === players[0] ? 'yes' : 'no' }), ...(m3 && { [m3]: 'no' }) };
        ok((await p.act('vote', { ballot })).ok, `${p.name} casts a secret ballot at the year ${year} summit`);
      }
    }
    for (const p of players) for (const t of p.view.trades.filter(t => t.to === p.view.myId && t.status === 'pending')) await p.act('respondTrade', { id: t.id, accept: p.view.me.stock.agri > 80 });
    await wait(30);
    for (const p of players) if (p.view.me.alive) await p.act('ready', { ready: true });
    await until(() => A.view.over || A.view.year > year, `year ${year} to end`);
    year = A.view.year;
    if (year % 5 === 0 || A.view.over) {
      console.log(`  year ${String(A.view.year).padStart(2)}  warming ${A.view.warming}  climate ${A.view.climate}  ` +
        players.map(p => `${p.name}:${p.view.me.alive ? p.view.me.gold + 'g' : '💀'}`).join(' '));
    }
  }
  ok(A.view.result && Array.isArray(A.view.result.reckoning), 'game over with reckoning');
  ok(A.view.result.reckoning.every(r => typeof r.contributed === 'number'), 'contributions revealed at the end');
  ok((await A.act('build', { id: 'solar' })).error, 'no actions after game over');
  ok(A.view.summits.length === 5 && A.view.summits.map(x => x.year).join() === '5,10,15,20,25', 'a summit every 5 years: years 5, 10, 15, 20 and 25');
  ok(A.view.laws.length === 5 && A.view.summits.every(x => x.results[0].passed && (!x.results[1] || !x.results[1].passed)), 'what most nations back passes, what most oppose fails');
  console.log(`  result: ${A.view.result.win ? 'WIN' : 'LOSS'}, podium ${A.view.result.ranked.map(id => A.view.countries[id].name).join(', ')}`);

  // the clean-up upgrades each do their job: the same game, one year on, with and without each
  {
    const { Game } = await import('../server/game.js');
    const base = JSON.stringify(new Game([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }]));
    const after = (ups, tweak) => {
      const g = Game.fromJSON(JSON.parse(base)), c = g.countries[0];
      c.upgrades.push(...ups); tweak?.(g, c); g.resolveYear(); return c.env;
    };
    const plain = after([]);
    const heavy = (g, c) => { c.landUse = { agri: 80, coal: 10, oil: 5, copper: 5 }; };
    const dirtySea = (g, c) => { c.env.water = 70; for (const o of g.countries.slice(1)) o.env.water = 10; };
    ok(after(['forests']).air > plain.air && after(['forests']).land > plain.land, 'reforestation cleans air and land');
    ok(after(['scrubbers']).air > plain.air, 'scrubbers cut smoke');
    ok(after(['evs']).air >= plain.air + 3.9, 'electric vehicles clean the air');
    ok(after(['recycling']).land > plain.land && after(['recycling']).water > plain.water, 'recycling cuts litter');
    ok(after(['reclaim']).land > plain.land, 'mine reclamation cleans the land');
    ok(after(['regen'], heavy).land >= after([], heavy).land + 3.9, 'regenerative farming lets you farm hard');
    ok(after(['wetlands']).water > plain.water + 2, 'wetlands clean the water and hold back runoff');
    ok(after(['wastewater']).water >= plain.water, 'wastewater filters never hurt');
    ok(after(['oceanclean'], dirtySea).water > after([], dirtySea).water + 4, 'the cleanup fleet keeps dirty seas away');
    ok(UPGRADES.filter(u => ['Clean air', 'Clean land', 'Clean water'].includes(u.cat)).length === 9, 'three clean-up upgrades for air, land and water');
  }

  // every good builds something, a finished year is locked in, and offers show their quality
  {
    const { Game } = await import('../server/game.js');
    ok(RES.every(r => UPGRADES.filter(u => u.mat?.[r]).length >= 5), 'every good is needed for at least 5 buildings');
    ok(!UPGRADES.some(u => 'copper' in u && typeof u.copper === 'number'), 'copper is no longer the only building material');
    const g = new Game([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }], { bots: ['c'] });
    const [a, b, c] = g.countries;
    a.gold = 99999; a.stock.agri = 0;
    ok(/Agriculture/.test(g.act('a', { type: 'build', id: 'schools' }).error || ''), 'schools need food for the builders');
    a.stock.agri = 100;
    ok(g.act('a', { type: 'build', id: 'schools' }).ok && a.stock.agri === 60, 'building uses up its materials');
    b.stock.coal = 500;
    const offer = g.act('a', { type: 'offerTrade', to: b.id, give: { gold: 10 }, get: { coal: 5 } });
    const seen = g.viewFor('a').trades.find(t => t.id === offer.id);
    ok(seen.q.get.coal?.name === (b.spec === 'coal' ? g.quality(b).name : 'Normal'), 'an offer shows the quality of the goods');
    g.act('b', { type: 'respondTrade', id: offer.id, accept: false });
    ok(!g.viewFor('a').trades.some(t => t.id === offer.id), 'a declined offer leaves the list');
    ok(g.act('a', { type: 'ready', ready: true }).ok, 'end the year');
    ok(/locked in/.test(g.act('a', { type: 'build', id: 'solar' }).error || ''), 'no changes after ending the year');
    ok(/locked in/.test(g.act('a', { type: 'ready', ready: false }).error || ''), 'ending the year cannot be taken back');
    ok(g.act('a', { type: 'chat', channel: 'public', text: 'hi' }).ok, 'you can still chat while locked in');
    const o2 = g.act('a', { type: 'offerTrade', to: c.id, give: {}, get: {} });
    ok(o2.error, 'locked-in players cannot send offers');
    const o3 = g.act('b', { type: 'offerTrade', to: c.id, give: { gold: 5 }, get: {} });
    g.act('c', { type: 'ready', ready: true });
    ok(g.act('c', { type: 'respondTrade', id: o3.id, accept: true }).ok, 'computer rulers still answer offers after ending their year');
  }

  // the Global Summit: a vote every 5 years that changes the rules for every nation
  {
    const { Game } = await import('../server/game.js');
    const g = new Game([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }]);
    const [, , c] = g.countries;
    ok(!g.summit && g.viewFor('a').nextSummit === 5, 'the first summit is in year 5');
    ok(/no summit/.test(g.act('a', { type: 'vote', motion: 'carbontax', vote: 'yes' }).error || ''), 'no voting without a summit');
    g.year = 4;
    for (const x of ['a', 'b', 'c']) g.act(x, { type: 'ready', ready: true });
    ok(g.year === 5 && g.summit?.motions.length === 3, 'the summit opens in year 5 with three motions');
    const [m1, m2, m3] = g.summit.motions;
    const ballot = (v1, v2, v3) => ({ [m1]: v1, [m2]: v2, [m3]: v3 });
    ok(/every motion/.test(g.act('a', { type: 'vote', ballot: { [m1]: 'yes' } }).error || ''), 'a ballot needs a Yes or No on every motion');
    ok(g.act('a', { type: 'vote', ballot: { ...ballot('yes', 'yes', 'no'), nonsense: 'yes' } }).error, 'only motions on the table can be voted on');
    ok(g.act('a', { type: 'ready', ready: true }).ok && g.act('a', { type: 'vote', ballot: ballot('yes', 'yes', 'no') }).ok, 'a ballot can be cast after ending your year');
    ok(/already/.test(g.act('a', { type: 'vote', ballot: ballot('no', 'no', 'no') }).error || ''), 'a ballot is cast once and cannot be changed');
    g.act('b', { type: 'vote', ballot: ballot('yes', 'no', 'no') });
    const bv = g.viewFor('b').summit;
    ok(bv.voted === 2 && bv.voters === 3 && bv.myBallot[m2] === 'no' && !JSON.stringify(g.viewFor('c')).includes('"votes"'), 'everyone sees how many have voted, never how');
    for (const x of ['a', 'b', 'c']) g.act(x, { type: 'ready', ready: true });
    ok(!g.summit && g.laws.includes(m1) && !g.laws.includes(m2) && !g.laws.includes(m3), 'a motion passes with more Yes than No; a tie fails');
    const r0 = g.summits[0].results;
    ok(r0[0].yes === 2 && r0[0].abstain === 1 && r0.every(r => !('votes' in r)), 'only the totals are kept: the ballot stays secret forever');
    ok(!JSON.stringify(g).includes(`"${c.id}":{"${m1}"`), 'not even the saved game remembers who voted how');
    ok(g.viewFor('a').nextSummit === 10, 'the next summit is 5 years later');

    // each passed motion changes the rules for everyone
    const fresh = () => new Game([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }]);
    const h = fresh(), u = id => UPGRADES.find(x => x.id === id);
    h.laws = ['carbontax', 'tightcap', 'greentech', 'education'];
    ok(h.carbonFee() === 40 && h.allowance() === 45, 'carbon tax and tighter cap: fee 40, allowance 15 lower');
    ok(h.costOf(u('solar')) === 1050 && h.costOf(u('schools')) === 720 && h.costOf(u('roads')) === 1500, 'summit discounts on clean energy, schools and clinics only');
    h.countries[0].gold = 99999; h.countries[0].stock.copper = 100;
    h.act('a', { type: 'build', id: 'solar' });
    ok(h.countries[0].gold === 99999 - 1050, 'building charges the discounted price');
    const w = fresh(), base = w.living(w.countries[0]), prodBase = w.production(w.countries[0]);
    w.laws = ['workweek'];
    ok(w.living(w.countries[0]) === base + 3 && w.production(w.countries[0]).agri < prodBase.agri, 'a shorter work week: better living, less output');
    w.laws = ['mining'];
    const spec = w.countries.find(x => x.spec !== 'agri');
    w.laws = []; const before = w.production(spec)[spec.spec]; w.laws = ['mining'];
    ok(w.production(spec)[spec.spec] < before * 0.81, 'the mining moratorium cuts mining 20%');
    const l = fresh(); l.laws = ['levy', 'relief'];
    const gold0 = l.countries.map(x => x.gold); l.resolveYear();
    ok(l.countries.every(x => x.contributed >= 150 && x.lastReport.levy === 150 && x.lastReport.relief === 60), 'the climate levy and relief pact are paid every year');
    const d = { cost: 1000, paid: 0, collapse: 0 };
    ok(l.disasterLeft(d) === 600, 'the relief pact makes disasters 40% cheaper to fix');
    const o = fresh(); o.laws = ['openbooks']; o.countries[1].contributed = 321;
    ok(o.viewFor('a').countries[1].gifts === 321 && fresh().viewFor('a').countries[1].gifts === null, 'Open Books makes every gift public');
    const q = new Game([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }], { years: 15 });
    ok([5, 10].every(y => q.isSummitYear(y)) && !q.isSummitYear(15), 'a 15-year game has summits in years 5 and 10');
    const old = Game.fromJSON(JSON.parse(JSON.stringify({ ...JSON.parse(JSON.stringify(fresh())), laws: undefined, summits: undefined, summit: undefined })));
    ok(Array.isArray(old.laws) && old.summit === null && old.carbonFee() === 25, 'games saved before the summit still load');
    const stale = { ...JSON.parse(JSON.stringify(fresh())), laws: undefined, summits: undefined, summit: undefined }; stale.year = 10;
    const re = Game.fromJSON(JSON.parse(JSON.stringify(stale)));
    ok(re.summit?.year === 10 && re.summit.motions.length === 3 && re.nextSummit() === 15, 'an old save stuck in a summit year gets its vote when it loads');
    ok(Game.fromJSON(JSON.parse(JSON.stringify(re))).summit.motions.join() === re.summit.motions.join(), 'and loading it again keeps the same summit');
    ok(fresh().nextSummit() === 5, 'in year 1 the next summit is year 5');
  }

  // --- the close-up's district layout: the same for everyone, joined up by road ---
  {
    const lay = (seed, id) => {
      const map = generateMap({ seed, players: 6 }), c = map.countries[id], N = 60, step = Math.max(c.bbox.x1 - c.bbox.x0, c.bbox.y1 - c.bbox.y0) / map.cell / 46;
      const sx = (c.bbox.x0 + c.bbox.x1) / 2 / map.cell - N / 2 * step, sy = (c.bbox.y0 + c.bbox.y1) / 2 / map.cell - N / 2 * step;
      const land = new Uint8Array(N * N), tiles = [];
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const gx = Math.floor(sx + (i + 0.5) * step), gy = Math.floor(sy + (j + 0.5) * step);
        if (gx >= 0 && gy >= 0 && gx < map.gw && gy < map.gh && map.owner[gy * map.gw + gx] === id) { land[j * N + i] = 1; tiles.push(j * N + i); }
      }
      const toWater = new Int16Array(N * N).fill(0), q = [];
      for (let k = 0; k < N * N; k++) if (!land[k]) q.push(k); else toWater[k] = 999;
      for (let h = 0; h < q.length; h++) { const k = q[h]; for (const n of [k + 1, k - 1, k + N, k - N]) if (n >= 0 && n < N * N && toWater[n] > toWater[k] + 1) { toWater[n] = toWater[k] + 1; q.push(n); } }
      const cx = (c.label.x / map.cell - sx) / step, cy = (c.label.y / map.cell - sy) / step;
      const center = tiles.reduce((b, k) => Math.hypot(k % N - cx, ((k / N) | 0) - cy) < Math.hypot(b % N - cx, ((b / N) | 0) - cy) ? k : b, tiles[0]);
      return { N, land, z: zoneIsland({ N, tiles, land, toWater, center, rng: mulberry32(hashSeed(seed + ':' + id + '|isle')) }) };
    };
    const a = lay('zoning-test', 2), b = lay('zoning-test', 2);
    ok(JSON.stringify(a.z.roads) === JSON.stringify(b.z.roads) && JSON.stringify(a.z.slots) === JSON.stringify(b.z.slots), 'the same seed lays out the same towns, roads and buildings');
    const roads = new Set(a.z.roads), seen = new Set([a.z.hubs[0].road]), qq = [a.z.hubs[0].road];
    for (let h = 0; h < qq.length; h++) for (const n of [qq[h] + 1, qq[h] - 1, qq[h] + a.N, qq[h] - a.N]) if (roads.has(n) && !seen.has(n)) { seen.add(n); qq.push(n); }
    ok(a.z.hubs.length >= 4 && a.z.hubs.every(h => seen.has(h.road)), 'every district is joined to the capital by road');
    ok(Object.values(a.z.slots).filter(k => k !== undefined).every(k => a.land[k] && !roads.has(k)), 'every building site is on the island, off the road');
    ok(a.z.roads.every(k => a.land[k]) && a.z.district[a.z.towns[0]] === D.capital, 'roads stay on land, and the capital is its own district');
  }

  console.log(`\n✅ All ${checks} checks passed.`);
  for (const p of [A, C, B2]) p.s.close();
} catch (e) {
  console.error('\n❌ Test failed:', e.message);
  process.exitCode = 1;
} finally {
  server.kill();
  setTimeout(() => process.exit(), 100);
}
