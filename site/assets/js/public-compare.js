// Schiffsvergleich: zwei Schiffe aus den öffentlichen Steckbriefen nebeneinander (Auswahl steht in der Adresse: ?a=…&b=…)
(() => {
  const ships = JSON.parse(document.getElementById('ships')?.textContent || '[]');
  const selA = document.getElementById('cmp-a'), selB = document.getElementById('cmp-b'), out = document.getElementById('cmp');
  if (!ships.length || !selA || !selB || !out) return;
  const fmt = new Intl.NumberFormat('de-DE');
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const bySlug = new Map(ships.map((s) => [s.s, s]));
  const opts = ships.map((s) => `<option value="${esc(s.s)}">${esc(s.n)}</option>`).join('');
  selA.innerHTML = opts; selB.innerHTML = opts;

  // Vorauswahl: aus der Adresse, sonst ein Schwesterschiff bzw. das nächste Schiff der Liste
  const params = new URLSearchParams(location.search);
  const a = bySlug.get(params.get('a')) || ships[0];
  const sister = a.sis && ships.find((s) => s !== a && a.sis.toLowerCase().includes(s.n.toLowerCase()));
  const b = bySlug.get(params.get('b')) || sister || ships[(ships.indexOf(a) + 1) % ships.length];
  selA.value = a.s; selB.value = b.s;

  const stars = (n) => (n ? `<span class="stars" aria-label="${n} von 5 Sternen">${'★'.repeat(n)}${'☆'.repeat(5 - n)}</span>` : '–');
  const num = (v, unit = '') => (v ? `${fmt.format(v)}${unit}` : '–');
  // Größerer Wert fett (nur bei Zahlen)
  const row = (label, x, y, f, cmpNum) => {
    const better = cmpNum && x != null && y != null && x !== y ? (x > y ? 0 : 1) : -1;
    return `<tr><th scope="row">${label}</th><td${better === 0 ? ' class="win"' : ''}>${f(x)}</td><td${better === 1 ? ' class="win"' : ''}>${f(y)}</td></tr>`;
  };
  const render = () => {
    const x = bySlug.get(selA.value), y = bySlug.get(selB.value);
    const img = (s) => (s.f ? `<img src="/assets/img/schiffe/${esc(s.f)}" alt="${esc(s.n)}" loading="lazy">` : '<span class="ship-ph" aria-hidden="true">🚢</span>');
    out.innerHTML = `<table class="cmp">
      <thead><tr><th></th><th scope="col"><a href="/schiff/${esc(x.s)}/">${img(x)}<b>${esc(x.n)}</b></a></th><th scope="col"><a href="/schiff/${esc(y.s)}/">${img(y)}<b>${esc(y.n)}</b></a></th></tr></thead>
      <tbody>
        ${row('Reederei', x.l, y.l, esc)}
        ${row('Klasse', x.c, y.c, (v) => esc(v || '–'))}
        ${row('In Dienst seit', x.b, y.b, (v) => (v ? String(v) : '–'))}
        ${row('Vermessung', x.gt, y.gt, (v) => num(v, ' BRZ'), true)}
        ${row('Länge', x.len, y.len, (v) => num(v, ' m'), true)}
        ${row('Passagiere', x.pax, y.pax, (v) => num(v), true)}
        ${row('Raum je Gast', x.gt && x.pax ? Math.round(x.gt / x.pax) : null, y.gt && y.pax ? Math.round(y.gt / y.pax) : null, (v) => (v ? `${fmt.format(v)} BRZ` : '–'), true)}
        ${row('Werft', x.y, y.y, (v) => esc(v || '–'))}
        ${x.r || y.r ? row('Unser Fazit', x.r, y.r, stars, true) : ''}
      </tbody></table>
      <p class="muted cl-note">Fett: der jeweils größere Wert. „Raum je Gast“ = Vermessung geteilt durch Passagiere – ein grobes Maß dafür, wie viel Platz an Bord ist.</p>`;
    const u = new URL(location.href); u.searchParams.set('a', x.s); u.searchParams.set('b', y.s); history.replaceState(null, '', u);
  };
  selA.addEventListener('change', render); selB.addEventListener('change', render);
  render();
})();
