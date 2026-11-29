// Dezente Bewegung auf der öffentlichen Startseite: Kennzahlen zählen hoch, Karten gleiten beim Scrollen herein.
// Ohne Skript oder mit „Bewegung reduzieren“ bleibt alles sofort sichtbar und unverändert.
(() => {
  const root = document.getElementById('gate');
  if (!root || matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) return;
  const fmt = new Intl.NumberFormat('de-DE');

  // Kennzahlen: von 0 auf den Endwert (Ease-out), sobald sie sichtbar sind
  const countUp = (b) => {
    const end = parseInt(b.textContent.replace(/\D/g, ''), 10);
    if (!Number.isFinite(end) || end <= 0) return;
    const dur = 1100 + Math.min(700, end * 2), t0 = performance.now();
    b.style.fontVariantNumeric = 'tabular-nums';
    const step = (t) => {
      const k = Math.min(1, (t - t0) / dur);
      b.textContent = fmt.format(Math.round(end * (1 - (1 - k) ** 3)));
      if (k < 1) requestAnimationFrame(step);
    };
    b.textContent = '0';
    requestAnimationFrame(step);
  };

  // Karten und Kennzahlen gleiten nacheinander herein
  const items = [...root.querySelectorAll('.pub-kpi, .pub-card')];
  if (!items.length) return;
  root.classList.add('pub-anim');
  items.forEach((el) => el.classList.add('reveal'));
  const io = new IntersectionObserver((entries) => {
    let i = 0;
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const el = e.target;
      io.unobserve(el);
      el.style.transitionDelay = `${Math.min(i++, 6) * 70}ms`;
      el.classList.add('in');
      el.addEventListener('transitionend', () => { el.style.transitionDelay = ''; }, { once: true });
      if (el.classList.contains('pub-kpi')) { const b = el.querySelector('b'); if (b) countUp(b); }
    }
  }, { threshold: 0.12, rootMargin: '0px 0px -5% 0px' });
  items.forEach((el) => io.observe(el));
})();
