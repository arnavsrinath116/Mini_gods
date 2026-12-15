// Game server: serves the website and runs rooms over Socket.IO.
// Run: npm start   → then open the printed address on every device on the same Wi-Fi.
import express from 'express';
import http from 'http';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { Server } from 'socket.io';
import { Game } from './game.js';
import { BOT_PROFILES, botTurn, judgeTrade, yearTalk, replyTo } from './bots.js';
import { RULES } from '../shared/rules.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 3000;
const LAN = Object.values(os.networkInterfaces()).flat()
  .filter(a => a && a.family === 'IPv4' && !a.internal).map(a => `http://${a.address}:${PORT}`);

const app = express();
app.use(express.static(path.join(ROOT, 'public')));
app.use('/shared', express.static(path.join(ROOT, 'shared')));
// the Hairline loading figure: its kernel (unchanged) and the island figure
for (const f of ['kernel.js', 'isle.js']) app.get('/hairline/' + f, (req, res) => res.sendFile(path.join(ROOT, 'hairline', f)));
const server = http.createServer(app);
const io = new Server(server);

/** rooms: code → { code, hostId, players: [{ id, token, name, socketId, connected }], settings, game } */
const rooms = new Map();
const botTimers = new Map();   // solo rooms: pending computer-ruler turn

// ---- Saving: every room is written to disk, so restarting the server resumes all games ----
const DATA_FILE = process.env.DATA_FILE || path.join(ROOT, 'data', 'rooms.json');
let loadFailed = false;   // a save file we couldn't read is never written over
function loadRooms() {
  let saved;
  try { saved = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch (e) {
    if (e.code === 'ENOENT') return;
    loadFailed = true;
    return console.error(`Could not read saved games (${e.message}). The save file is left untouched and nothing new will be saved.`);
  }
  // keep a copy of what was on disk before this run touches it
  try { fs.copyFileSync(DATA_FILE, DATA_FILE.replace(/\.json$/, '') + '.backup.json'); } catch {}
  for (const r of saved) {
    try {
      r.game = r.game ? Game.fromJSON(r.game) : null;
      for (const p of r.players) { p.connected = !!p.bot; p.socketId = null; }
      if (r.solo && r.game) for (const p of r.players) if (p.bot) { const c = r.game.countryOf(p.id); if (c) c.bot = true; }
      rooms.set(r.code, r);
    } catch (e) {
      loadFailed = true;
      console.error(`Could not restore room ${r.code}: ${e.message}`);
    }
  }
  if (rooms.size) console.log(`Restored ${rooms.size} saved room(s): ${[...rooms.keys()].join(', ')}`);
}
let saveTimer = null;
function saveSoon() { if (!saveTimer) saveTimer = setTimeout(saveNow, 300); }
function saveNow() {
  clearTimeout(saveTimer); saveTimer = null;
  if (!listening || loadFailed) return;
  try {
    const data = JSON.stringify([...rooms.values()].map(r => ({
      ...r, players: r.players.map(({ socketId, connected, ...p }) => p),
    })));
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    fs.writeFileSync(DATA_FILE + '.tmp', data);
    fs.renameSync(DATA_FILE + '.tmp', DATA_FILE);
  } catch (e) { console.error('Could not save games:', e.message); }
}
let listening = false;   // only the copy that owns the port may write the save file
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { if (listening) saveNow(); process.exit(0); });
process.on('uncaughtException', e => { console.error('Unexpected error (server keeps running):', e); });

function newCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code;
  do { code = Array.from({ length: 4 }, () => letters[Math.floor(Math.random() * letters.length)]).join(''); } while (rooms.has(code));
  return code;
}
const cleanName = n => String(n || '').trim().replace(/\s+/g, ' ').slice(0, 20);

function lobbyView(room) {
  return {
    code: room.code, hostId: room.hostId, settings: room.settings, started: !!room.game,
    players: room.players.map(p => ({ id: p.id, name: p.name, connected: p.connected, bot: !!p.bot })), solo: !!room.solo,
    minPlayers: Number(process.env.MIN_PLAYERS) || RULES.minPlayers, maxPlayers: RULES.maxPlayers,
    addresses: LAN,
  };
}

