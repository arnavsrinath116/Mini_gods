// Builds the single-player version of Mini Gods as a static website (for GitHub Pages).
// The game engine and the computer rulers run in the browser; there is no server.
//   npm run build:solo   → build/solo/   (open it through any static web server)
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'build', 'solo');
const from = (...p) => path.join(ROOT, ...p), to = (...p) => path.join(OUT, ...p);

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
for (const d of ['css', 'img', 'video', 'js']) fs.cpSync(from('public', d), to(d), { recursive: true });
fs.cpSync(from('shared'), to('shared'), { recursive: true });
fs.mkdirSync(to('engine')); fs.mkdirSync(to('hairline'));
for (const f of ['game.js', 'bots.js']) fs.copyFileSync(from('server', f), to('engine', f));
for (const f of ['kernel.js', 'isle.js']) fs.copyFileSync(from('hairline', f), to('hairline', f));
fs.copyFileSync(from('solo', 'local-server.js'), to('local-server.js'));
fs.writeFileSync(to('.nojekyll'), '');

// Every change from the normal client, made on the copy. Each must find its text, or the build stops.
function edit(file, pairs) {
  let s = fs.readFileSync(to(file), 'utf8');
  for (const [a, b] of pairs) {
    const n = typeof a === 'string' ? s.split(a).length - 1 : (s.match(a) || []).length;
    if (!n) throw new Error(`${file}: did not find ${a}`);
    s = typeof a === 'string' ? s.split(a).join(b) : s.replace(a, b);
  }
  fs.writeFileSync(to(file), s);
}
// the site lives in a folder (/Mini_gods/), so every path becomes relative
for (const f of fs.readdirSync(to('js'))) {
  let s = fs.readFileSync(to('js', f), 'utf8');
  s = s.replace(/from '(\/|\.\.\/\.\.\/)shared\//g, "from '../shared/").replace(/from '\/js\//g, "from './")
       .replace(/'\/img\//g, "'img/").replace(/`\/img\//g, '`img/').replace(/"\/video\//g, '"video/');
  fs.writeFileSync(to('js', f), s);
}
edit('js/app.js', [
  // the game is kept in this browser, so it survives closing the tab
  [/sessionStorage/g, 'localStorage'],
  ["loading.sub(`Returning to world <b>${esc(s.code)}</b>…`)", "loading.sub('Returning to your world…')"],
  ["if (e.key === 'Enter') $('createBtn').click();", "if (e.key === 'Enter') $('soloBtn').click();"],
  ["confirm('Leave this game? You can rejoin later with the same name and code.')", "confirm('Leave this game? It will be gone for good, and you can start a new one.')"],
  ["'Lost the connection to the server. Reconnecting… Your world is saved.'", "'Something stopped the game. Reload the page; your world is saved in this browser.'"],
]);
fs.copyFileSync(from('public', 'index.html'), to('index.html'));
edit('index.html', [
  [/(href|src)="\/(?!\/)/g, '$1="'],
  ['<script src="socket.io/socket.io.js"></script>\n', ''],
  ['<script type="module" src="js/app.js"></script>', '<script type="module" src="local-server.js"></script>\n  <script type="module" src="js/app.js"></script>'],
  ['<body class="idle">', '<body class="idle solo-build">'],
  ['<button id="soloBtn" class="btn lg wide">', '<button id="soloBtn" class="btn gold lg wide">'],
  ['</head>', `<style>
  /* single-player build: no hosting or joining, only a game against the computer rulers */
  .solo-build .join, .solo-build #createBtn, .solo-build #lobby { display: none !important; }
  .solo-build .solo-note { margin-top: 14px; font-size: 13px; opacity: .72; line-height: 1.45; }
</style>
</head>`],
  ['<p id="homeError" class="err" role="alert"></p>', '<p class="solo-note">Single-player edition: you and four computer rulers. Your game is saved in this browser.</p>\n      <p id="homeError" class="err" role="alert"></p>'],
]);

// nothing may still point at the server root
const left = [];
for (const f of ['index.html', ...fs.readdirSync(to('js')).map(f => 'js/' + f), 'local-server.js']) {
  const s = fs.readFileSync(to(f), 'utf8');
  for (const m of s.matchAll(/['"`(](\/|\.\.\/\.\.\/)(js|shared|img|css|video|hairline|socket\.io)\//g)) left.push(`${f}: ${m[0]}`);
}
if (left.length) throw new Error('Absolute paths left:\n' + left.join('\n'));
const size = d => fs.readdirSync(d, { withFileTypes: true }).reduce((s, e) => s + (e.isDirectory() ? size(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size), 0);
console.log(`Built the single-player site in build/solo (${(size(OUT) / 1e6).toFixed(1)} MB).`);
