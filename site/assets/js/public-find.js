// Suche über Häfen, Länder und Schiffe (Index steht in der Seite, nichts wird nachgeladen). Suchbegriff auch über ?q=…
(() => {
  const input = document.getElementById('find'), out = document.getElementById('find-results');
  const index = JSON.parse(document.getElementById('find-index')?.textContent || '[]');
  if (!input || !out) return;
  const intro = out.innerHTML;
  const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss');
  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const items = index.map((x) => ({ ...x, k: norm(`${x.n} ${x.s}`), nk: norm(x.n) }));
  const run = () => {
    const q = norm(input.value.trim());
    const u = new URL(location.href);
    if (q) u.searchParams.set('q', input.value.trim()); else u.searchParams.delete('q');
    history.replaceState(null, '', u);
    if (!q) { out.innerHTML = intro; return; }
    const words = q.split(/\s+/);
    // Treffer: alle Wörter enthalten; Namensanfang zuerst, dann Name enthält, dann Rest
    const hits = items.filter((x) => words.every((w) => x.k.includes(w)))
      .map((x) => ({ x, r: x.nk.startsWith(q) ? 0 : x.nk.includes(q) ? 1 : 2 }))
      .sort((a, b) => a.r - b.r || a.x.n.localeCompare(b.x.n, 'de')).slice(0, 60).map((h) => h.x);
    out.innerHTML = hits.length
      ? `<div class="find-list">${hits.map((x) => `<a class="near-item" href="${esc(x.u)}"><span class="pc-name">${esc(x.n)} <span class="badge">${esc(x.t)}</span></span><span class="pc-country">${esc(x.s)}</span></a>`).join('')}</div>`
      : '<p class="muted">Nichts gefunden – vielleicht anders geschrieben?</p>';
  };
  input.addEventListener('input', run);
  const q0 = new URLSearchParams(location.search).get('q');
  if (q0) { input.value = q0; run(); }
})();
