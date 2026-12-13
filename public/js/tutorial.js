// Mini Gods: guided tour. A spotlight moves between parts of the screen with a short caption.
export class Tour {
  constructor(root) {
    this.root = root; this.steps = []; this.i = 0; this.active = false;
    root.innerHTML = `<div class="tour-spot"></div><div class="tour-card" role="dialog" aria-live="polite">
      <div class="tour-step"></div><h3 class="tour-title"></h3><p class="tour-body"></p>
      <div class="tour-actions"><button class="btn ghost sm" data-t="skip">Skip tour</button><span class="sp"></span>
      <button class="btn ghost sm" data-t="back">Back</button><button class="btn gold sm" data-t="next">Next</button></div></div>`;
    this.spot = root.querySelector('.tour-spot');
    this.card = root.querySelector('.tour-card');
    root.addEventListener('click', e => {
      const t = e.target.closest('[data-t]')?.dataset.t;
      if (t === 'next') this.go(1); else if (t === 'back') this.go(-1); else if (t === 'skip') this.end();
    });
    window.addEventListener('keydown', e => {
      if (!this.active) return;
      if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); this.go(1); }
      else if (e.key === 'ArrowLeft') this.go(-1);
      else if (e.key === 'Escape') this.end();
      else return;
      e.stopPropagation();
    }, true);
    window.addEventListener('resize', () => this.active && this.show());
  }
  start(steps, onEnd) {
    this.steps = steps; this.i = 0; this.onEnd = onEnd; this.active = true;
    this.root.classList.add('on');
    this.show();
  }
  go(d) {
    const n = this.i + d;
    if (n < 0) return;
    if (n >= this.steps.length) return this.end();
    this.i = n; this.show();
  }
  end() {
    if (!this.active) return;
    this.active = false; this.root.classList.remove('on');
    this.onEnd?.();
  }
  show() {
    const s = this.steps[this.i];
    s.before?.();
    // wait a frame so anything revealed by before() has a size
    requestAnimationFrame(() => {
      const r = s.rect ? s.rect() : s.el ? s.el()?.getBoundingClientRect() : null;
      const pad = s.pad ?? 10;
      const vw = innerWidth, vh = innerHeight;
      if (r) {
        Object.assign(this.spot.style, { left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px', borderRadius: (s.round ?? 16) + 'px', opacity: 1 });
      } else {
        Object.assign(this.spot.style, { left: vw / 2 + 'px', top: vh / 2 + 'px', width: '0px', height: '0px', opacity: 1 });
      }
      this.card.querySelector('.tour-step').textContent = `${this.i + 1} of ${this.steps.length}`;
      this.card.querySelector('.tour-title').textContent = s.title;
      this.card.querySelector('.tour-body').innerHTML = s.body;
      this.card.querySelector('[data-t=back]').style.display = this.i ? '' : 'none';
      this.card.querySelector('[data-t=next]').textContent = this.i === this.steps.length - 1 ? 'Begin' : 'Next';
      // place the caption beside the spotlight, inside the screen
      const cw = Math.min(360, vw - 32), ch = this.card.offsetHeight || 180;
      let x, y;
      if (!r) { x = (vw - cw) / 2; y = (vh - ch) / 2; }
      else {
        const below = r.bottom + pad + 16, above = r.top - pad - 16 - ch;
        if (s.side === 'left') { x = r.left - pad - 16 - cw; y = r.top + r.height / 2 - ch / 2; }
        else if (s.side === 'right') { x = r.right + pad + 16; y = r.top + r.height / 2 - ch / 2; }
        else if (below + ch < vh - 16) { x = r.left + r.width / 2 - cw / 2; y = below; }
        else { x = r.left + r.width / 2 - cw / 2; y = above; }
      }
      x = Math.max(16, Math.min(vw - cw - 16, x)); y = Math.max(16, Math.min(vh - ch - 16, y));
      Object.assign(this.card.style, { left: x + 'px', top: y + 'px', width: cw + 'px' });
      this.card.querySelector('[data-t=next]').focus({ preventScroll: true });
    });
  }
}
