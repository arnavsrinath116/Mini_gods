/*
 * The loading screen. It hosts the Hairline island figure (hairline/isle.js) the
 * way the Hairline bench does: makes the stage and the svg, hands them to the
 * figure, and lets an unseen pointer walk the figure's tour, so the land rises
 * on its own while you wait. Move the mouse over it and it answers you instead.
 *
 *   MGLoader.show(title, sub, { min, now })  min: keep it up at least this long (ms); now: no fade-in delay
 *   MGLoader.hide()                          hides it (once `min` has passed)
 *   MGLoader.hidden()                        a promise for when it is gone
 *   MGLoader.sub(text)                       changes the line under the title
 */
(() => {
  const $ = id => document.getElementById(id);
  let figure = null, live = null, minUntil = 0, timer = null, shown = true, waiters = [];

  // the figure file calls hairline({...}) when it loads
  window.hairline = f => { figure = f; if (shown) mount(); };

  function mount() {
    if (live || !figure || !window.HL) return;
    const stage = $('loaderFig');
    HL.inject(document);
    stage.setAttribute('data-hairline', figure.name);
    stage.setAttribute('role', 'img');
    stage.setAttribute('aria-label', figure.means);
    const svg = HL.mk('svg', { viewBox: '0 0 400 320', 'aria-hidden': 'true' }, stage);
    let text = '';
    const read = {
      get textContent() { return text; },
      set textContent(v) { text = v == null ? '' : String(v); $('loaderRead').textContent = text === 'rest' ? '' : text; },
    };
    const handle = figure.mount({ stage, svg, read }, figure.range[1]);
    const lap = HL.tour(stage, figure.tour || HL.LAP);
    live = () => { lap.stop(); handle.destroy(); stage.replaceChildren(); $('loaderRead').textContent = ''; };
  }
  function unmount() { if (live) { live(); live = null; } }

  function show(title, sub = '', { min = 0, now = false } = {}) {
    clearTimeout(timer);
    const el = $('loader');
    $('loaderTitle').textContent = title;
    $('loaderSub').innerHTML = sub;
    el.classList.toggle('now', now);
    el.classList.add('show');
    shown = true;
    minUntil = Math.max(minUntil, Date.now() + min);
    mount();
  }
  function hide() {
    if (!shown) return;
    clearTimeout(timer);
    const wait = minUntil - Date.now();
    if (wait > 0) { timer = setTimeout(hide, wait); return; }
    shown = false; minUntil = 0;
    $('loader').classList.remove('show');
    timer = setTimeout(() => { unmount(); const w = waiters; waiters = []; w.forEach(f => f()); }, 520);
  }
  const hidden = () => new Promise(res => { if (!shown && !live) res(); else waiters.push(res); });
  const sub = html => { $('loaderSub').innerHTML = html; };

  window.MGLoader = { show, hide, hidden, sub, get shown() { return shown; } };
})();