// ---- Solo games: computer rulers ----
function botsOf(room) {
  return room.players.filter(p => p.bot).map(p => ({ p, c: room.game.countryOf(p.id), profile: BOT_PROFILES[p.profile] }));
}
/** Let the computer rulers react: answer offers and requests, and play their year. Runs a moment later, like a person would. */
function runBots(room, delay = 1500) {
  if (!room.solo || !room.game || room.game.over) return;
  clearTimeout(botTimers.get(room.code));
  botTimers.set(room.code, setTimeout(() => {
    const g = room.game;
    if (!g || g.over) return;
    const bots = botsOf(room);
    const human = g.countryOf(room.players.find(p => !p.bot).id);
    room.botYear ||= {};
    // answer pending trades and alliance requests
    for (const b of bots) {
      if (!b.c.alive) continue;
      for (const t of g.trades.filter(t => t.to === b.c.id && t.status === 'pending')) {
        const j = judgeTrade(g, b.c, b.profile, t);
        g.act(b.p.id, { type: 'respondTrade', id: t.id, accept: j.ok });
        if (!j.ok && t.status === 'declined') g.addNews(t.from, `${b.c.name}: "${j.why}"`, 'bad');
      }
      for (const r of g.allyRequests.filter(r => r.to === b.c.id)) {
        g.act(b.p.id, { type: 'allyRespond', from: r.from, accept: Math.random() < b.profile.ally });
      }
    }
    // public offers: the first ruler who likes it takes it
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
    // each ruler plays its year once
    const year = g.year;
    if (room.botYear.year !== year) {
      room.botYear.year = year;
      yearTalk(g, bots);
      for (const b of bots) if (b.c.alive && !g.over && g.year === year) botTurn(g, b.c, b.profile, human);
    }
    broadcast(room, true);
    if (g.year !== year) runBots(room, 1800);   // the year ended while they played: play the next one
  }, delay));
}

// ---- The year timer: when it runs out the year ends for everyone, ready or not ----
const TIMERS = [0, 60, 120, 180, 300];               // seconds; 0 = no timer
const yearTimers = new Map();                    // room code → { key, id }
function armTimer(room) {
  const g = room.game, secs = room.settings?.timer || 0, old = yearTimers.get(room.code);
  if (!g || g.over || !secs) { clearTimeout(old?.id); yearTimers.delete(room.code); if (g) g.deadline = null; return; }
  if (g.deadlineYear !== g.year || !g.deadline) { g.deadline = Date.now() + secs * 1000; g.deadlineYear = g.year; }
  const key = `${g.year}:${g.deadline}`;
  if (old?.key === key) return;
  clearTimeout(old?.id);
  // after a server restart a year that should already have ended gets half a minute's grace
  if (g.deadline < Date.now() + 5000) g.deadline = Date.now() + 30000;
  const year = g.year;
  yearTimers.set(room.code, { key: `${year}:${g.deadline}`, id: setTimeout(() => {
    if (room.game !== g || g.over || g.year !== year) return;
    g.addNews(null, `Time ran out on year ${year}.`, 'year');
    g.forceEndYear();
    broadcast(room);
  }, g.deadline - Date.now()) });
}

function broadcast(room, fromBots = false) {
  if (!fromBots) runBots(room);
  armTimer(room);
  room.lastActive = Date.now();
  saveSoon();
  const lobby = lobbyView(room);
  for (const p of room.players) {
    if (!p.socketId) continue;
    const s = io.sockets.sockets.get(p.socketId);
    if (!s) continue;
    s.emit('room:update', { ...lobby, you: p.id });
    if (room.game) s.emit('game:state', room.game.viewFor(p.id));
  }
}

function attach(socket, room, player) {
  // A newer connection replaces an older one for the same player
  if (player.socketId && player.socketId !== socket.id) io.sockets.sockets.get(player.socketId)?.disconnect(true);
  player.socketId = socket.id;
  player.connected = true;
  socket.data.code = room.code;
  socket.data.playerId = player.id;
  socket.join(room.code);
}

function current(socket) {
  const room = rooms.get(socket.data.code);
  const player = room?.players.find(p => p.id === socket.data.playerId);
  return { room, player };
}

