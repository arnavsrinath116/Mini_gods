// The single-player build: the whole game runs in this browser tab, with no server.
// It stands in for the Socket.IO connection the game normally uses (window.io), and answers
// the same messages server/index.js does, for a solo game against the four computer rulers.
// The game is saved in this browser (localStorage), so closing the tab and coming back resumes it.
import { Game } from './engine/game.js';
import { BOT_PROFILES, botTurn, judgeTrade, yearTalk, replyTo } from './engine/bots.js';
import { RULES } from './shared/rules.js';

const SAVE = 'mg.solo.room';
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
const cleanName = n => String(n || '').trim().replace(/\s+/g, ' ').slice(0, 20);

let room = null;          // { code, hostId, players, settings, game, solo: true, botYear }
let botTimer = null;
const handlers = {};
const emitToClient = (ev, data) => (handlers[ev] || []).forEach(f => f(data));

function load() {
  try {
    const r = JSON.parse(localStorage.getItem(SAVE));
    if (!r?.game) return;
    r.game = Game.fromJSON(r.game);
    for (const p of r.players) if (p.bot) { const c = r.game.countryOf(p.id); if (c) c.bot = true; }
    room = r;
  } catch (e) { console.warn('Could not resume the saved game:', e); localStorage.removeItem(SAVE); }
}
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { if (room) localStorage.setItem(SAVE, JSON.stringify(room)); else localStorage.removeItem(SAVE); }
    catch (e) { console.warn('Could not save the game:', e); }
  }, 250);
}

const lobbyView = () => ({
  code: room.code, hostId: room.hostId, settings: room.settings, started: !!room.game,
  players: room.players.map(p => ({ id: p.id, name: p.name, connected: true, bot: !!p.bot })), solo: true,
  minPlayers: RULES.minPlayers, maxPlayers: RULES.maxPlayers, addresses: [],
});
const human = () => room.players.find(p => !p.bot);

function broadcast(fromBots = false) {
  if (!room) return;
  if (!fromBots) runBots();
  save();
  const you = human();
  // answer on the next tick, like a message coming back over the network
  const lobby = { ...lobbyView(), you: you.id }, view = room.game.viewFor(you.id);
  setTimeout(() => { emitToClient('room:update', lobby); emitToClient('game:state', view); }, 0);
}

// The computer rulers: answer offers and requests, then play their year (same as server/index.js)
const botsOf = () => room.players.filter(p => p.bot).map(p => ({ p, c: room.game.countryOf(p.id), profile: BOT_PROFILES[p.profile] }));
function runBots(delay = 1500) {
  if (!room?.game || room.game.over) return;
  clearTimeout(botTimer);
  botTimer = setTimeout(() => {
    const g = room?.game;
    if (!g || g.over) return;
    const bots = botsOf();
    const you = g.countryOf(human().id);
    room.botYear ||= {};
    for (const b of bots) {
      if (!b.c.alive) continue;
      for (const t of g.trades.filter(t => t.to === b.c.id && t.status === 'pending')) {
        const j = judgeTrade(g, b.c, b.profile, t);
        g.act(b.p.id, { type: 'respondTrade', id: t.id, accept: j.ok });
        if (!j.ok && t.status === 'declined') g.addNews(t.from, `${b.c.name}: "${j.why}"`, 'bad');
      }
      for (const r of g.allyRequests.filter(r => r.to === b.c.id)) g.act(b.p.id, { type: 'allyRespond', from: r.from, accept: Math.random() < b.profile.ally });
    }
    for (const t of g.trades.filter(t => t.public && t.status === 'pending' && !bots.some(b => b.c.id === t.from))) {
      const takers = bots.filter(b => b.c.alive && b.c.id !== t.from).sort(() => Math.random() - 0.5);
      let why = null;
      for (const b of takers) {
        const j = judgeTrade(g, b.c, b.profile, t);
        if (j.ok) { g.act(b.p.id, { type: 'respondTrade', id: t.id, accept: true }); if (t.status === 'accepted') break; }
        else why ||= `${b.c.name}: "${j.why}"`;
      }
      if (t.status === 'pending' && !t.heard) { t.heard = true; if (why) g.addNews(t.from, `No ruler took your public offer yet. ${why}`, 'bad'); }
    }
    const year = g.year;
    if (room.botYear.year !== year) {
      room.botYear.year = year;
      yearTalk(g, bots);
      for (const b of bots) if (b.c.alive && !g.over && g.year === year) botTurn(g, b.c, b.profile, you);
    }
    broadcast(true);
    if (g.year !== year) runBots(1800);
  }, delay);
}

const answers = {
  'room:create'({ name, years } = {}) {
    name = cleanName(name);
    if (!name) return { error: 'Enter your name.' };
    const player = { id: uid(), token: uid(), name };
    room = { code: 'SOLO', hostId: player.id, players: [player], settings: { years: years === 15 ? 15 : 30, timer: 0 }, game: null, solo: true, created: Date.now() };
    BOT_PROFILES.forEach((b, i) => room.players.push({ id: 'bot-' + i, token: uid(), name: b.name, bot: true, profile: i }));
    room.players.sort(() => Math.random() - 0.5);
    room.game = new Game(room.players.map(p => ({ id: p.id, name: p.name })), { ...room.settings, unlimited: [player.id], bots: room.players.filter(p => p.bot).map(p => p.id) });
    broadcast();
    return { ok: true, code: room.code, token: player.token, playerId: player.id };
  },
  'room:join'({ token } = {}) {
    if (!room) load();
    const p = room && token && room.players.find(p => p.token === token);
    if (!p) return { error: 'That game is no longer saved in this browser.' };
    broadcast();
    return { ok: true, code: room.code, token: p.token, playerId: p.id };
  },
  'room:leave'() {
    clearTimeout(botTimer);
    room = null; save();
    return { ok: true };
  },
  'room:settings'() { return { error: 'Not available in the single-player build.' }; },
  'room:start'() { return { error: 'Not available in the single-player build.' }; },
  'game:action'(action = {}) {
    if (!room?.game) return { error: 'Not in a game.' };
    const you = human();
    let res;
    if (action.type === 'forceEndYear') { room.game.forceEndYear(); res = { ok: true }; }
    else {
      res = room.game.act(you.id, action);
      if (res.ok && action.type === 'chat' && action.channel === 'public') {
        setTimeout(() => { if (room?.game) { replyTo(room.game, botsOf(), String(action.text || '')); broadcast(true); } }, 1800 + Math.random() * 1500);
      }
    }
    broadcast();
    return res;
  },
};

const socket = {
  connected: true,
  on(ev, f) { (handlers[ev] ||= []).push(f); return socket; },
  emit(ev, data, ack) {
    let res;
    try { res = answers[ev] ? answers[ev](data) : { error: 'Unknown request.' }; }
    catch (e) { console.error(e); res = { error: 'Something went wrong: ' + e.message }; }
    if (typeof ack === 'function') Promise.resolve().then(() => ack(res));   // the answer arrives before the state that follows it
    return socket;
  },
};
window.io = () => { setTimeout(() => emitToClient('connect'), 0); return socket; };
