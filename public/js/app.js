// Mini Gods client. The world map is the whole screen; everything else appears on demand.
import { generateMap } from '/shared/mapgen.js';
import { paintMap, drawMap } from '/js/maprender.js';
import { RES, RES_NAMES, RULES, UPGRADES, UPGRADE, POLICIES, SERVICE_CATS, MOTION } from '/shared/rules.js';
import { icon } from '/js/icons.js';
import { IslandView, WorldView, civProgress, townLook, ISLE_PANEL } from '/js/island.js';
import { Tour } from '/js/tutorial.js';
import { SkySwoop } from '/js/skyswoop.js';
import { sound } from '/js/sound.js';

// ---------- helpers ----------
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const fmt = n => Math.round(n || 0).toLocaleString();
const popFmt = k => (k >= 1000 ? (k / 1000).toFixed(2) + 'M' : Math.round(k) + 'K');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const pairKey = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);
const NAME = { gold: 'Gold', ...RES_NAMES };
const KEYS = ['gold', ...RES];
const SPEC_TEXT = { agri: 'Agriculture', coal: 'Coal', oil: 'Oil & Gas', copper: 'Copper' };

const socket = io();
const S = {
  lobby: null, view: null, map: null, painted: null, seed: null,
  hover: -1, card: null, drawer: null, island: false, itab: 'overview',
  channel: 'public', tradeTo: null, seenNews: 0, toastedNews: 0, seenChat: {}, luDirty: false,
  endClosed: false, stage: { l: 0, t: 0, s: 1 }, aid: '',
};
const me = () => S.view?.me;
const country = id => S.view?.countries[id];
const isHost = () => S.lobby && S.lobby.hostId === S.lobby.you;

const session = () => { try { return JSON.parse(sessionStorage.getItem('mg.session')); } catch { return null; } };
const saveSession = s => sessionStorage.setItem('mg.session', JSON.stringify(s));
const clearSession = () => sessionStorage.removeItem('mg.session');

const TOAST_SOUND = { err: 'alert', trade: 'trade', fund: 'coin', heart: 'coin', shield: 'ally', temple: 'build', disaster: 'disaster', scales: 'ally' };
function toast(msg, kind = '', sfx = TOAST_SOUND[kind] || 'info') {
  if (sfx) sound.play(sfx);
  if (kind === 'disaster') kind = 'err';
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.innerHTML = icon(kind === 'err' ? 'alert' : kind || 'sun') + `<span>${esc(msg)}</span>`;
  $('toasts').appendChild(t);
  while ($('toasts').children.length > 4) $('toasts').firstChild.remove();
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, kind === 'err' ? 4200 : 3400);
}
function act(type, data = {}) {
  return new Promise(res => socket.emit('game:action', { type, ...data }, r => { if (r?.error) toast(r.error, 'err'); res(r || {}); }));
}
/** Low / Normal / High: how much a delivered good is really worth. */
const QMULT = Object.fromEntries(RULES.qualityTiers.map(t => [t.name, t.q]));
const qTag = name => name ? `<em class="q q-${name.toLowerCase()}" title="${name} quality: each unit is worth ×${QMULT[name]}">${name}</em>` : '';
/** Your year is locked in (or over): nothing can be changed until the next one. */
const frozen = () => { const m = me(); return !m || !m.alive || !!S.view?.over || !!m.ready; };
function goods(b, q = {}) {
  const parts = KEYS.filter(k => b[k] > 0).map(k => `<span>${icon(k)}${fmt(b[k])}${k !== 'gold' ? qTag(q[k]?.name) : ''}</span>`);
  return parts.length ? `<span class="goods">${parts.join('')}</span>` : '<span class="faint">nothing</span>';
}

// ---------- sound ----------
// a quiet tick for every button, and the speaker buttons (home and in game) turn everything on or off
function paintSoundBtns() {
  const on = sound.musicOn || sound.sfxOn;
  for (const b of document.querySelectorAll('.sound-btn')) { b.innerHTML = icon(on ? 'sound' : 'mute'); b.title = on ? 'Sound on (click to mute)' : 'Sound off (click to turn on)'; b.classList.toggle('off', !on); }
}
document.addEventListener('click', e => {
  const sb = e.target.closest('.sound-btn');
  if (sb) {
    const on = sound.musicOn || sound.sfxOn;
    if (on) { if (sound.musicOn) sound.toggle('music'); if (sound.sfxOn) sound.toggle('sfx'); }
    else { sound.toggle('music'); sound.toggle('sfx'); sound.play('info'); }
    return paintSoundBtns();
  }
  if (e.target.closest('button, [role=button], .seg button')) sound.play('click');
}, true);
paintSoundBtns();

// ---------- screens ----------
function show(screen) {
  sound.setScene(screen === 'game' ? (S.island ? 'island' : 'world') : screen);
  for (const id of ['home', 'lobby', 'game']) $(id).classList.toggle('hidden', id !== screen);
  document.body.classList.toggle('in-game', screen === 'game');
  if (screen !== 'game') document.body.classList.remove('idle');
}

// Home background: a world that slowly drifts
(function paintBackground() {
  const painted = paintMap(generateMap({ seed: 'mini-gods', players: 9 }));
  drawMap($('bg'), painted, { labels: false });
})();

// ---------- connection ----------
// The loading screen (js/loader.js) is up from the first paint and comes down
// once we know where you belong: home, a lobby, or your world.
const loading = window.MGLoader;
let lostTimer = null;
socket.on('connect', () => {
  clearTimeout(lostTimer);
  const s = session();
  if (s?.code) {
    if (loading.shown) loading.sub(`Returning to world <b>${esc(s.code)}</b>…`);
    socket.emit('room:join', s, r => { if (r?.error) { clearSession(); show('home'); loading.hide(); } });
  } else { if (!S.lobby) show('home'); loading.hide(); }
});
socket.on('disconnect', () => {
  loading.show('The world went quiet', 'Lost the connection to the server. Reconnecting… Your world is saved.', { now: true });
  clearTimeout(lostTimer);
  lostTimer = setTimeout(() => loading.sub('Still trying to reconnect…<span class="hint">Is the Mini Gods server still running on the host’s computer?</span>'), 8000);
});
socket.on('connect_error', () => {
  if (!loading.shown) loading.show('Waking the world', 'Looking for the server…');
});
socket.on('room:update', lobby => {
  S.lobby = lobby;
  if (!lobby.started) { S.view = null; show('lobby'); renderLobby(); loading.hide(); }
});
// A new world takes a moment to draw: put the loading screen up first, then build it.
let pendingView = null;
socket.on('game:state', view => {
  if (pendingView) { pendingView = view; return; }
  if ((!S.view || S.view.seed !== view.seed) && !loading.shown) {
    loading.show('Raising the islands', 'The world is taking shape…', { min: 1800, now: true });
    pendingView = view;
    setTimeout(() => { const v = pendingView; pendingView = null; applyState(v); }, 160);
    return;
  }
  applyState(view);
});
function applyState(view) {
  const first = !S.view || S.view.seed !== view.seed;
  const prev = S.view;
  S.view = view;
  S.skew = (view.now || Date.now()) - Date.now();
  show('game');
  if (first) setupGame();
  loading.hide();
  if (prev && prev.year !== view.year && !view.over) yearCard(prev);
  // the music follows the planet: warming falling toward 20 and climate toward 25 brighten it
  const mine = view.me;
  sound.setMood({ health: clamp((52 - view.warming) / 32, 0, 1) * 0.6 + clamp((40 - view.climate) / 15, 0, 1) * 0.2 + clamp((mine?.living ?? 50) / 100, 0, 1) * 0.2,
    danger: view.warming >= RULES.emergencyAt ? 1 : 0 });
  announceNews();
  // the summit takes the whole screen: when it opens (until you vote), and once more for the results
  if (view.summit && S.ballotYear !== view.summit.year) { S.ballotYear = view.summit.year; S.ballot = {}; }
  const swoop = prev && prev.year !== view.year ? 2000 : 400;
  if (view.summit && S.summitAuto !== view.summit.year && mine?.alive && !view.summit.myBallot && !view.over) { S.summitAuto = view.summit.year; setTimeout(() => openSummit('vote'), swoop); }
  else if (prev && (view.summits?.length || 0) > (prev.summits?.length || 0) && !view.over) setTimeout(() => openSummit('reveal'), swoop);
  renderGame();
}

// ---------- home ----------
$('name').value = localStorage.getItem('mg.name') || '';
const homeErr = m => { $('homeError').textContent = m || ''; };
$('createBtn').onclick = () => {
  const name = $('name').value.trim();
  if (!name) { $('name').focus(); return homeErr('Enter your name first.'); }
  localStorage.setItem('mg.name', name);
  loading.show('Founding a world', 'Drawing the seas and the islands…', { min: 1400, now: true });
  socket.emit('room:create', { name }, r => r.error ? failed(r.error) : saveSession({ code: r.code, token: r.token, name }));
};
const failed = m => { loading.hide(); homeErr(m); };
function solo(years) {
  const name = $('name').value.trim();
  if (!name) { $('name').focus(); return homeErr('Enter your name first.'); }
  localStorage.setItem('mg.name', name);
  loading.show('Raising the islands', 'Four rulers are taking their thrones…', { min: 2400, now: true });
  socket.emit('room:create', { name, solo: true, years }, r => r.error ? failed(r.error) : saveSession({ code: r.code, token: r.token, name }));
}
$('soloBtn').onclick = () => solo(30);
$('soloQuick').onclick = () => solo(15);
$('joinBtn').onclick = () => {
  const name = $('name').value.trim(), code = $('joinCode').value.trim().toUpperCase();
  if (!name) { $('name').focus(); return homeErr('Enter your name first.'); }
  if (code.length !== 4) { $('joinCode').focus(); return homeErr('Enter the 4-letter world code.'); }
  localStorage.setItem('mg.name', name);
  loading.show(`Sailing to ${code}`, 'Looking for your island…', { min: 1200, now: true });
  socket.emit('room:join', { code, name }, r => r.error ? failed(r.error) : saveSession({ code: r.code, token: r.token, name }));
};
$('joinCode').addEventListener('keydown', e => { if (e.key === 'Enter') $('joinBtn').click(); });
$('name').addEventListener('keydown', e => { if (e.key === 'Enter') $('createBtn').click(); });

// ---------- lobby ----------
function renderLobby() {
  const L = S.lobby, host = L.hostId === L.you;
  $('lobbyCode').textContent = L.code;
  const addrs = L.addresses || [];
  $('lobbyUrl').innerHTML = addrs.length
    ? `Friends on the same Wi-Fi open <b>${addrs.map(esc).join('</b> or <b>')}</b> and enter this code.`
    : `Friends open <b>${esc(location.origin)}</b> and enter this code.`;
  $('lobbyPlayers').innerHTML = L.players.map(p =>
    `<li class="${p.id === L.hostId ? 'host' : ''}"><span class="dot ${p.connected ? '' : 'off'}"></span>${esc(p.name)}${p.id === L.you ? ' <span class="faint">(you)</span>' : ''}</li>`).join('');
  $('lobbySettings').innerHTML = host
    ? `<div class="seg">${[30, 15].map(y => `<button data-years="${y}" class="${L.settings.years === y ? 'on' : ''}">${y === 30 ? '30 years · full' : '15 years · quick'}</button>`).join('')}</div>
       <div class="seg timer-seg" title="When the timer runs out the year ends for everyone">${icon('hourglass')}${[0, 60, 120, 180, 300].map(t => `<button data-timer="${t}" class="${(L.settings.timer || 0) === t ? 'on' : ''}">${t ? t / 60 + ' min' : 'No timer'}</button>`).join('')}</div>`
    : `<span class="dim">${L.settings.years}-year game · ${L.settings.timer ? L.settings.timer / 60 + ' minutes a year' : 'no timer'}</span>`;
  const enough = L.players.length >= L.minPlayers;
  $('startBtn').classList.toggle('hidden', !host);
  $('startBtn').disabled = !enough;
  $('lobbyMsg').textContent = host
    ? (enough ? `${L.players.length} rulers ready. Begin when everyone is in.` : `Waiting for at least ${L.minPlayers} players (${L.players.length} so far)…`)
    : 'Waiting for the host to begin…';
}
$('lobbySettings').addEventListener('click', e => {
  const b = e.target.closest('[data-years]'), t = e.target.closest('[data-timer]');
  if (b) socket.emit('room:settings', { years: Number(b.dataset.years) });
  if (t) socket.emit('room:settings', { timer: Number(t.dataset.timer) });
});
$('startBtn').onclick = () => socket.emit('room:start', {}, r => r?.error && toast(r.error, 'err'));
$('leaveBtn').onclick = () => socket.emit('room:leave', {}, () => { clearSession(); S.lobby = null; show('home'); });

