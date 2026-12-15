// Mini Gods: how to play. A 25 second video in a small player over the world.
export class Tour {
  constructor(root) {
    this.root = root; this.active = false;
    root.innerHTML = `<div class="tv" role="dialog" aria-modal="true" aria-label="How to play">
      <div class="tv-head"><span class="tv-tag">How to play</span><span class="tv-len">25 seconds</span><span class="sp"></span>
        <button class="btn ghost sm" data-t="skip">Skip</button></div>
      <div class="tv-frame">
        <video class="tv-video" src="/video/tutorial.mp4?v=2" poster="/video/tutorial.jpg?v=2" muted playsinline preload="metadata"></video>
        <button class="tv-play" data-t="play" aria-label="Play"><svg viewBox="0 0 24 24" width="30" height="30"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/></svg></button>
        <div class="tv-bar"><i></i></div>
      </div>
      <div class="tv-foot"><p>Each year: check your island, trade for what you lack, build or give to the Crisis Fund, then end the year.</p>
        <button class="btn gold sm" data-t="done">Start playing</button></div>
    </div>`;
    this.video = root.querySelector('video');
    this.bar = root.querySelector('.tv-bar i');
    const v = this.video;
    v.addEventListener('timeupdate', () => { this.bar.style.width = (v.currentTime / (v.duration || 25) * 100) + '%'; });
    v.addEventListener('play', () => root.classList.remove('paused', 'ended'));
    v.addEventListener('pause', () => root.classList.toggle('paused', !v.ended));
    v.addEventListener('ended', () => { root.classList.add('ended'); root.querySelector('[data-t=done]').focus({ preventScroll: true }); });
    root.addEventListener('click', e => {
      const t = e.target.closest('[data-t]')?.dataset.t;
      if (t === 'skip' || t === 'done') return this.end();
      if (t === 'play' || e.target === v) return this.toggle();
      if (e.target === root) this.end();
    });
    window.addEventListener('keydown', e => {
      if (!this.active) return;
      if (e.key === 'Escape') this.end();
      else if (e.key === ' ' && !e.target.closest?.('button')) { e.preventDefault(); this.toggle(); }
      else return;
      e.stopPropagation();
    }, true);
  }
  start(onEnd) {
    this.onEnd = onEnd; this.active = true;
    const v = this.video;
    v.currentTime = 0; this.bar.style.width = '0%';
    this.root.classList.remove('ended');
    this.root.classList.add('on');
    // people who ask for less motion press play themselves
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) this.root.classList.add('paused');
    else v.play().catch(() => this.root.classList.add('paused'));
    this.root.querySelector('[data-t=skip]').focus({ preventScroll: true });
  }
  toggle() {
    const v = this.video;
    if (v.ended) v.currentTime = 0;
    if (v.paused) v.play().catch(() => {}); else v.pause();
  }
  end() {
    if (!this.active) return;
    this.active = false;
    this.video.pause();
    this.root.classList.remove('on');
    this.onEnd?.();
  }
}