io.on('connection', socket => {
  socket.on('room:create', ({ name, solo, years } = {}, ack = () => {}) => {
    name = cleanName(name);
    if (!name) return ack({ error: 'Enter your name.' });
    const code = newCode();
    const player = { id: crypto.randomUUID(), token: crypto.randomUUID(), name, connected: true };
    const room = { code, hostId: player.id, players: [player], settings: { years: years === 15 ? 15 : 30, timer: solo ? 0 : 180 }, game: null, created: Date.now() };
    if (solo) {
      room.solo = true;
      BOT_PROFILES.forEach((b, i) => room.players.push({ id: 'bot-' + i, token: crypto.randomUUID(), name: b.name, bot: true, profile: i, connected: true }));
      room.players.sort(() => Math.random() - 0.5);
      room.game = new Game(room.players.map(p => ({ id: p.id, name: p.name })), { ...room.settings, unlimited: [player.id], bots: room.players.filter(p => p.bot).map(p => p.id) });
      console.log(`[${code}] solo game started for ${name} (map seed ${room.game.seed})`);
    }
    rooms.set(code, room);
    attach(socket, room, player);
    ack({ ok: true, code, token: player.token, playerId: player.id });
    broadcast(room);
  });

  socket.on('room:join', ({ code, name, token } = {}, ack = () => {}) => {
    code = String(code || '').trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) return ack({ error: 'No room with that code.' });
    name = cleanName(name);
    // Rejoin: by secret token, or by name if that player is currently disconnected
    let player = token && room.players.find(p => p.token === token);
    if (!player && name) player = room.players.find(p => p.name.toLowerCase() === name.toLowerCase() && !p.connected);
    if (!player) {
      if (!name) return ack({ error: 'Enter your name.' });
      if (room.game) return ack({ error: 'That game has already started. Rejoin with the same name you used.' });
      if (room.players.length >= RULES.maxPlayers) return ack({ error: 'The room is full.' });
      if (room.players.some(p => p.name.toLowerCase() === name.toLowerCase())) return ack({ error: 'Someone in the room already has that name.' });
      player = { id: crypto.randomUUID(), token: crypto.randomUUID(), name, connected: true };
      room.players.push(player);
    }
    attach(socket, room, player);
    ack({ ok: true, code, token: player.token, playerId: player.id });
    broadcast(room);
  });

  socket.on('room:settings', (settings = {}, ack = () => {}) => {
    const { room, player } = current(socket);
    if (!room || room.hostId !== player?.id || room.game) return ack({ error: 'Only the host can change settings.' });
    if (settings.years) room.settings.years = settings.years === 15 ? 15 : 30;
    if (settings.timer != null && TIMERS.includes(Number(settings.timer))) room.settings.timer = Number(settings.timer);
    ack({ ok: true });
    broadcast(room);
  });

  socket.on('room:start', (_ = {}, ack = () => {}) => {
    const { room, player } = current(socket);
    if (!room || room.hostId !== player?.id) return ack({ error: 'Only the host can start.' });
    if (room.game) return ack({ error: 'Already started.' });
    const min = process.env.MIN_PLAYERS ? Number(process.env.MIN_PLAYERS) : RULES.minPlayers;
    if (room.players.length < min) return ack({ error: `Need at least ${min} players.` });
    room.game = new Game(room.players.map(p => ({ id: p.id, name: p.name })), room.settings);
    console.log(`[${room.code}] game started with ${room.players.length} players (map seed ${room.game.seed})`);
    ack({ ok: true });
    broadcast(room);
  });

  socket.on('room:leave', (_ = {}, ack = () => {}) => {
    const { room, player } = current(socket);
    if (!room || !player) return ack({ ok: true });
    socket.leave(room.code);
    socket.data = {};
    if (!room.game) {
      room.players = room.players.filter(p => p !== player);
      if (room.hostId === player.id && room.players.length) room.hostId = room.players[0].id;
      if (!room.players.length) rooms.delete(room.code);
    } else {
      player.connected = false; player.socketId = null;
    }
    ack({ ok: true });
    broadcast(room);
  });

  socket.on('game:action', (action = {}, ack = () => {}) => {
    const { room, player } = current(socket);
    if (!room?.game || !player) return ack({ error: 'Not in a game.' });
    let res;
    if (action.type === 'forceEndYear') {
      if (room.hostId !== player.id) return ack({ error: 'Only the host can end the year.' });
      room.game.forceEndYear();
      res = { ok: true };
    } else {
      res = room.game.act(player.id, action);
      if (room.solo && res.ok && action.type === 'chat' && action.channel === 'public') setTimeout(() => { if (room.game) { replyTo(room.game, botsOf(room), String(action.text || '')); broadcast(room, true); } }, 1800 + Math.random() * 1500);
    }
    ack(res);
    broadcast(room);
  });

  socket.on('disconnect', () => {
    const { room, player } = current(socket);
    if (!room || !player || player.socketId !== socket.id) return;
    player.connected = false; player.socketId = null;
    broadcast(room);
  });
});

// Forget rooms nobody has touched for 3 days
setInterval(() => {
  for (const [code, room] of rooms) {
    if (!room.players.some(p => p.connected) && Date.now() - (room.lastActive || room.created) > 3 * 24 * 3600e3) { rooms.delete(code); saveSoon(); }
  }
}, 3600e3).unref();

server.on('error', e => {
  if (e.code === 'EADDRINUSE') {
    console.error(`\nThe game server is already running on port ${PORT}. You don't need to start it again.`);
    console.error(`Open http://localhost:${PORT} to play. To restart it, stop the other one first (Ctrl+C in its window).\n`);
  } else console.error('Could not start the server:', e.message);
  process.exit(1);
});

loadRooms();
for (const r of rooms.values()) { if (r.solo) runBots(r); armTimer(r); }

server.listen(PORT, '0.0.0.0', () => {
  listening = true;
  console.log(`\nMini Gods server running.`);
  console.log(`  On this computer:     http://localhost:${PORT}`);
  for (const a of LAN) console.log(`  Other devices (Wi-Fi): ${a}`);
  console.log('');
});