// ---------- game setup ----------
const iso = new IslandView($('iso'));
const world = new WorldView($('world'));
world.onCamera = () => { if (S.view) renderMarkers(); if (S.card != null) placeCard(); };
iso.onCamera = () => { if (S.island && S.card != null) placeCard(); };
const tour = new Tour($('tour'));

function setupGame() {
  const v = S.view;
  S.map = generateMap({ seed: v.seed, players: v.players });
  document.documentElement.style.setProperty('--sea', 'rgb(46, 99, 122)');
  S.seenNews = S.toastedNews = Math.max(0, ...v.news.map(n => n.id));
  S.endClosed = false; S.card = null;
  document.body.classList.add('idle');
  buildStatic();
  layoutStage();
  world.setWorld(S.map, v.myId);
  world.start();
  if (v.myId != null) iso.setShape(S.map, v.myId);
  const key = `mg.tour.${v.seed}.${v.myId}`;
  if (v.me && !v.over && !localStorage.getItem(key)) loading.hidden().then(() => setTimeout(() => { if (!tour.active) startTour(); localStorage.setItem(key, '1'); }, 900));
}

// the world fills the whole screen; the world view frames every country in it
function layoutStage() {
  if (!S.map) return;
  if (S.card != null) placeCard();
}
addEventListener('resize', layoutStage);
const toScreen = (x, y) => (S.island ? iso : world).mapToScreen(x, y);

// ---------- idle: the interface fades away when you stop moving ----------
let idleTimer = null, overHud = false;
function poke() {
  if (!document.body.classList.contains('in-game')) return;
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(goIdle, 3600);
}
function goIdle() {
  if (S.drawer || S.island || S.card != null || tour.active || overHud || !$('menu').classList.contains('hidden') || document.activeElement?.matches('input, select, textarea')) return poke();
  document.body.classList.add('idle');
}
for (const ev of ['mousemove', 'pointerdown', 'keydown', 'touchstart', 'wheel']) addEventListener(ev, poke, { passive: true });

let staticBuilt = false;
function buildStatic() {
  if (staticBuilt) return;
  staticBuilt = true;

  // HUD hover keeps it visible
  for (const el of document.querySelectorAll('.hud > *')) {
    el.addEventListener('mouseenter', () => { overHud = true; });
    el.addEventListener('mouseleave', () => { overHud = false; });
  }
  $('helpBtn').innerHTML = icon('help');
  $('menuBtn').innerHTML = icon('dots');
  paintSoundBtns();
  $('drawerClose').innerHTML = icon('close');
  $('islandBack').innerHTML = icon('back') + 'World map';
  $('chatSend').innerHTML = icon('send');
  document.querySelector('.drawer-body').insertAdjacentHTML('afterbegin', '<div class="locked-note hidden" id="lockedNote2"></div>');
  $('dock').innerHTML = [
    ['nation', 'crown', 'Nation'], ['trade', 'trade', 'Trade', 'bTrade'], ['fund', 'fund', 'Crisis'], ['summit', 'scales', 'Summit', 'bSummit'],
    ['chat', 'chat', 'Chat', 'bChat'], ['chronicle', 'scroll', 'Chronicle', 'bNews'],
  ].map(([k, ic, label, badge]) => `<button data-open="${k}" title="${label}">${icon(ic)}<span>${label}</span>${badge ? `<i class="badge" id="${badge}"></i>` : ''}</button>`).join('')
    + '<span class="sep end-sep"></span><div id="endTurn" class="dock-end"></div>';

  // map input: the world map and the island close-up both pan, zoom, and show who is where
  const tipFor = (id, e) => {
    const tip = $('hoverTip');
    if (id < 0) return tip.classList.remove('on');
    const c = country(id);
    tip.innerHTML = `<b>${esc(c.name)}</b> · ${esc(c.playerName)}${id === S.view.myId ? ' <span class="gold-t">(you)</span>' : ''}${S.view.allies.includes(id) ? ' <span style="color:var(--ally)">ally</span>' : ''}${!c.alive ? ' <span class="faint">fallen</span>' : ''}`;
    tip.style.left = e.clientX + 'px'; tip.style.top = e.clientY + 'px';
    tip.classList.add('on');
  };
  const lifeTip = (hit, e) => {
    const tip = $('hoverTip');
    tip.innerHTML = esc(hit.label);
    tip.style.left = e.clientX + 'px'; tip.style.top = e.clientY + 'px';
    tip.classList.add('on');
  };
  for (const [view, cv] of [[world, $('world')], [iso, $('iso')]]) {
    const at = e => { const r = cv.getBoundingClientRect(); return view.countryAt(e.clientX - r.left, e.clientY - r.top); };
    // in the close-up your own island is the ground you stand on: only the others answer the pointer
    const pick = e => { const id = view.drag ? -1 : at(e); return view === iso && id === S.view?.myId ? -1 : id; };
    // in the close-up, the city itself answers: vehicles, boats and districts name themselves
    const life = e => { if (view !== iso || view.drag) return null; const r = cv.getBoundingClientRect(); return iso.lifeAt(e.clientX - r.left, e.clientY - r.top); };
    cv.addEventListener('mousemove', e => {
      const id = pick(e), hit = id < 0 ? life(e) : null;
      cv.classList.toggle('pointer', id >= 0 || !!hit);
      if (hit) lifeTip(hit, e); else tipFor(id, e);
      if (id !== S.hover) { S.hover = id; renderMap(); }
    });
    cv.addEventListener('mouseleave', () => { S.hover = -1; $('hoverTip').classList.remove('on'); if (view === iso) iso.clearHover(); renderMap(); });
    cv.addEventListener('click', e => {
      if (view.dragged) return;
      if (view === iso) { const r = cv.getBoundingClientRect(); if (iso.pokeAt(e.clientX - r.left, e.clientY - r.top)) { closeCard(); return; } }
      const id = at(e);
      $('hoverTip').classList.remove('on');
      if (id >= 0 && id === S.view.myId) { if (view === world) openIsland(); else closeCard(); }
      else if (id >= 0) openCard(id);
      else closeCard();
    });
  }

  // delegated clicks
  document.addEventListener('click', onClick);
  document.addEventListener('input', e => { if (e.target.id === 'aidAmount') S.aid = e.target.value; });
  addEventListener('keydown', e => {
    if (e.key !== 'Escape' || tour.active) return;
    if (!$('menu').classList.contains('hidden')) $('menu').classList.add('hidden');
    else if (S.summitOpen) closeSummit();
    else if (S.drawer) closeDrawer();
    else if (S.card != null) closeCard();
    else if (S.island) closeIsland();
  });

  // land use sliders
  $('landUse').innerHTML = RES.map(r => `<div class="slider"><span class="l" id="lul-${r}">${icon(r)}${RES_NAMES[r]}</span><input type="range" min="0" max="100" step="5" id="lu-${r}" aria-label="${RES_NAMES[r]} land"><b id="luv-${r}"></b></div>`).join('');
  for (const r of RES) {
    $(`lu-${r}`).addEventListener('input', () => rebalance(r));
    $(`lu-${r}`).addEventListener('change', () => {
      const lu = Object.fromEntries(RES.map(k => [k, Number($(`lu-${k}`).value)]));
      act('setLandUse', { landUse: lu }).then(() => { S.luDirty = false; });
    });
  }
  // policies
  $('policies').innerHTML = Object.entries(POLICIES).map(([k, p]) =>
    `<div class="policy" title="${esc(p.help)}"><div class="pn">${esc(p.name)}</div><div class="seg" data-pol="${k}">${Object.entries(p.options).map(([v, n]) => `<button data-val="${v}">${n}<small>${p.fx[v] || '–'}</small></button>`).join('')}</div></div>`).join('')
;
  $('policies').addEventListener('click', e => {
    const b = e.target.closest('[data-val]'); if (!b) return;
    act('setPolicy', { key: b.parentElement.dataset.pol, value: b.dataset.val });
  });
  $('qualityBlock').innerHTML = `<div id="qualityNow"></div><label class="toggle" title="Buyers see the lower quality on your offers."><input type="checkbox" id="pol-cut"><span><b>Cut corners</b><span class="fine">+30% specialty · one quality step lower · +20% dirt</span></span></label>`;
  $('pol-cut').onchange = e => act('setPolicy', { key: 'cutCorners', value: e.target.checked });
  document.querySelector('.island-panel').addEventListener('click', e => {
    const b = e.target.closest('[data-itab]'); if (!b) return;
    S.itab = b.dataset.itab; renderIsland();
    const pane = $('i-' + S.itab), to = b.dataset.goto && pane.querySelector(`[data-upgid="${b.dataset.goto}"]`);
    if (to) { to.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); to.classList.remove('flash'); void to.offsetWidth; to.classList.add('flash'); }
    else pane.scrollTop = 0;
  });

  // trade ledger
  $('tradeLedger').innerHTML = `<span class="h">Goods</span><span class="h" style="text-align:right">You give</span><span class="h" style="text-align:right">You ask</span>`
    + KEYS.map(k => `<span class="r">${icon(k)}<span>${NAME[k]}<br><small id="have-t-${k}"></small></span></span><input type="number" min="0" placeholder="0" id="give-${k}" aria-label="Give ${NAME[k]}"><input type="number" min="0" placeholder="0" id="get-${k}" aria-label="Ask for ${NAME[k]}">`).join('');
  $('sendTrade').onclick = async () => {
    if (S.tradeTo == null) return toast('Pick who to trade with, or Everyone.', 'err');
    const r = await act('offerTrade', { to: S.tradeTo, give: readBundle('give'), get: readBundle('get') });
    // the amounts stay filled in, so the same deal can go to someone else
    if (r.ok) toast(S.tradeTo === 'all' ? 'Public offer posted. Anyone can take it.' : `Offer sent to ${country(S.tradeTo).name}. Pick someone else to send it again.`, 'trade');
  };
  $('clearTrade').onclick = () => { clearBundle('give'); clearBundle('get'); };
  // fund ledger
  $('fundLedger').innerHTML = KEYS.map(k => `<span class="r">${icon(k)}<span>${NAME[k]}<br><small id="have-f-${k}"></small></span></span><input type="number" min="0" placeholder="0" id="con-${k}" aria-label="Give ${NAME[k]}">`).join('');
  $('contribBtn').onclick = async () => {
    const r = await act('contribute', { bundle: readBundle('con') });
    if (r.ok) { clearBundle('con'); toast('Given in secret. Only you know.', 'fund'); }
  };
  // chat
  $('chatForm').onsubmit = async e => {
    e.preventDefault();
    const text = $('chatInput').value.trim(); if (!text) return;
    const r = await act('chat', { channel: S.channel, text });
    if (r.ok) $('chatInput').value = '';
  };
}
const readBundle = p => Object.fromEntries(KEYS.map(k => [k, Math.max(0, Math.floor(Number($(`${p}-${k}`).value) || 0))]));
const clearBundle = p => { for (const k of KEYS) $(`${p}-${k}`).value = ''; };
const fillBundle = (p, b) => { for (const k of KEYS) $(`${p}-${k}`).value = b[k] > 0 ? b[k] : ''; };

