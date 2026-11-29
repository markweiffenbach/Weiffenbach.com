// Weltkarte der Häfen auf der Startseite (Ländergrenzen von Natural Earth, keine Kartenkacheln von Dritten)
(() => {
  const el = document.getElementById('pub-map') || (document.getElementById('ports') && document.getElementById('map'));
  const data = JSON.parse(document.getElementById('ports')?.textContent || '[]');
  if (!el || !window.L) return;
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  // Ringe, die über die Datumsgrenze springen (Russland, Fidschi …), stetig machen – sonst zieht sich eine Fläche quer über die Karte
  const polys = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []);
  const rebuild = (g, fixed) => (g.type === 'Polygon' ? { ...g, coordinates: fixed[0] } : { ...g, coordinates: fixed });
  const unwrap = (g) => rebuild(g, polys(g).map((p) => p.map((r) => {
    const out = [r[0].slice()];
    for (let i = 1; i < r.length; i++) {
      let x = r[i][0];
      const prev = out[i - 1][0];
      while (x - prev > 180) x -= 360;
      while (x - prev < -180) x += 360;
      out.push([x, r[i][1]]);
    }
    return out;
  })));
  const allX = (g) => polys(g).flat(2).map((pt) => pt[0]);
  const shift = (g, dx) => rebuild(g, polys(g).map((p) => p.map((r) => r.map(([x, y]) => [x + dx, y]))));
  const map = L.map(el, { zoomSnap: 0.25, minZoom: 1.25, maxZoom: 9, worldCopyJump: true, attributionControl: true });
  map.attributionControl.setPrefix(false).addAttribution('Natural Earth');
  map.setView([25, 15], 2);
  fetch('/assets/geo/countries-50m.json').then((r) => r.json()).then((topo) => {
    const fc = topojson.feature(topo, topo.objects.countries);
    fc.features = fc.features.filter((f) => f.id !== '010').map((f) => ({ ...f, geometry: unwrap(f.geometry) }));
    // Länder, die über die Datumsgrenze reichen, zusätzlich um ±360° versetzt zeichnen (sonst fehlt ein Stück)
    const extra = [];
    for (const f of fc.features) {
      const xs = allX(f.geometry);
      if (Math.max(...xs) > 180) extra.push({ ...f, geometry: shift(f.geometry, -360) });
      if (Math.min(...xs) < -180) extra.push({ ...f, geometry: shift(f.geometry, 360) });
    }
    fc.features.push(...extra);
    // Länder mit besuchten Häfen leicht in der Akzentfarbe einfärben (Mischung aus Land- und Akzentfarbe)
    const visited = new Set(JSON.parse(document.getElementById('visited')?.textContent || '[]'));
    const rgb = (c) => { const m = /^#?([0-9a-f]{6})$/i.exec(c.trim()); return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : null; };
    const mix = (a, b, k) => { const x = rgb(a), y = rgb(b); return x && y ? `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * k)).join(',')})` : b; };
    const landStyle = (f) => {
      const hit = visited.has(f?.id);
      return { color: hit ? mix(css('--land-line'), css('--accent'), 0.45) : css('--land-line'), weight: hit ? 0.8 : 0.6,
        fillColor: hit ? mix(css('--land'), css('--accent'), 0.32) : css('--land'), fillOpacity: 1 };
    };
    const land = L.geoJSON(fc, { interactive: false, style: landStyle }).addTo(map).bringToBack();
    // Helles/dunkles Design kann nach dem Laden umschalten: Länder dann neu einfärben
    new MutationObserver(() => land.setStyle(landStyle)).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  });
  const pts = [];
  // Startseite: Häfen tauchen nacheinander von West nach Ost auf, sobald die Karte sichtbar ist
  const stagger = el.id === 'pub-map' && !matchMedia('(prefers-reduced-motion: reduce)').matches && 'IntersectionObserver' in window;
  const order = new Map([...data].sort((a, b) => a.lo - b.lo).map((p, i) => [p, i]));
  const popEls = [];
  for (const p of data) {
    const m = L.circleMarker([p.la, p.lo], p.cur
      ? { radius: 9, weight: 3, color: css('--ink'), fillColor: css('--accent'), fillOpacity: 1 }
      : { radius: p.t ? 6 : 4, weight: 1.5, color: css('--surface-solid') || css('--surface'), fillColor: css('--accent'), fillOpacity: p.t ? 1 : 0.7 }).addTo(map);
    if (p.cur) m.bindTooltip(p.n, { permanent: true, direction: 'top', offset: [0, -8] });
    const a = document.createElement('a');
    a.href = `${el.dataset.base || '/hafen/'}${p.s}/`; a.textContent = p.n;
    const box = document.createElement('div');
    box.append(a, document.createElement('br'), Object.assign(document.createElement('small'), { textContent: p.c + (p.t ? ` · ${p.t} ${p.t === 1 ? (el.dataset.tip || 'Tipp') : (el.dataset.tips || 'Tipps')}` : '') }));
    m.bindPopup(box);
    pts.push([p.la, p.lo]);
    const path = stagger && m.getElement();
    if (path) { path.classList.add('pm-wait'); path.style.animationDelay = `${(order.get(p) / Math.max(1, data.length)) * 1.8 + 0.2}s`; popEls.push(path); }
  }
  if (popEls.length) {
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      for (const path of popEls) { path.classList.remove('pm-wait'); path.classList.add('pm-pop'); }
    }, { threshold: 0.25 });
    io.observe(el);
  }
  const maxZoom = +el.dataset.maxZoom || 4;
  if (pts.length === 1) map.setView(pts[0], Math.min(maxZoom, 6));
  else if (pts.length) map.fitBounds(pts, { padding: [24, 24], maxZoom });
})();