function rebalance(changed) {
  S.luDirty = true;
  const v = Number($(`lu-${changed}`).value);
  const others = RES.filter(r => r !== changed);
  const cur = Object.fromEntries(others.map(r => [r, Number($(`lu-${r}`).value)]));
  const sum = others.reduce((s, r) => s + cur[r], 0);
  let left = 100 - v;
  others.forEach((r, i) => {
    let nv = i === others.length - 1 ? left : Math.round((sum ? cur[r] / sum : 1 / others.length) * (100 - v) / 5) * 5;
    nv = Math.max(0, Math.min(left, nv));
    $(`lu-${r}`).value = nv; left -= nv;
  });
  if (left !== 0) $(`lu-${changed}`).value = v + left;
  paintSliders();
}
function paintSliders() { for (const r of RES) { const el = $(`lu-${r}`); el.style.setProperty('--p', el.value + '%'); $(`luv-${r}`).textContent = el.value + '%'; } }

// ---------- clicks ----------
async function onClick(e) {
  const open = e.target.closest('[data-open]');
  if (open) { const k = open.dataset.open; if (k === 'summit') return S.summitOpen ? closeSummit() : openSummit(); if (S.summitOpen) closeSummit(); return k !== 'nation' ? toggleDrawer(k) : !S.island ? openIsland() : S.drawer ? closeDrawer() : closeIsland(); }
  if (e.target.closest('#helpBtn')) return startTour();
  if (e.target.closest('#menuBtn')) return toggleMenu();
  if (e.target.closest('#readyBtn')) return endYear();
  const b = e.target.closest('[data-act]'); if (!b) return;
  const a = b.dataset.act, id = Number(b.dataset.id);
  switch (a) {
    case 'close-drawer': closeDrawer(); break;
    case 'close-card': closeCard(); break;
    case 'close-island': closeIsland(); break;
    case 'trade-with': S.tradeTo = id; closeCard(); openDrawer('trade'); break;
    case 'pick-partner': S.tradeTo = b.dataset.id === 'all' ? 'all' : id; renderTrade(); break;
    case 'reuse-trade': {
      const t = S.view.trades.find(t => t.id === id); if (!t) break;
      fillBundle('give', t.give); fillBundle('get', t.get);
      if (t.status === 'declined' && S.tradeTo === t.to) S.tradeTo = null;
      renderTrade(); $('d-trade').scrollTo({ top: 0, behavior: 'smooth' });
      toast(S.tradeTo == null ? 'Deal copied. Pick who to send it to.' : 'Deal copied into the form.', 'trade');
      break;
    }
    case 'ally-request': act('allyRequest', { to: id }).then(r => r.ok && toast('Alliance request sent in secret.', 'shield')); break;
    case 'ally-accept': act('allyRespond', { from: id, accept: true }); break;
    case 'ally-decline': act('allyRespond', { from: id, accept: false }); break;
    case 'ally-leave': if (confirm('End this alliance? They will be told.')) act('leaveAlliance', { with: id }); break;
    case 'chat-with': S.channel = pairKey(S.view.myId, id); closeCard(); openDrawer('chat'); break;
    case 'channel': S.channel = b.dataset.ch; renderChat(); break;
    case 'aid': {
      const amount = Number($('aidAmount')?.value);
      if (!amount) return toast('Enter how much gold to send.', 'err');
      const r = await act('sendAid', { to: id, amount }); if (r.ok) { S.aid = ''; toast('Aid sent.', 'heart'); }
      break;
    }
    case 'pay': act('payDisaster', {}); break;
    case 'vote': S.ballot = { ...S.ballot, [b.dataset.motion]: b.dataset.vote }; renderSummitScreen(); break;
    case 'cast-ballot': { const r = await act('vote', { ballot: S.ballot }); if (r.ok) { sound.play('lock'); toast('Your secret ballot is cast.', 'scales', ''); } break; }
    case 'close-summit': closeSummit(); break;
    case 'build': act('build', { id: b.dataset.upg }).then(r => r.ok && toast(`${UPGRADES.find(u => u.id === b.dataset.upg).name} built.`, 'temple')); break;
    case 'accept-trade': act('respondTrade', { id, accept: true }); break;
    case 'decline-trade': act('respondTrade', { id, accept: false }); break;
    case 'cancel-trade': act('cancelTrade', { id }); break;
    case 'retrain': act('retrain', { resource: b.dataset.res }); break;
    case 'menu-tour': $('menu').classList.add('hidden'); startTour(); break;
    case 'menu-music': sound.toggle('music'); toggleMenu(); toggleMenu(); paintSoundBtns(); break;
    case 'menu-sfx': sound.toggle('sfx'); toggleMenu(); toggleMenu(); paintSoundBtns(); break;
    case 'menu-force': $('menu').classList.add('hidden'); if (confirm('End the year for everyone now, even players who are not ready?')) act('forceEndYear'); break;
    case 'menu-results': $('menu').classList.add('hidden'); S.endClosed = false; renderEnding(); break;
    case 'menu-leave': case 'leave-game': if (a === 'leave-game' || confirm('Leave this game? You can rejoin later with the same name and code.')) socket.emit('room:leave', {}, () => { clearSession(); location.reload(); }); break;
    case 'close-ending': S.endClosed = true; renderEnding(); break;
  }
}
// Ending your year locks it in, so it takes a second click to be sure
let confirmTimer = null;
function endYear() {
  const m = me(); if (!m || m.ready || !m.alive) return;
  if (!S.confirmEnd) {
    S.confirmEnd = true; renderHud();
    clearTimeout(confirmTimer);
    confirmTimer = setTimeout(() => { S.confirmEnd = false; renderHud(); }, 4000);
    return;
  }
  S.confirmEnd = false; clearTimeout(confirmTimer);
  sound.play('lock');
  act('ready', { ready: true });
}
// the year timer: counts down every second
function tickTimer() {
  const el = $('yearTimer'), v = S.view; if (!el || !v) return;
  if (!v.deadline || v.over) { el.classList.add('hidden'); return; }
  const left = Math.max(0, Math.ceil((v.deadline - Date.now() - (S.skew || 0)) / 1000));
  el.classList.remove('hidden');
  el.classList.toggle('urgent', left <= 30);
  if (left <= 10 && left > 0 && left !== S.lastTick && !me()?.ready) { S.lastTick = left; sound.play('tick', { last: left <= 3 }); }
  el.innerHTML = `${icon('hourglass')}<b>${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}</b>`;
  el.title = 'When the timer runs out the year ends for everyone, ready or not.';
}
setInterval(tickTimer, 1000);

function toggleMenu() {
  const m = $('menu');
  if (!m.classList.contains('hidden')) return m.classList.add('hidden');
  m.innerHTML = `<button data-act="menu-tour">${icon('help')}How to play</button>`
    + (isHost() && !S.view.over ? `<button data-act="menu-force">${icon('hourglass')}Force end year (host)</button>` : '')
    + (S.view.over ? `<button data-act="menu-results">${icon('star')}Show results</button>` : '')
    + `<button data-act="menu-music">${icon(sound.musicOn ? 'sound' : 'mute')}Music: ${sound.musicOn ? 'on' : 'off'}</button>`
    + `<button data-act="menu-sfx">${icon(sound.sfxOn ? 'sound' : 'mute')}Sound effects: ${sound.sfxOn ? 'on' : 'off'}</button>`
    + `<button data-act="menu-leave">${icon('door')}Leave game</button>`;
  m.classList.remove('hidden');
}

// ---------- drawers ----------
const DRAWERS = { trade: 'Trade & Diplomacy', fund: 'Crisis Fund', chat: 'Council', chronicle: 'Chronicle' };
function toggleDrawer(k) { S.drawer === k ? closeDrawer() : openDrawer(k); }
function openDrawer(k) {
  if (S.drawer !== k) sound.play('open');
  S.drawer = k;
  $('drawerTitle').textContent = DRAWERS[k];
  for (const p of document.querySelectorAll('.dpane')) p.classList.toggle('on', p.id === 'd-' + k);
  $('drawer').classList.add('open'); $('drawer').setAttribute('aria-hidden', 'false'); document.body.classList.add('drawer-open');
  renderGame();
  if (k === 'chat') setTimeout(() => $('chatInput').focus(), 300);
}
function closeDrawer() { if (S.drawer) sound.play('close'); S.drawer = null; document.body.classList.remove('drawer-open'); $('drawer').classList.remove('open'); $('drawer').setAttribute('aria-hidden', 'true'); renderDock(); poke(); }

// ---------- floating country card ----------
function openCard(id) { S.card = id; renderCard(); renderMap(); }
function closeCard() { if (S.card == null) return; S.card = null; $('card').classList.add('hidden'); renderMap(); poke(); }
function placeCard() {
  const card = $('card'), c = S.map.countries[S.card];
  // the close-up shows your island alone: a neighbour's card sits at the left, under the title
  if (S.island) { card.style.left = '24px'; card.style.top = clamp(innerWidth > 1000 ? 150 : 120, 16, innerHeight - card.offsetHeight - 16) + 'px'; return; }
  const [x, y] = toScreen(c.label.x, c.label.y);
  const w = card.offsetWidth, h = card.offsetHeight;
  let left = x + 60; if (left + w > innerWidth - 16) left = x - 60 - w;
  left = clamp(left, 16, innerWidth - w - 16);
  const top = clamp(y - h / 2, 16, innerHeight - h - 16);
  card.style.left = left + 'px'; card.style.top = top + 'px';
}

// ---------- island close-up ----------
// The sky swoop (skyswoop.js) carries you between the world map and your island: the world camera punches
// in toward your capital as clouds close over it, the close-up is swapped in behind full cover, and the
// camera drops onto the island in three beats as the clouds part. Closing climbs back out the same way.
// The swoop owns the clock; these hooks own the cameras and the page. Neither touches game state.
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const swoop = new SkySwoop($('swoop'));
function isleBox() {
  // where the close-up puts your island: left of the side panel, in the band between title and chips
  const W = innerWidth, H = W > 1000 ? innerHeight : innerHeight * 0.46;
  return { x: 0, y: H * 0.2, w: W - ISLE_PANEL(W), h: H * 0.7 };
}
const setCam = (view, cam) => { view.fly = null; view.cam = { ...cam }; view.changed(); };
function openIsland() {
  if (!me() || S.island || swoop.busy) return;
  if (S.drawer) closeDrawer();
  closeCard();
  S.island = true;
  const el = $('island'), id = S.view.myId;
  S.worldCam = { ...world.cam };
  document.body.classList.add('island-flying');
  iso.setShape(S.map, id);
  // the band the island opens in: below the header (taller with the goods row), above the dock
  iso.inset = innerWidth > 1000 ? { t: me().unlimited ? 180 : 228, b: 96 } : null;
  renderIsland();
  renderMap();
  // the punch: toward your capital, about half way to where your island would fill the screen
  const L = S.map.countries[id].label, cap = world.mapToWorld(L.x, L.y), fill = world.camFor(id, isleBox());
  const punch = { cx: cap.x, cy: cap.y, w: clamp(world.cam.w * 0.4, fill.w * 0.55, fill.w * 1.2) };
  sound.play('whoosh-down'); sound.setScene('island');
  swoop.descend({
    punch: ms => ms ? world.flyTo(punch, ms, 'in') : setCam(world, punch),
    // behind full cover: the close-up replaces the map, high over your island, with nothing else in sight
    cover: () => {
      el.classList.remove('hidden', 'show-ui'); el.classList.add('show-map');
      document.body.classList.add('island-handoff');
      iso.beginDescent(); iso.start();
    },
    drop: (n, ms) => iso.dropBeat(n, reduceMotion() ? 0 : ms),
    // the last drop: the panels, chips and dock slide in as the camera settles
    ui: () => {
      document.body.classList.remove('island-flying');
      document.body.classList.add('island-open');
      el.classList.add('show-ui');
      renderDock();
    },
  }).then(() => { if (S.island) world.stop(); });
}
function closeIsland() {
  if (!S.island || swoop.busy) return;
  closeCard();
  S.island = false;
  const el = $('island');
  iso.clearHover(); $('hoverTip').classList.remove('on');
  document.body.classList.remove('island-open');
  document.body.classList.add('island-flying');
  el.classList.remove('show-ui');
  renderDock();
  sound.play('whoosh-up'); sound.setScene('world');
  swoop.ascend({
    rise: ms => { if (ms) iso.rise(ms); },
    cover: () => {
      el.classList.add('hidden'); el.classList.remove('show-map');
      document.body.classList.remove('island-handoff');
      iso.stop(); world.start();
    },
    drop: ms => { if (S.worldCam) { if (ms) world.flyTo(S.worldCam, ms, 'out'); else setCam(world, S.worldCam); } },
  }).then(() => { document.body.classList.remove('island-flying'); poke(); });
}

// ---------- news → toasts, year card ----------
const NEWS_ICON = { year: 'globe', disaster: 'alert', good: 'check', trade: 'trade', ally: 'shield', bad: 'alert', report: 'scroll', info: 'sun', summit: 'scales' };
function announceNews() {
  const v = S.view;
  if (v.over) { S.toastedNews = Math.max(S.toastedNews, ...v.news.map(n => n.id)); return; }
  const fresh = v.news.filter(n => n.id > S.toastedNews && n.to !== null && ['trade', 'ally', 'bad'].includes(n.kind));
  const disasters = v.news.filter(n => n.id > S.toastedNews && (n.kind === 'disaster' || n.kind === 'summit'));
  S.toastedNews = Math.max(S.toastedNews, ...v.news.map(n => n.id));
  for (const n of [...disasters, ...fresh].slice(-3)) toast(n.text.replace(/^\p{Extended_Pictographic}️?\s*/u, ''), n.kind === 'disaster' ? 'disaster' : n.kind === 'bad' ? 'err' : NEWS_ICON[n.kind]);

}
function yearCard(prev) {
  const v = S.view, d = Math.round((v.warming - prev.warming) * 10) / 10;
  const el = $('yearCard');
  el.innerHTML = `<div class="n">Year ${v.year}</div><div class="s">Global Warming ${v.warming} <span class="${d > 0 ? 'bad' : 'good'}">${d > 0 ? '▲' : '▼'} ${Math.abs(d)}</span> · Climate ${v.climate}</div>${v.summit ? '<div class="s summit-line">The Global Summit meets this year</div>' : ''}`;
  el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  sound.play('year');
}

// ---------- rendering ----------
function renderGame() {
  if (!S.view || !S.map) return;
  const v = S.view, m = me();
  const left = v.countries.filter(c => c.alive && !c.ready).length;
  const note = m?.ready && m.alive && !v.over ? `${icon('lock')}<span><b>Year ${v.year} locked in</b> · waiting for ${left} more ${left === 1 ? 'ruler' : 'rulers'}</span>` : '';
  for (const id of ['lockedNote', 'lockedNote2']) { const el = $(id); if (el) { el.innerHTML = note; el.classList.toggle('hidden', !note || (id === 'lockedNote2' && !['trade', 'fund'].includes(S.drawer))); } }
  document.body.classList.toggle('locked', !!note);
  document.body.classList.toggle('dead', !!m && !m.alive);
  renderMap(); renderMarkers(); renderHud(); renderDock();
  if (S.card != null) renderCard();
  if (S.island) renderIsland();
  if (S.drawer) ({ trade: renderTrade, fund: renderFund, chat: renderChat, chronicle: renderChronicle })[S.drawer]();
  renderSummitScreen();
  const banner = $('banner');
  if (m && !m.alive) { banner.innerHTML = `${icon('skull')} ${esc(m.name)} ${esc(m.cause)} in year ${m.elimYear}. You can still watch and talk.`; banner.classList.remove('hidden'); }
  else banner.classList.add('hidden');
  document.body.classList.toggle('has-banner', !banner.classList.contains('hidden'));
  renderEnding();
}

/** What both island views draw: your island in full, your allies' towns, and who has fallen. */
function viewState() {
  const v = S.view, m = me();
  const allyInfo = Object.fromEntries(v.countries.filter(c => v.allies.includes(c.id) && c.alive)
    .map(c => [c.id, { pop: c.pop, built: c.upgrades?.length || 0, land: Math.round(c.env?.land ?? 50), living: c.living }]));
  const dead = v.countries.filter(c => !c.alive).map(c => c.id);
  if (!m) return { allies: [], allyInfo: {}, dead, living: 50, litter: 0, litterWater: 0, pop: 0, popCap: 1, env: { air: 60, land: 60, water: 60 }, landUse: { agri: 50, coal: 20, oil: 15, copper: 15 }, upgrades: [], cleanShare: 0, alive: true, disaster: null, emissions: 0, civ: 0 };
  const civ = civProgress(m);
  return { allies: v.allies, allyInfo, dead, living: m.living, litter: m.envFactors?.litterLand || 0, litterWater: m.envFactors?.litterWater || 0, pop: m.pop, popCap: m.popCap, env: m.env, landUse: m.landUse, spec: m.spec, upgrades: m.upgrades, cleanShare: civ.clean, alive: m.alive, disaster: m.disaster ? { type: m.disaster.type } : null, emissions: m.emissions, civ: civ.value };
}
function renderMap() {
  const v = S.view; if (!v || !S.map) return;
  const haze = {};
  for (const c of v.countries) if (c.alive) haze[c.id] = clamp((c.emissions - 15) / 70, 0, 1);
  world.setState(viewState());
  world.setMarks({ hover: S.hover >= 0 ? S.hover : (S.card ?? -1), mine: v.myId ?? -1, allies: v.allies, dead: v.countries.filter(c => !c.alive).map(c => c.id), haze });
  // neighbours' names only where the title, the panel and the dock leave the sea clear
  const wide = innerWidth > 1000;
  const headB = document.querySelector('.island-head')?.getBoundingClientRect().bottom || 0;
  iso.setMarks({ clear: { l: 10, t: wide ? Math.max(120, headB + 12) : 160, r: ISLE_PANEL(innerWidth) + 10, b: wide ? 110 : 20 }, hover: S.hover >= 0 ? S.hover : (S.card ?? -1), mine: -1, unnamed: v.myId ?? -1, allies: v.allies, dead: v.countries.filter(c => !c.alive).map(c => c.id) });
}
function renderMarkers() {
  const v = S.view;
  $('markers').innerHTML = v.countries.map(c => {
    const L = S.map.countries[c.id].label, [x, y] = world.mapToScreen(L.x, L.y);
    if (!c.alive) return `<div class="marker dead" style="left:${x}px;top:${y - 58}px">${icon('skull')}</div>`;
    const pin = S.island ? '' : `<div class="marker pin ${c.id === v.myId ? 'mine' : ''}" style="left:${x}px;top:${y + 8}px">${icon(c.spec)}<span>${SPEC_TEXT[c.spec]}</span>${qTag(c.quality)}${c.ready && !v.over ? icon('lock', 'done') : ''}</div>`;
    if (c.disaster) return pin + `<div class="marker disaster ${c.disaster.collapse ? 'collapse' : ''}" style="left:${x}px;top:${y - 62}px" title="${esc(c.disaster.name)}">${icon(c.disaster.collapse ? 'fire' : 'alert')}</div>`;
    return pin;
  }).join('');
}

function gaugeColor(v, target, emergency) { return v <= target ? 'var(--good)' : v < emergency ? 'var(--warn)' : 'var(--bad)'; }
function gauge(label, ic, value, target, emergency) {
  return `<div class="gauge" title="${label}: ${value}. Must be ${target} or lower at the end."><div class="lbl"><span>${icon(ic)}${label}</span><b>${value}</b></div>
    <div class="bar"><i style="width:${clamp(value, 0, 100)}%;background:${gaugeColor(value, target, emergency)}"></i><b style="left:${target}%"></b></div></div>`;
}
function renderHud() {
  const v = S.view, m = me();
  $('treasury').classList.toggle('hidden', !m);
  // solo: unlimited gold and goods show as ∞
  const amt = n => m.unlimited ? '∞' : fmt(n), unl = m?.unlimited ? ' · unlimited in single player' : '';
  if (m && m.unlimited) {
    $('treasury').innerHTML = `<span class="res unl" title="In single player your gold and goods never run out">${icon('gold')}Unlimited gold and goods</span>`;
    $('isleRes').innerHTML = '';
  } else if (m) $('treasury').innerHTML = $('isleRes').innerHTML = `<span class="res gold-r" title="Gold: your only money${unl}">${icon('gold')}${amt(m.gold)}</span>`
    + RES.map(r => `<span class="res ${r === m.spec ? 'spec' : ''}" title="${RES_NAMES[r]}${r === m.spec ? ' (your specialty)' : ''}${unl}">${icon(r)}${amt(m.stock[r])}</span>`).join('');
  $('sky').innerHTML = `<div class="year"><div class="n">${v.over ? 'Fin' : 'Year ' + v.year}</div><div class="of">of ${v.years}</div></div>`
    + gauge('Warming', 'thermo', v.warming, v.targets.warming, v.targets.emergencyAt)
    + gauge('Climate', 'storm', v.climate, v.targets.climate, 100)
    + (v.emergency && !v.over ? '<span class="emerg">Emergency · gifts ×2</span>' : v.holdStreak ? `<span class="hold">On target ${v.holdStreak}/${v.hold}</span>` : '')
    + (v.summit ? `<button class="summit-chip" data-open="summit" title="The Global Summit meets this year. Vote on the new rules for every nation.">${icon('scales')}Summit${unvoted() ? ' · vote' : ''}</button>` : '');
  const alive = v.countries.filter(c => c.alive), readyN = alive.filter(c => c.ready).length;
  if (!m?.alive || v.over) { $('endTurn').innerHTML = ''; return; }
  const dots = `<span class="ready-dots">${alive.map(c => `<i class="${c.ready ? 'on' : ''}" title="${esc(c.playerName)}${c.ready ? ' is ready' : ' is still playing'}"></i>`).join('')}</span>`;
  const seal = m.ready
    ? `<button class="seal waiting" id="readyBtn" disabled title="Your year is locked in. The next one starts when everyone is ready${v.deadline ? ' or the timer runs out' : ''}.">${icon('lock')}<span><b>Locked in</b><small>${dots}${readyN}/${alive.length} ready</small></span></button>`
    : S.confirmEnd
      ? `<button class="seal confirm" id="readyBtn" title="You can't change anything after this until next year">${icon('lock')}<span><b>Lock in?</b><small>${unvoted() ? 'Summit ballot not cast yet' : 'Click again to confirm'}</small></span></button>`
      : `<button class="seal" id="readyBtn" title="Finish your year. It locks in your choices.">${icon('check')}<span><b>End year</b><small>${dots}${readyN}/${alive.length} ready</small></span></button>`;
  $('endTurn').innerHTML = `<div id="yearTimer" class="year-timer glass hidden"></div>${seal}`;
  tickTimer();
}
function renderDock() {
  const v = S.view; if (!v) return;
  for (const b of $('dock').querySelectorAll('[data-open]')) b.classList.toggle('on', b.dataset.open === S.drawer || (b.dataset.open === 'nation' && S.island && !S.drawer));
  $('bTrade').textContent = (v.trades.filter(t => t.status === 'pending' && t.from !== v.myId && (t.to === v.myId || t.public)).length + v.allyRequests.filter(r => r.to === v.myId).length) || '';
  if (S.drawer === 'chronicle') S.seenNews = Math.max(S.seenNews, ...v.news.map(n => n.id));
  const newsN = v.news.filter(n => n.id > S.seenNews).length;
  $('bNews').textContent = newsN ? Math.min(newsN, 99) : '';
  let chatN = 0;
  for (const [ch, msgs] of Object.entries(v.chats)) {
    if (S.drawer === 'chat' && ch === S.channel) S.seenChat[ch] = Math.max(0, ...msgs.map(x => x.id));
    chatN += msgs.filter(x => x.id > (S.seenChat[ch] || 0) && x.from !== v.myId).length;
  }
  $('bChat').textContent = chatN || '';
  $('bSummit').textContent = unvoted() || '';
  if (chatN > (S.chatN || 0)) sound.play('chat');
  S.chatN = chatN;
}

function disasterAlert(c, mine) {
  const d = c.disaster; if (!d) return '';
  const when = d.collapse ? `Collapsing (year ${d.collapse} of ${RULES.collapseYears}). Fixing it now costs 1.5×.` : `${d.deadline} year${d.deadline === 1 ? '' : 's'} left to fix it, or the nation collapses.`;
  let actions = '';
  const m = me();
  if (mine && c.alive) actions = `<div class="actions"><button class="btn danger sm" data-act="pay" ${frozen() ? 'disabled' : ''}>Pay ${fmt(Math.min(d.left, c.gold))} gold${d.left > c.gold ? ' (all you have)' : ''}</button><span class="fine">${fmt(d.left)} needed</span></div>`;
  else if (m?.alive && c.alive && !S.view.over) actions = `<div class="actions"><input id="aidAmount" type="number" min="1" placeholder="Gold" value="${esc(S.aid)}"><button class="btn sm" data-act="aid" data-id="${c.id}" ${frozen() ? 'disabled' : ''}>${icon('heart')}Send aid</button><span class="fine">${fmt(d.left)} needed</span></div>`;
  return `<div class="alert ${d.collapse ? 'critical' : ''}"><div class="t">${icon(d.collapse ? 'fire' : 'alert')}${esc(d.name)} · ${d.severity}</div><div class="d">${when}</div>${actions}</div>`;
}

function renderCard() {
  const v = S.view, c = country(S.card), m = me(); if (!c) return;
  const ally = v.allies.includes(c.id);
  let h = `<button class="iconbtn x" data-act="close-card" title="Close">${icon('close')}</button>
    <h2>${esc(c.name)}${ally ? '<span class="tag ally">Ally</span>' : ''}${!c.alive ? '<span class="tag dead">Fallen</span>' : ''}</h2>
    <div class="who">Ruled by ${esc(c.playerName)}${S.lobby?.players.find(p => p.name === c.playerName)?.bot ? ' · computer' : ''}</div>
    <div class="stats">
      <div><div class="k">People</div><div class="v">${popFmt(c.pop)}</div></div>
      <div><div class="k">Living</div><div class="v">${c.living}</div></div>
      <div><div class="k">GDP</div><div class="v">${fmt(c.gdp)}</div></div>
      <div><div class="k">Poverty</div><div class="v">${c.poverty}%</div></div>
      <div><div class="k">Emissions</div><div class="v">${c.emissions} CO₂</div></div>
      ${c.gifts != null ? `<div title="Open Books passed at the summit: every nation's gifts are public"><div class="k">Gifts to the fund</div><div class="v">${fmt(c.gifts)}</div></div>` : ''}
      <div title="What ${esc(c.name)} sells best, and the quality it arrives at. Seller rating: ${c.rating == null ? 'no sales yet' : c.rating}"><div class="k">Specialty</div><div class="v spec-v">${icon(c.spec)}${SPEC_TEXT[c.spec]}${qTag(c.quality)}</div></div>
    </div>`;
  if (c.gold !== undefined) h += `<div class="peek">${icon('shield')}<span class="res">${icon('gold')}${fmt(c.gold)}</span>${RES.map(r => `<span class="res">${icon(r)}${fmt(c.stock[r])}</span>`).join('')}<span>Specialty: <b>${SPEC_TEXT[c.spec]}</b></span></div>`;
  if (!c.alive) h += `<p class="fine">${esc(c.name)} ${esc(c.cause)} in year ${c.elimYear}.</p>`;
  h += disasterAlert(c, false);
  if (c.alive && m?.alive && !v.over && m.ready) h += `<p class="fine lock-line">${icon('lock')}Locked in until next year</p>`;
  else if (c.alive && m?.alive && !v.over) {
    const outReq = v.allyRequests.some(r => r.from === v.myId && r.to === c.id), inReq = v.allyRequests.some(r => r.from === c.id && r.to === v.myId);
    h += `<div class="actions"><button class="btn gold sm" data-act="trade-with" data-id="${c.id}">${icon('trade')}Trade</button>`;
    if (ally) h += `<button class="btn sm" data-act="chat-with" data-id="${c.id}">${icon('chat')}Whisper</button><button class="btn ghost sm" data-act="ally-leave" data-id="${c.id}">End alliance</button>`;
    else if (inReq) h += `<button class="btn sm" data-act="ally-accept" data-id="${c.id}">${icon('shield')}Accept alliance</button><button class="btn ghost sm" data-act="ally-decline" data-id="${c.id}">Decline</button>`;
    else if (outReq) h += `<span class="fine">Alliance request sent…</span>`;
    else h += `<button class="btn sm" data-act="ally-request" data-id="${c.id}">${icon('shield')}Secret alliance</button>`;
    h += '</div>';
  }
  const card = $('card');
  card.innerHTML = h; card.classList.remove('hidden');
  placeCard();
}

// ---- island ----
function sparkline(values, color) {
  if (values.length < 2) return '';
  const W = 300, H = 54, lo = Math.min(...values) * 0.97, hi = Math.max(...values) * 1.03 || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * W},${H - ((v - lo) / (hi - lo || 1)) * (H - 6) - 3}`);
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><defs><linearGradient id="sg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".35"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
    <polygon points="0,${H} ${pts.join(' ')} ${W},${H}" fill="url(#sg)"/><polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
}
// one rule for colour: green only when it is good, red only when it is bad, plain in between
const envTone = x => (x >= 60 ? 'good' : x < 20 ? 'bad' : '');
const envColor = x => (x >= 60 ? 'var(--good)' : x < 20 ? 'var(--bad)' : 'var(--text)');
/** ▲ / ▼ against last year, coloured by direction; nothing when it barely moved. */
function trendMark(now, before, fmtD = d => Math.abs(d).toFixed(0)) {
  const d = now - before;
  if (before == null || Math.abs(d) < 0.5) return '';
  return `<i class="tr ${d > 0 ? 'up' : 'down'}" title="${d > 0 ? '+' : '−'}${fmtD(d)} since last year">${d > 0 ? '▲' : '▼'}</i>`;
}

function renderIsland() {
  const v = S.view, m = me(); if (!m) return;
  const civ = civProgress(m);
  skyTint(m, civ.clean);
  iso.setState(viewState());
  $('isleName').textContent = m.name;
  $('isleSub').innerHTML = `Ruled by ${esc(m.playerName)}<span class="sep-dot">·</span>Specialty <b>${SPEC_TEXT[m.spec]}</b>${qTag(m.baseQuality)}`;
  const last = m.trend.length > 1 ? m.trend[m.trend.length - 2] : null;
  const dPop = last ? m.pop - last.pop : 0, pct = last?.pop ? dPop / last.pop * 100 : 0;
  const popD = Math.abs(pct) < 0.05 ? '<span class="steady">steady</span>' : `<span class="${pct > 0 ? 'good' : 'bad'}">${pct > 0 ? '▲' : '▼'}${Math.abs(pct).toFixed(1)}%</span>`;
  const env = k => { const x = Math.round(m.env[k]); return `<div class="st ${envTone(x)}" title="${k[0].toUpperCase() + k.slice(1)} quality: 60+ is clean, under 20 is dangerous">
      <span class="k">${icon(k)}${k[0].toUpperCase() + k.slice(1)}</span><span class="v">${x}${trendMark(x, last?.[k])}</span><span class="mb"><b style="width:${x}%"></b></span></div>`; };
  const cleanPct = Math.round(civ.clean * 100);
  $('isleStats').innerHTML = `
    <div class="st" title="Population · room for ${popFmt(m.popCap)}"><span class="k">${icon('people')}People</span><span class="v">${popFmt(m.pop)}${popD}</span></div>
    ${env('air')}${env('land')}${env('water')}
    <div class="st ${cleanPct >= 60 ? 'good' : ''}" title="Share of your power that is clean"><span class="k">${icon('energy')}Clean power</span><span class="v">${cleanPct}%</span><span class="mb"><b style="width:${cleanPct}%"></b></span></div>
    <div class="st civ-st" title="Civilization: buildings, living conditions and clean power. ${civ.next ? `${civ.next} at ${civ.to}.` : 'The peak of civilization.'}"><span class="k">${icon('temple')}${civ.age}</span><span class="v">${civ.value}<small>/100</small></span><span class="mb gold"><b style="width:${civ.value}%"></b></span></div>`;
  for (const b of $('isleTabs').children) b.classList.toggle('on', b.dataset.itab === S.itab);
  for (const p of ['overview', 'resources', 'build', 'laws']) $('i-' + p).classList.toggle('hidden', p !== S.itab);
  ({ overview: renderOverview, resources: renderResources, build: renderBuild, laws: renderLaws })[S.itab](civ);
}

/** Why the land and water are getting dirtier (or cleaner): one short line each, the full reason on hover. */
function envWhy(m) {
  const f = m.envFactors; if (!f) return '';
  const n = x => x.toFixed(1), rows = [];
  const amt = (x, ic) => `<span class="${x < 0 ? 'bad' : 'good'}">${x < 0 ? '−' : '+'}${n(Math.abs(x))}${icon(ic)}</span>`;
  const fix = id => `<button class="fix" data-itab="build" data-goto="${id}" title="Open it in Build">${icon('plus')}${esc(UPGRADE[id].name)}</button>`;
  const row = (k, ic, name, parts, tip, extra = '') => rows.push(`<li class="${k}" title="${esc(tip)}">${icon(ic)}<b>${name}</b><span class="d">${parts}</span>${extra}</li>`);
  if (f.litterLand >= 0.05) row('bad', 'land', 'Litter', amt(-f.litterLand, 'land') + amt(-f.litterWater, 'water'),
    (f.edu > 0 ? `Schooling has cut litter by ${Math.round(f.edu * 100)}%.` : 'Nobody has taught people not to litter.') + (f.recycle > 0 ? ` Recycling takes away ${Math.round(f.recycle * 100)}% more.` : ''),
    f.edu > 0 ? '' : fix('schools'));
  else row('good', 'check', 'No litter', '', 'Your people are educated and keep the streets clean.');
  if (f.fallout >= 0.05) row('bad', 'air', 'Acid rain', amt(-f.fallout, 'land') + amt(-f.fallout, 'water'), 'Dirty air settles on your land and water.', m.upgrades.includes('scrubbers') ? '' : fix('scrubbers'));
  if (f.runoff >= 0.05) row('bad', 'water', 'Runoff', amt(-f.runoff, 'water'), 'Dirty land washes into the rivers.' + (f.held > 0 ? ` Wetlands and farms hold back ${Math.round(f.held * 100)}%.` : ''), m.upgrades.includes('wetlands') ? '' : fix('wetlands'));
  if (Math.abs(f.sea) >= 0.05) row(f.sea > 0 ? 'good' : 'bad', 'globe', 'The sea', amt(f.sea, 'water'), f.sea > 0 ? 'Cleaner water from other islands reaches your coast.' : 'Dirty water from other islands drifts to your coast.');
  return `<ul class="why">${rows.join('')}</ul>`;
}
/** The island's sky: hazy brown over dirty air and fossil power, clear blue when air is clean. */
function skyTint(m, clean) {
  const a = clamp(0.35 + (m.env.air - 20) / 60 * 0.5 + clean * 0.15, 0, 1);
  const mix = (x, y) => x.map((v, i) => Math.round(v + (y[i] - v) * a));
  const el = $('island').style;
  el.setProperty('--sky-a', `rgb(${mix([64, 74, 78], [30, 98, 128])})`);
  el.setProperty('--sky-b', `rgb(${mix([24, 30, 33], [10, 38, 52])})`);
}
function renderOverview(civ) {
  const v = S.view, m = me(), f = m.forecast;
  const pops = m.trend.map(t => t.pop);
  const prevPop = pops.length > 1 ? pops[pops.length - 2] : m.pop;
  const growth = prevPop ? (m.pop - prevPop) / prevPop * 100 : 0;
  const fuelHave = m.stock.coal + m.stock.oil * 1.5;
  const fuelNeed = Math.max(0, f.energyNeed - m.cleanEnergy);
  const foodHave = m.stock.agri + f.produced.agri;
  const co2 = Math.round(Math.min(fuelNeed, fuelHave));
  const fee = Math.max(0, co2 - v.allowance) * RULES.carbonFee;
  const foodOk = foodHave >= f.foodNeed, energyOk = m.cleanEnergy + fuelHave >= f.energyNeed;
  const cleanPct = clamp(m.cleanEnergy / Math.max(1, f.energyNeed) * 100, 0, 100);
  const r = m.lastReport;
  const steady = Math.abs(growth) < 0.05;
  $('i-overview').innerHTML = `
    ${disasterAlert(m, true)}
    <section class="block">
      <h4>This year</h4>
      <div class="needs">
        <div class="need ${foodOk ? '' : 'bad'}">${icon('agri')}<div><div class="t">Food</div><div class="s">${fmt(f.foodNeed)} needed · ${fmt(foodHave)} ready</div></div><span class="ok ${foodOk ? 'yes' : 'no'}">${foodOk ? 'Enough' : 'Short'}</span></div>
        <div class="need ${energyOk ? '' : 'bad'}">${icon('energy')}<div><div class="t">Energy</div><div class="s">${fmt(f.energyNeed)} needed · ${fmt(m.cleanEnergy + fuelHave)} ready</div></div><span class="ok ${energyOk ? 'yes' : 'no'}">${energyOk ? 'Enough' : 'Short'}</span></div>
        <div class="need">${icon('factory')}<div><div class="t">Carbon</div><div class="s">≈${fmt(co2)} CO₂ · ${v.allowance} free</div></div><span class="ok ${fee ? 'meh' : 'yes'}">${fee ? `Fee ≈ ${fmt(fee)}` : 'No fee'}</span></div>
      </div>
      ${!foodOk || !energyOk ? `<div class="row-btns"><button class="btn sm" data-open="trade">${icon('trade')}Buy it</button><button class="btn ghost sm" data-itab="resources">${icon('land')}Land use</button></div>` : ''}
    </section>
    <section class="block">
      <h4>Your people</h4>
      <div class="headline"><div class="big">${popFmt(m.pop)}</div><div class="delta ${steady ? 'steady' : growth > 0 ? 'good' : 'bad'}">${steady ? 'No change last year' : `${growth > 0 ? '▲' : '▼'} ${Math.abs(growth).toFixed(1)}% last year`}</div></div>
      ${sparkline(pops, '#cfe0d8')}
      <div class="kv3">
        <div title="People grow with clean air, land and water, food and services."><span>Room for</span><b>${popFmt(m.popCap)}</b></div>
        <div title="Living conditions. ${RULES.goodLiving}+ is good."><span>Living</span><b class="${m.living >= RULES.goodLiving ? 'good' : m.living < 15 ? 'bad' : ''}">${m.living}<small> / ${RULES.goodLiving}</small></b></div>
        ${(() => { const L = townLook(m.living); return `<div title="${L.next ? `At ${L.next[0]}+ living your towns turn ${L.next[2].toLowerCase()}.` : 'Gardens and flowers everywhere.'}"><span>Towns</span><b>${L.name}</b></div>`; })()}
      </div>
    </section>
    <section class="block">
      <h4>What changes your land and water</h4>
      ${envWhy(m)}
    </section>
    <section class="block">
      <h4>Energy</h4>
      <div class="mix" title="Clean vs fossil energy"><i style="width:${cleanPct}%;background:var(--good)"></i><i style="width:${100 - cleanPct}%;background:#6f6458"></i></div>
      <div class="legend mix-key"><span><i style="background:var(--good)"></i>Clean ${fmt(m.cleanEnergy)}</span><span title="Burns coal first, then oil & gas"><i style="background:#6f6458"></i>Fuel ${fmt(Math.max(0, f.energyNeed - m.cleanEnergy))}</span><span class="sp"></span>${cleanPct < 100 ? `<button class="fix" data-itab="build" data-goto="solar">${icon('plus')}Clean power</button>` : ''}</div>
    </section>
    ${r ? `<section class="block"><h4>Last year</h4><div class="report">
      <div><span>Taxes</span><span class="good">+${fmt(r.taxes)}</span></div>
      ${r.tourism ? `<div><span>Tourism</span><span class="good">+${fmt(r.tourism)}</span></div>` : ''}
      ${r.mined ? `<div><span>Gold mines</span><span class="good">+${fmt(r.mined)}</span></div>` : ''}
      ${r.dividend ? `<div><span>Carbon dividend</span><span class="good">+${fmt(r.dividend)}</span></div>` : ''}
      <div><span>Running costs</span><span class="bad">−${fmt(r.running)}</span></div>
      ${r.treasury ? `<div><span>Treasury upkeep</span><span class="bad">−${fmt(r.treasury)}</span></div>` : ''}
      ${r.fee ? `<div><span>Carbon fee</span><span class="bad">−${fmt(r.fee)}</span></div>` : ''}
      <div><span>Food</span><span class="${r.shortfall > 0 ? 'bad' : ''}">${r.shortfall > 0 ? `${Math.round(r.shortfall * 100)}% short` : 'Everyone fed'}</span></div>
      <div><span>Energy</span><span>${Math.round(r.energyRatio * 100)}% met · ${fmt(r.co2)} CO₂</span></div>
    </div></section>` : ''}`;
}

const CAT_ICON = { Energy: 'energy', 'Clean air': 'air', 'Clean land': 'land', 'Clean water': 'water', Education: 'cap', Health: 'cross', Infrastructure: 'road' };
const fxTags = u => (u.fx || []).map(([ic, t]) => `<span class="fx">${icon(ic)}${t}</span>`).join('')
  + (SERVICE_CATS.includes(u.cat) ? `<span class="fx">${icon('heart')}Living</span>` : '');
function renderBuild() {
  const m = me(), over = S.view.over;
  $('i-build').innerHTML = `<div class="build-key" title="Buildings cost gold and materials: food, coal, oil & gas or copper. Upkeep is 3% of the gold price every year. They start working at the end of the year.">${icon('hourglass')}Works from next year<span>·</span>${icon('gold')}3% upkeep a year</div>`
    + Object.keys(CAT_ICON).map(cat => `<div class="upg-cat"><h4>${icon(CAT_ICON[cat])}${cat}</h4>${UPGRADES.filter(u => u.cat === cat).map(u => {
      const built = m.upgrades.includes(u.id), reqOk = m.buildable.find(b => b.id === u.id)?.ok;
      const cost = m.buildable.find(b => b.id === u.id)?.cost ?? u.cost;
      const mat = Object.entries(u.mat || {}), goldOk = m.gold >= cost, cuOk = mat.every(([r, n]) => m.stock[r] >= n);
      let right;
      if (built) right = `<span class="done">${icon('check')}Built</span>`;
      else if (!reqOk) right = `<span class="lock" title="Needs ${esc(u.req)}">${icon('lock')}${esc(u.req)}</span>`;
      else right = `<button class="btn ${goldOk && cuOk && !frozen() ? 'gold' : ''} sm" data-act="build" data-upg="${u.id}" ${goldOk && cuOk && !frozen() ? '' : 'disabled'}>Build</button>`;
      return `<div class="upg ${built ? 'built' : ''}" data-upgid="${u.id}" title="${esc(u.desc)}"><div class="nm">${esc(u.name)}</div><div class="fxs">${fxTags(u)}</div>
        <div class="cost"><span class="${goldOk || built ? '' : 'short'}" title="Gold${cost < u.cost ? ` (${fmt(u.cost)} before the summit discount)` : ''}">${icon('gold')}${fmt(cost)}${cost < u.cost ? '<small class="disc">summit</small>' : ''}</span>${mat.map(([r, n]) => `<span class="${m.stock[r] >= n || built ? '' : 'short'}" title="${RES_NAMES[r]}">${icon(r)}${n}</span>`).join('')}</div>${right}</div>`;
    }).join('')}</div>`).join('');
}

/** What each good is for: food feeds people, coal and oil burn for power, and all four build. */
const USES = Object.fromEntries(RES.map(r => [r, UPGRADES.filter(u => u.mat?.[r]).map(u => u.name)]));
function renderResources() {
  const m = me(), f = m.forecast, dis = frozen();
  const use = { agri: 'Feeds your people', coal: 'Fuel for power', oil: 'Fuel for power (×1.5)', copper: 'Wires the grid' };
  $('stores').innerHTML = `<table class="res-t"><tr><th>Goods</th><th>Stock</th><th title="Next harvest">Harvest</th><th title="What's left in the ground">Deposits</th><th title="How many buildings need it">Builds</th></tr>
    ${RES.map(k => `<tr class="${k === m.spec ? 'spec' : ''}"><td title="${use[k]}">${icon(k)}${RES_NAMES[k]}${k === m.spec ? qTag(m.quality) : ''}</td><td>${m.unlimited ? '∞' : fmt(m.stock[k])}</td><td>+${fmt(f.produced[k])}</td><td>${k === 'agri' ? '∞' : fmt(m.reserves[k])}</td><td title="${esc(USES[k].join(', '))}">${USES[k].length}</td></tr>`).join('')}
  </table>
  <div class="fxs uses"><span class="fx">${icon('agri')}Food feeds people</span><span class="fx">${icon('energy')}Coal and oil make power</span><span class="fx">${icon('temple')}All four build</span></div>
  <div class="row-btns"><button class="btn sm" data-open="trade">${icon('trade')}Trade goods</button><button class="btn ghost sm" data-open="fund">${icon('fund')}Give to the fund</button></div>`;
  if (!S.luDirty) for (const r of RES) $(`lu-${r}`).value = m.landUse[r];
  paintSliders();
  for (const r of RES) $(`lul-${r}`).classList.toggle('spec', r === m.spec);
  $('luNote').innerHTML = `<span class="fx">${icon(m.spec)}${SPEC_TEXT[m.spec]} 100%</span>${m.retrained ? `<span class="fx">${icon(m.retrained)}${RES_NAMES[m.retrained]} ${RULES.retrainEff * 100}%</span>` : ''}<span class="fx dim">Other farming ${RULES.agriEff * 100}%</span><span class="fx dim">Other mining ${RULES.otherEff * 100}%</span>`;
  $('qualityNow').innerHTML = `<div class="tiers">${RULES.qualityTiers.map(t => `<span class="tier ${t.name === m.quality ? 'on' : ''} q-${t.name.toLowerCase()}" title="${t.name} quality: buyers get ×${t.q} of what they paid for">${t.name}<small>×${t.q}</small></span>`).join('')}</div>
    <p class="fine">Your ${esc(SPEC_TEXT[m.spec])} ships at <b>${m.quality}</b> quality${m.cutCorners ? ` (normally ${m.baseQuality})` : ''}. Buyers see it on your offers.</p>`;
  $('pol-cut').checked = m.cutCorners;
  for (const el of $('i-resources').querySelectorAll('input')) el.disabled = dis;
  let rt = '';
  if (m.spec === 'coal') {
    rt = '<h4>Just transition</h4>';
    if (m.retrained) rt += `<p class="fine">Your coal workers were retrained for ${RES_NAMES[m.retrained]}.</p>`;
    else if (m.upgrades.includes('schools')) rt += `<p class="fine" style="margin-bottom:10px">Retrain your coal miners: another resource at ${RULES.retrainEff * 100}%, with new deposits.</p><div class="actions">${['copper', 'oil', 'agri'].map(r => `<button class="btn sm" data-act="retrain" data-res="${r}" ${dis ? 'disabled' : ''}>${icon(r)}${RES_NAMES[r]}</button>`).join('')}</div>`;
    else rt += `<p class="fine">Needs Public schools.</p>`;
  }
  $('retrainBlock').innerHTML = rt;
  $('retrainBlock').classList.toggle('hidden', !rt);
}

function renderLaws() {
  const m = me(), dis = frozen();
  for (const seg of $('policies').querySelectorAll('[data-pol]')) for (const b of seg.children) { b.classList.toggle('on', m.policies[seg.dataset.pol] === b.dataset.val); b.disabled = dis; }
}

// ---- drawers ----
function renderTrade() {
  const v = S.view, m = me(); if (!m) return;
  const others = v.countries.filter(c => c.id !== v.myId && c.alive);
  if (S.tradeTo !== 'all' && !others.some(c => c.id === S.tradeTo)) S.tradeTo = null;
  $('tradePartners').innerHTML = (others.length ? `<button class="chip everyone ${S.tradeTo === 'all' ? 'on' : ''}" data-act="pick-partner" data-id="all">${icon('globe')}Everyone <span class="faint">public</span></button>` : '') + others.map(c => `<button class="chip ${c.id === S.tradeTo ? 'on' : ''}" data-act="pick-partner" data-id="${c.id}">${v.allies.includes(c.id) ? icon('shield') : ''}${esc(c.name)}<span class="chip-spec" title="${esc(c.playerName)} · sells ${SPEC_TEXT[c.spec]} at ${c.quality} quality">${icon(c.spec)}${qTag(c.quality)}</span></button>`).join('') || '<p class="empty">No one left to trade with.</p>';
  for (const k of KEYS) $(`have-t-${k}`).innerHTML = `you have ${m.unlimited ? '∞' : fmt(k === 'gold' ? m.gold : m.stock[k])}${k === m.spec ? ' · ' + qTag(m.quality) : ''}`;
  const name = id => esc(country(id)?.name);
  const dis = frozen();
  for (const el of $('d-trade').querySelectorAll('.ledger input, #sendTrade, #clearTrade')) el.disabled = dis;
  $('sendTrade').textContent = S.tradeTo === 'all' ? 'Post to everyone' : S.tradeTo != null ? `Send to ${country(S.tradeTo)?.name}` : 'Send offer';
  const incoming = v.trades.filter(t => t.from !== v.myId && (t.to === v.myId || (t.public && t.status === 'pending'))).reverse();
  $('incoming').innerHTML = incoming.length ? incoming.map(t => `<div class="offer ${t.public ? 'public' : ''}"><div class="top"><span class="who">${name(t.from)}${t.public ? ' <span class="tag pub">Public</span>' : ''}</span><span class="status ${t.status}">${t.status}</span></div>
      <div class="line"><span>They give</span>${goods(t.give, t.q?.give)}</div><div class="line"><span>They want</span>${goods(t.get, t.q?.get)}</div>
      ${t.status === 'pending' && !dis ? `<div class="actions"><button class="btn gold sm" data-act="accept-trade" data-id="${t.id}">${t.public ? 'Take it' : 'Accept'}</button>${t.public ? '<span class="fine">First to take it gets it</span>' : `<button class="btn ghost sm" data-act="decline-trade" data-id="${t.id}">Decline</button>`}</div>` : ''}</div>`).join('')
    : '<p class="empty">No offers yet.</p>';
  const outgoing = v.trades.filter(t => t.from === v.myId).reverse();
  const toWho = t => t.public ? (t.status === 'accepted' ? `Public · taken by ${name(t.to)}` : 'To everyone') : `To ${name(t.to)}`;
  $('outgoing').innerHTML = outgoing.length ? outgoing.map(t => `<div class="offer ${t.public ? 'public' : ''}"><div class="top"><span class="who">${toWho(t)}</span><span class="status ${t.status}">${t.status === 'pending' && t.public ? 'open' : t.status}</span></div>
      <div class="line"><span>You give</span>${goods(t.give, t.q?.give)}</div><div class="line"><span>You want</span>${goods(t.get, t.q?.get)}</div>
      ${dis ? '' : `<div class="actions">${t.status === 'pending' ? `<button class="btn ghost sm" data-act="cancel-trade" data-id="${t.id}">Withdraw</button>` : ''}<button class="btn sm" data-act="reuse-trade" data-id="${t.id}">${icon('trade')}Use again</button></div>`}</div>`).join('')
    : '<p class="empty">You haven\'t sent any offers.</p>';
  const inReq = v.allyRequests.filter(r => r.to === v.myId), outReq = v.allyRequests.filter(r => r.from === v.myId);
  let al = `<div class="fxs" style="margin-bottom:10px"><span class="fx">${icon('eye')}See their stores</span><span class="fx">${icon('chat')}Whisper</span><span class="fx">${icon('lock')}Secret</span></div>`;
  al += inReq.map(r => `<div class="offer"><div class="top"><span class="who">${name(r.from)} wants an alliance</span></div>${dis ? '' : `<div class="actions"><button class="btn gold sm" data-act="ally-accept" data-id="${r.from}">Accept</button><button class="btn ghost sm" data-act="ally-decline" data-id="${r.from}">Decline</button></div>`}</div>`).join('');
  al += outReq.map(r => `<p class="fine">Waiting for ${name(r.to)} to answer…</p>`).join('');
  al += v.allies.map(id => `<div class="offer"><div class="top"><span class="who">${icon('shield')} ${name(id)}</span><span class="tag ally">Ally</span></div><div class="actions"><button class="btn sm" data-act="chat-with" data-id="${id}">${icon('chat')}Whisper</button><button class="btn ghost sm" data-act="ally-leave" data-id="${id}">End</button></div></div>`).join('');
  if (!v.allies.length && !inReq.length) al += '<p class="empty">No allies. Click an island on the map to propose one.</p>';
  $('alliances').innerHTML = al;
}

function chart(history) {
  const W = 380, H = 120, years = S.view.years, x = y => y / years * W, y = v => H - v / 100 * H;
  const line = k => history.map(h => `${x(h.year)},${y(h[k])}`).join(' ');
  const t = S.view.targets;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
    <rect x="0" y="${y(t.warming)}" width="${W}" height="${H - y(t.warming)}" fill="rgba(143,211,168,.07)"/>
    <line x1="0" x2="${W}" y1="${y(t.warming)}" y2="${y(t.warming)}" stroke="rgba(143,211,168,.6)" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>
    <polyline points="${line('climate')}" fill="none" stroke="#8ec5e8" stroke-width="2" vector-effect="non-scaling-stroke"/>
    <polyline points="${line('warming')}" fill="none" stroke="#f0b35e" stroke-width="2.4" vector-effect="non-scaling-stroke"/></svg>`;
}
function renderFund() {
  const v = S.view, m = me();
  $('fundInfo').innerHTML = `<div class="big-gauges">${gauge('Global Warming', 'thermo', v.warming, v.targets.warming, v.targets.emergencyAt)}${gauge('Climate Change', 'storm', v.climate, v.targets.climate, 100)}</div>
    ${chart(v.history)}
    <div class="legend"><span><i style="background:#f0b35e"></i>Warming</span><span><i style="background:#8ec5e8"></i>Climate</span><span><i style="background:rgba(143,211,168,.7)"></i>Target zone</span></div>
    <div class="goal" title="Otherwise everyone loses, however rich they are.">${icon('star')}<span>Win: <b>Warming ≤ ${v.targets.warming}</b> and <b>Climate ≤ ${v.targets.climate}</b> for the last ${v.hold} years</span></div>
    <ul class="rules">
      <li title="Warming rises as nations burn coal and oil, and creeps up on its own. Climate follows warming a few years later; a wild climate shrinks harvests and brings more disasters.">${icon('fund')}<span>Gifts cool warming, up to <b>−${RULES.maxDrop}</b> a year</span></li>
      <li title="At warming ${v.targets.emergencyAt} or more it's an emergency.">${icon('alert')}<span>Warming ${v.targets.emergencyAt}+: gifts count <b>×2</b></span></li>
      <li title="Half of every fee goes to the fund, half to nations under the limit.">${icon('gold')}<span>Carbon fee: <b>${v.carbonFee ?? RULES.carbonFee}</b> gold per CO₂ over ${v.allowance}</span></li>
    </ul>
    ${m ? `<div class="mini-stats"><div><div class="k">Your CO₂ last year</div><div class="v">${m.emissions}</div></div><div><div class="k">You've given</div><div class="v gold-t">${fmt(m.contributed)}</div></div>
      <div><div class="k">Fees paid</div><div class="v">${fmt(m.feesPaid)}</div></div><div><div class="k">Dividends</div><div class="v">${fmt(m.dividends)}</div></div></div>` : ''}
    ${v.laws?.includes('openbooks') ? `<section class="block"><h4>${icon('eye')}Gifts on record · Open Books</h4>${[...v.countries].sort((a, b) => (b.gifts || 0) - (a.gifts || 0)).map(c => `<div class="gift-row"><span>${esc(c.name)}</span><b>${fmt(c.gifts || 0)}</b></div>`).join('')}</section>` : ''}`;
  if (m) for (const k of KEYS) $(`have-f-${k}`).textContent = `you have ${fmt(k === 'gold' ? m.gold : m.stock[k])}`;
  const dis = frozen();
  for (const el of $('d-fund').querySelectorAll('input, #contribBtn')) el.disabled = dis;
}

// ---------- the Global Summit: a full-screen secret ballot ----------
/** Motions still waiting for this nation's ballot (0 once it's cast, or when there's no summit). */
function unvoted() {
  const v = S.view, m = me();
  return v?.summit && m?.alive && !v.over && !v.summit.myBallot ? v.summit.motions.length : 0;
}
const motionFx = mo => (mo.fx || []).map(([ic, t]) => `<span class="fx">${icon(ic)}${t}</span>`).join('');
function openSummit(mode) {
  if (!S.view || S.view.over) return;
  S.summitMode = mode || (S.view.summit ? 'vote' : 'info');
  if (!S.summitOpen) sound.play(mode === 'reveal' ? 'year' : 'open');
  S.summitOpen = true; closeCard(); if (S.drawer) closeDrawer();
  S.summitHtml = null; renderSummitScreen();
  // the cards rise in once, when the screen opens, not on every update
  const el = $('summitScreen'); el.classList.remove('enter'); void el.offsetWidth; el.classList.add('enter');
  clearTimeout(S.summitEnter); S.summitEnter = setTimeout(() => el.classList.remove('enter'), 1200);
}
function closeSummit() { if (!S.summitOpen) return; S.summitOpen = false; sound.play('close'); renderSummitScreen(); renderHud(); poke(); }
function renderSummitScreen() {
  const el = $('summitScreen'), v = S.view;
  if (!S.summitOpen || !v || v.over) { el.classList.add('hidden'); document.body.classList.remove('summit-open'); return; }
  document.body.classList.add('summit-open');
  const m = me(), s = v.summit, laws = v.laws || [];
  const lawList = laws.length ? `<div class="sm-laws">${laws.map(id => `<span class="fx" title="${esc(MOTION[id].desc)}">${icon('check')}${esc(MOTION[id].name)}</span>`).join('')}</div>` : '<p class="fine">None yet. Every nation still plays by the starting rules.</p>';
  let h;
  if (S.summitMode === 'reveal' && v.summits?.length) {
    const su = v.summits.at(-1);
    h = `<div class="eyebrow">Year ${su.year} · Global Summit</div><h1 class="sm-title">The Summit has decided</h1>
      <p class="sm-sub">The ballots were secret, and only the totals are known. What passed now applies to every nation for the rest of the game.</p>
      <div class="sm-cards">${su.results.map(r => { const mo = MOTION[r.id], tot = Math.max(1, r.yes + r.no);
        return `<div class="sm-card result ${r.passed ? 'passed' : 'failed'}"><div class="verdict">${icon(r.passed ? 'check' : 'close')}${r.passed ? 'Passed' : 'Rejected'}</div><h3>${esc(mo.name)}</h3><p>${esc(mo.desc)}</p>
          <div class="tallybar"><i class="y" style="width:${r.yes / tot * 100}%"></i><i class="n" style="width:${r.no / tot * 100}%"></i></div>
          <div class="tallies"><span class="y">${r.yes} Yes</span><span class="n">${r.no} No</span>${r.abstain ? `<span>${r.abstain} did not vote</span>` : ''}</div></div>`; }).join('')}</div>
      <div class="sm-actions"><button class="btn gold" data-act="close-summit">Continue</button></div>`;
  } else if (s) {
    const cast = s.myBallot, draft = cast || S.ballot || {}, all = s.motions.every(id => draft[id]), can = m?.alive && !cast;
    h = `<div class="eyebrow">Year ${s.year} · Global Summit</div><h1 class="sm-title">The nations convene</h1>
      <p class="sm-sub">The summit has put ${s.motions.length} new rules on the table. Vote on each in secret. A rule passes with more Yes than No votes, and applies to <b>every nation</b> from next year until the end of the game.</p>
      <div class="sm-cards">${s.motions.map((id, i) => { const mo = MOTION[id], my = draft[id];
        return `<div class="sm-card ${my || ''} ${cast ? 'cast' : ''}"><div class="num">Motion ${i + 1}</div><h3>${esc(mo.name)}</h3><p>${esc(mo.desc)}</p><div class="fxs">${motionFx(mo)}</div>
          <div class="sm-vote">${['yes', 'no'].map(vt => `<button class="vb ${vt} ${my === vt ? 'on' : ''}" data-act="vote" data-motion="${id}" data-vote="${vt}" ${can ? '' : 'disabled'}>${icon(vt === 'yes' ? 'check' : 'close')}${vt === 'yes' ? 'Yes' : 'No'}</button>`).join('')}</div></div>`; }).join('')}</div>
      <div class="sm-foot">${icon('lock')}<span>${cast ? '<b>Your ballot is cast.</b> No one will ever see how you voted.' : 'Your ballot is secret: only the totals are ever announced. Once cast, it can\'t be changed.'} <b>${s.voted} of ${s.voters}</b> nations have voted.</span></div>
      <div class="sm-actions">${can ? `<button class="btn ghost" data-act="close-summit">Decide later</button><button class="btn gold" data-act="cast-ballot" ${all ? '' : 'disabled'}>${icon('lock')}${all ? 'Cast secret ballot' : `Vote on all ${s.motions.length} motions`}</button>` : '<button class="btn gold" data-act="close-summit">Back to the world</button>'}</div>
      <div class="sm-inforce"><h4>Rules already in force</h4>${lawList}</div>`;
  } else {
    if (!('nextSummit' in v)) h = `<div class="eyebrow">Global Summit</div><h1 class="sm-title">Server needs a restart</h1>
      <p class="sm-sub">This game server is running an older version without the Global Summit. Stop it and run <b>npm start</b> again; saved games carry on.</p>
      <div class="sm-actions"><button class="btn gold" data-act="close-summit">Back to the world</button></div>`;
    else h = `<div class="eyebrow">Global Summit</div><h1 class="sm-title">${v.nextSummit ? `Next summit in year ${v.nextSummit}` : 'No more summits'}</h1>
      <p class="sm-sub">Every 5 years the summit puts new rules on the table and the nations vote on them in secret. What passes applies to every nation for the rest of the game.</p>
      <div class="sm-inforce"><h4>Rules in force</h4>${lawList}</div>
      ${v.summits?.length ? `<div class="sm-inforce"><h4>Past summits</h4>${v.summits.map(su => `<div class="sm-past"><span class="yr">Year ${su.year}</span>${su.results.map(r => `<span class="fx ${r.passed ? '' : 'dim'}">${esc(MOTION[r.id].name)} · ${r.passed ? 'passed' : 'rejected'} ${r.yes}–${r.no}</span>`).join('')}</div>`).join('')}</div>` : ''}
      <div class="sm-actions"><button class="btn gold" data-act="close-summit">Back to the world</button></div>`;
  }
  const html = `<div class="sm-inner"><div class="sm-emblem">${icon('scales')}</div>${h}</div>`;
  if (html !== S.summitHtml) { S.summitHtml = html; el.innerHTML = html; }
  el.classList.remove('hidden');
}

function renderChat() {
  const v = S.view;
  const channels = ['public', ...v.allies.map(id => pairKey(v.myId, id))];
  if (!channels.includes(S.channel)) S.channel = 'public';
  const label = ch => ch === 'public' ? `${icon('globe')}Everyone` : `${icon('shield')}${esc(country(Number(ch.split('-').find(x => Number(x) !== v.myId)))?.name)}`;
  $('channels').innerHTML = channels.map(ch => {
    const unread = (v.chats[ch] || []).filter(x => x.id > (S.seenChat[ch] || 0) && x.from !== v.myId).length;
    return `<button class="chip ${ch === S.channel ? 'on' : ''}" data-act="channel" data-ch="${ch}">${label(ch)}${unread && ch !== S.channel ? `<i class="badge">${unread}</i>` : ''}</button>`;
  }).join('');
  const box = $('messages');
  const near = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  const msgs = v.chats[S.channel] || [];
  box.innerHTML = msgs.length ? msgs.map(x => `<div class="msg ${x.from === v.myId ? 'mine' : ''}"><div class="from">${esc(x.player)} · ${esc(x.name)}</div>${esc(x.text)}</div>`).join('')
    : `<p class="empty" style="margin:auto;text-align:center">${S.channel === 'public' ? 'Everyone can read this channel.' : 'Only the two of you can read this.'}</p>`;
  if (near || S._ch !== S.channel) box.scrollTop = box.scrollHeight;
  S._ch = S.channel;
  S.seenChat[S.channel] = Math.max(0, ...msgs.map(x => x.id));
  renderDock();
}

function renderChronicle() {
  const v = S.view;
  let html = '', yr = null;
  for (const n of [...v.news].reverse()) {
    if (n.year !== yr) { yr = n.year; html += `<div class="yr-head">Year ${yr}</div>`; }
    html += `<div class="ev ${n.kind}">${icon(NEWS_ICON[n.kind] || 'sun')}<span>${esc(n.text.replace(/^\p{Extended_Pictographic}️?\s*/u, ''))}${n.to !== null ? '<span class="me">only you</span>' : ''}</span></div>`;
  }
  $('newsList').innerHTML = html;
  S.seenNews = Math.max(S.seenNews, ...v.news.map(n => n.id));
  renderDock();
}

// ---- ending ----
function renderEnding() {
  const v = S.view, el = $('ending');
  if (!v.over || S.endClosed) { el.classList.add('hidden'); return; }
  const r = v.result, byId = Object.fromEntries(r.reckoning.map(x => [x.id, x]));
  const top = r.ranked.slice(0, 3).map(id => byId[id]);
  const order = [[top[1], 'p2', 'II'], [top[0], 'p1', 'I'], [top[2], 'p3', 'III']];
  el.classList.toggle('lost', !r.win);
  if (!S.endPlayed) { S.endPlayed = true; sound.play(r.win ? 'win' : 'lose'); sound.setMood({ health: r.win ? 1 : 0.1 }); }
  el.innerHTML = `<div class="end-inner">
    <div class="eyebrow">Year ${Math.min(v.year, v.years)} · the end</div>
    <h1 class="end-title">${r.win ? 'The World Endures' : 'The World Is Lost'}</h1>
    <p class="end-sub">${r.win ? 'Warming and climate were brought under control. Every nation still standing shares the victory.' : r.reckoning.every(x => !x.alive) ? 'Every nation collapsed before the planet could be saved.' : 'The crises were not tamed in time. Every nation falls with the planet.'} Final warming ${v.warming}, climate ${v.climate}.</p>
    <h4>Legacy</h4>
    ${top.length ? `<div class="podium">${order.map(([x, cls, rk]) => x ? `<div class="${cls}"><div class="rank">${rk}</div><div class="nm">${esc(x.name)}</div><div class="pts">${esc(x.playerName)} · ${x.legacy} pts</div></div>` : '').join('')}</div>` : '<p class="dim">No nation survived.</p>'}
    <h4>The Reckoning · who really helped</h4>
    <table class="reckon"><tr><th>Nation</th><th>Ruler</th><th class="num">Gave in secret</th><th class="num">Carbon fees</th><th class="num">Aid sent</th><th class="num">Living</th><th class="num">Legacy</th></tr>
      ${[...r.reckoning].sort((a, b) => b.contributed - a.contributed).map(x => `<tr class="${x.alive ? '' : 'dead'}"><td>${esc(x.name)}${x.alive ? '' : ' (fallen)'}</td><td>${esc(x.playerName)}</td><td class="num">${fmt(x.contributed)}</td><td class="num">${fmt(x.feesPaid)}</td><td class="num">${fmt(x.aidGiven)}</td><td class="num">${x.living}</td><td class="num"><b>${x.alive ? x.legacy : '–'}</b></td></tr>`).join('')}
    </table>
    <p class="fine" style="margin-bottom:22px">Legacy = living conditions + population growth + gifts to the crisis fund + gold.</p>
    <div class="actions" style="justify-content:center"><button class="btn" data-act="close-ending">View the world</button><button class="btn gold" data-act="leave-game">Back to start</button></div>
  </div>`;
  el.classList.remove('hidden');
}

// ---------- tutorial: a 25 second video ----------
function startTour() {
  if (!S.view || tour.active) return;
  closeCard(); if (S.drawer) closeDrawer(); if (S.island) closeIsland();
  $('menu').classList.add('hidden');
  tour.start(() => poke());
}
