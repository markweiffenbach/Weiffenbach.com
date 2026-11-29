// Englische Fassung der öffentlichen Seiten unter /en/ (Start, Häfen, Länder, Schiffe).
// Gleiche Daten wie die deutschen Seiten; Tipps und Fazit bleiben deutsch (gekennzeichnet).
// Wird aus buildPublic() aufgerufen und schreibt nur in die übergebene files-Map.

const CONT = { Europa: 'Europe', Asien: 'Asia', Nordamerika: 'North America', Südamerika: 'South America', Afrika: 'Africa', Ozeanien: 'Oceania', Antarktis: 'Antarctica', Sonstige: 'Other' };
const KIND = { Museum: 'Museum', Aussichtspunkt: 'Viewpoint', Aussichtsturm: 'Observation tower', Zoo: 'Zoo', Aquarium: 'Aquarium', Freizeitpark: 'Theme park', Strand: 'Beach',
  'Burg/Schloss': 'Castle', Festung: 'Fortress', Palast: 'Palace', 'Historische Stätte': 'Historic site', Ruine: 'Ruins', Denkmal: 'Monument', Stadttor: 'City gate',
  Gotteshaus: 'Place of worship', Kirche: 'Church', Kathedrale: 'Cathedral', Basilika: 'Basilica', Kloster: 'Monastery', Moschee: 'Mosque', Tempel: 'Temple', Synagoge: 'Synagogue',
  'Park/Garten': 'Park', Park: 'Park', 'Botanischer Garten': 'Botanical garden', Hochhaus: 'Skyscraper', Turm: 'Tower', Leuchtturm: 'Lighthouse', Platz: 'Square', Brücke: 'Bridge',
  Sportstätte: 'Stadium', Theater: 'Theatre', Oper: 'Opera house', Markt: 'Market', Welterbe: 'World Heritage site', Sehenswürdigkeit: 'Sight' };
// Deutsche Hafen- und Ortsnamen → englische Formen (Wortweise, auch in Klammerzusätzen wie „(Rom)“)
const PLACE = { Neapel: 'Naples', Venedig: 'Venice', 'Piräus': 'Piraeus', Athen: 'Athens', Singapur: 'Singapore', Kopenhagen: 'Copenhagen', Korfu: 'Corfu',
  Santorin: 'Santorini', Peking: 'Beijing', Tokio: 'Tokyo', Genua: 'Genoa', Hongkong: 'Hong Kong', Tanger: 'Tangier', Rom: 'Rome', Florenz: 'Florence', Kreta: 'Crete',
  Sizilien: 'Sicily', Sardinien: 'Sardinia', Korsika: 'Corsica', Teneriffa: 'Tenerife', Kairo: 'Cairo', 'Brügge': 'Bruges', Schottland: 'Scotland',
  Neufundland: 'Newfoundland', Azoren: 'Azores', Taipeh: 'Taipei', 'Ho-Chi-Minh-Stadt': 'Ho Chi Minh City', Kolumbien: 'Colombia', Spanien: 'Spain',
  'Kap Hoorn': 'Cape Horn', 'Magellanstraße': 'Strait of Magellan', Panamakanal: 'Panama Canal', Suezkanal: 'Suez Canal', 'Kanmon-Straße': 'Kanmon Strait',
  'Hubbard-Gletscher': 'Hubbard Glacier', 'Petropawlowsk-Kamtschatski': 'Petropavlovsk-Kamchatsky',
  Lissabon: 'Lisbon', Sevilla: 'Seville', Rhodos: 'Rhodes', Kapstadt: 'Cape Town', Mailand: 'Milan', Sankt: 'Saint', Moskau: 'Moscow', Antwerpen: 'Antwerp', Helsingør: 'Elsinore' };
const PLACE_RE = new RegExp(`(?<![\\p{L}-])(${Object.keys(PLACE).sort((a, b) => b.length - a.length).map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}-])`, 'gu');
export const enPlace = (name) => String(name).replace(PLACE_RE, (m) => PLACE[m]);

const RZ = { kalt: 'cold', kuehl: 'cool', gut: 'good', warm: 'warm', heiss: 'hot', nass: 'wet' };
const RZ_LONG = { kalt: 'below 12 °C', kuehl: '12–18 °C', gut: '18–29 °C', warm: '29–32 °C', heiss: 'above 32 °C', nass: '13+ rain days' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function buildEnglish(ctx) {
  const { files, page, esc, flag, SITE, portList, landList, shipList, countryInfo, rateMonth, goodMonths, avgClimate, climateYears, timeZoneText, positionLinks, ORDER } = ctx;
  const fmt = new Intl.NumberFormat('en-GB'), fmt1 = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 }), fmt1d = new Intl.NumberFormat('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const N = (p) => enPlace(p.name);
  const lands = new Map(landList.map((c) => [c.name, c]));
  const cName = (p) => lands.get(p.country)?.enName || p.country;
  const cont = (k) => CONT[k] || k;
  const plural = (n, one, many) => `${fmt.format(n)} ${n === 1 ? one : many}`;
  const json = (x) => JSON.stringify(x).replace(/</g, '\\u003c');
  const mapScripts = '<script src="/assets/vendor/leaflet/leaflet.js"></script><script src="/assets/vendor/topojson-client.min.js"></script><script src="/assets/js/public-map.js"></script>';
  const leafletCss = '<link rel="stylesheet" href="/assets/vendor/leaflet/leaflet.css">';
  const visited = `<script id="visited" type="application/json">${json([...new Set(landList.map((c) => c.n).filter(Boolean))])}</script>`;
  const mapAttrs = 'data-base="/en/port/" data-tip="tip" data-tips="tips"';
  const stars = (n) => (n ? `<span class="stars" aria-label="${n} of 5 stars">${'★'.repeat(n)}${'☆'.repeat(5 - n)}</span>` : '');
  const tzZone = (p) => timeZoneText(p.climate?.tz).split(' · ')[0] || '';

  const portCard = (p) => `<a class="card port-card" href="/en/port/${p.slug}/" data-good="${goodMonths(p.climate).join(' ')}">
      <span class="pc-name">${esc(N(p))}</span><span class="pc-country">${flag(p.a2)} ${esc(cName(p))}</span>
      ${p.tender ? '<span class="pc-meta"><span class="badge">Tender</span></span>' : ''}</a>`;
  const climateHtml = (c) => `<section class="card"><h2>Climate</h2>
      <div class="climate" role="table" aria-label="Climate by month">
        <div class="cl-row cl-head" role="row"><span role="rowheader"></span>${MONTHS.map((m) => `<span role="columnheader">${m}</span>`).join('')}</div>
        <div class="cl-row cl-rz" role="row"><span role="rowheader">When to go</span>${c.m.map((x, i) => { const r = rateMonth(x); return `<span role="cell" class="rz rz-${r}" title="${MONTHS_LONG[i]}: ${RZ[r]} (${RZ_LONG[r]})">${RZ[r]}</span>`; }).join('')}</div>
        <div class="cl-row" role="row"><span role="rowheader">Avg. high</span>${c.m.map(([hi]) => `<span role="cell" class="cl-hi">${fmt1.format(Math.round(hi) || 0)}°</span>`).join('')}</div>
        <div class="cl-row" role="row"><span role="rowheader">Avg. low</span>${c.m.map(([, lo]) => `<span role="cell">${fmt1.format(Math.round(lo) || 0)}°</span>`).join('')}</div>
        <div class="cl-row" role="row"><span role="rowheader">Rain days</span>${c.m.map(([, , r]) => `<span role="cell">${r}</span>`).join('')}</div>
      </div>
      <p class="rz-legend">${Object.keys(RZ).map((r) => `<span class="rz rz-${r}">${RZ[r]}</span> ${RZ_LONG[r]}`).join(' ')}</p>
      <p class="muted cl-note">${c.n > 1 ? `Average of ${c.n} ports; ` : ''}Monthly means ${climateYears}, rain days with at least 1 mm. Data: Open-Meteo (ERA5), CC BY 4.0.</p></section>`;
  const goodText = (clim) => {
    const good = clim ? goodMonths(clim).map((i) => MONTHS_LONG[i]) : [];
    return good.length && good.length < 12 ? ` · best time: ${good.length > 4 ? `${good[0]} to ${good.at(-1)}` : good.join(', ')}` : '';
  };
  const dist = (m) => (m < 1000 ? `${Math.round(m / 50) * 50} m` : `${fmt1d.format(m / 1000)} km`);
  const walk = (m) => { const min = Math.max(5, Math.round((m * 1.3) / 75 / 5) * 5); return min > 60 ? '' : ` · ≈ ${min} min walk`; };
  const km = (x) => (x < 10 ? '< 10 km' : `≈ ${fmt.format(Math.round(x / 10) * 10)} km`);
  const byCont = (list, key) => {
    const m = new Map();
    for (const x of list) { const k = key(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); }
    return [...m.entries()].sort((a, b) => ORDER.indexOf(a[0]) - ORDER.indexOf(b[0]));
  };
  const mapData = portList.map((p) => ({ n: N(p), s: p.slug, c: cName(p), la: p.lat, lo: p.lng, t: 0 }));
  const lines = new Set(shipList.map((s) => s.line));

  // Start
  files.set('en/index.html', page({ lang: 'en', alt: '/',
    title: 'Ports & Ships – cruise ports on your own', canonical: '/en/',
    desc: `${portList.length} cruise ports in ${landList.length} countries with climate, best time to visit, time zones and sights nearby – plus fact sheets on ${shipList.length} cruise ships.`,
    head: leafletCss,
    body: `<section class="hero"><p class="kicker">Shore days on your own</p><h1>Ports &amp; Ships</h1>
      <p class="lead">Information on ${fmt.format(portList.length)} cruise ports in ${fmt.format(landList.length)} countries – climate, best time to visit, time zones and sights within walking distance, plus fact sheets on ${fmt.format(shipList.length)} ships.</p></section>
    <div class="kpis">${[[portList.length, 'Ports', '/en/ports/'], [landList.length, 'Countries', '/en/countries/'], [new Set(portList.map((p) => p.k)).size, 'Continents'], [shipList.length, 'Ships', '/en/ships/'], [lines.size, 'Cruise lines', '/en/ships/']]
      .map(([n, l, u]) => `<${u ? `a href="${u}"` : 'div'} class="card kpi"><b>${fmt.format(n)}</b><span>${l}</span></${u ? 'a' : 'div'}>`).join('')}</div>
    <section class="card" style="margin-top:16px"><h2>World map</h2><div id="map" ${mapAttrs} role="region" aria-label="Map of the ports"></div></section>
    ${byCont(portList, (p) => p.k).map(([k, list]) => `<section class="continent"><h2>${esc(cont(k))} <small>${list.length}</small></h2><div class="port-grid">${list.map(portCard).join('')}</div></section>`).join('')}
    <script id="ports" type="application/json">${json(mapData)}</script>${visited}${mapScripts}`,
  }));

  // Ports overview
  files.set('en/ports/index.html', page({ lang: 'en', alt: '/haefen/',
    title: `${portList.length} cruise ports – shore days on your own | Ports & Ships`, canonical: '/en/ports/',
    desc: `${portList.length} cruise ports in ${landList.length} countries: country facts, climate, best time to visit, time zones and ports nearby.`,
    head: leafletCss,
    body: `<section class="hero"><p class="kicker">Shore days on your own</p><h1>${portList.length} ports in ${landList.length} countries</h1>
      <p class="lead">Cruise ports with country facts, climate, time zones and ports nearby.</p>
      <div class="filters"><input class="search" id="q" type="search" placeholder="Search port or country" aria-label="Search port or country">
      <select class="search" id="m" aria-label="Only ports with pleasant weather in month"><option value="">Any month</option>${MONTHS_LONG.map((m, i) => `<option value="${i}">Pleasant in ${m}</option>`).join('')}</select></div>
      <p class="muted" id="nohits" hidden>No port matches this selection.</p></section>
    <section class="card"><h2>World map</h2><div id="map" ${mapAttrs} role="region" aria-label="Map of the ports"></div></section>
    ${byCont(portList, (p) => p.k).map(([k, list]) => `<section class="continent"><h2>${esc(cont(k))} <small>${list.length}</small></h2><div class="port-grid">${list.map(portCard).join('')}</div></section>`).join('')}
    <script id="ports" type="application/json">${json(mapData)}</script>${visited}${mapScripts}<script src="/assets/js/public-search.js"></script>`,
  }));

  // Port pages
  for (const p of portList) {
    const info = countryInfo[p.a2] || {};
    const land = lands.get(p.country);
    const facts = [['Country', `<a href="/en/country/${land.enSlug}/">${flag(p.a2)} ${esc(land.enName)}</a>`], ['Continent', esc(cont(p.k))], ['Currency', esc(info.cur || '')],
      ['Plug type', info.plug ? `Type ${esc(info.plug)}` : ''], ['Time zone', esc(tzZone(p))], ['Tender', p.tender ? 'Yes, tender boats' : 'Pier, as far as known']].filter(([, v]) => v);
    const q = encodeURIComponent(N(p).replace(/\s*\(.*\)/, ''));
    const pts = [{ n: N(p), s: p.slug, c: land.enName, la: p.lat, lo: p.lng, t: 0, cur: 1 }, ...p.near.map(({ q: x }) => ({ n: N(x), s: x.slug, c: cName(x), la: x.lat, lo: x.lng, t: 0 }))];
    files.set(`en/port/${p.slug}/index.html`, page({ lang: 'en', alt: `/hafen/${p.slug}/`,
      title: `${N(p)} – cruise port guide | Ports & Ships`, canonical: `/en/port/${p.slug}/`,
      desc: `${N(p)} (${land.enName}) as a cruise port: sights within walking distance, climate and best time to visit, time zone, currency and plug type.`,
      image: p.photo ? `${SITE}/assets/img/haefen/${p.photo.file}` : '', head: leafletCss,
      ld: { '@context': 'https://schema.org', '@type': 'TouristDestination', name: N(p), url: `${SITE}/en/port/${p.slug}/`, geo: { '@type': 'GeoCoordinates', latitude: p.lat, longitude: p.lng }, containedInPlace: { '@type': 'Country', name: land.enName } },
      body: `<nav class="crumbs"><a href="/en/ports/">Ports</a> › ${esc(N(p))}</nav>
      <section class="hero"><p class="kicker"><a href="/en/country/${land.enSlug}/">${flag(p.a2)} ${esc(land.enName)}</a></p><h1>${esc(N(p))}</h1>
        <p class="lead">Shore day info: ${[p.sights?.length && 'sights', 'country facts', p.climate && 'climate', p.climate && 'time zone'].filter(Boolean).join(', ')} and ports nearby${goodText(p.climate)}.</p></section>
      ${p.photo ? `<figure class="ship-photo card port-photo"><img src="/assets/img/haefen/${p.photo.file}" alt="${esc(N(p))}" loading="lazy"><figcaption>Photo: private · all rights reserved</figcaption></figure>` : ''}
      <div class="grid-2">
        <section class="card"><h2>At a glance</h2><dl class="facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl></section>
        <section class="card"><h2>Look it up</h2><p class="links">
          <a href="https://en.wikivoyage.org/w/index.php?search=${q}&go=Go" rel="noopener" target="_blank">Wikivoyage ↗</a>
          <a href="https://en.wikipedia.org/w/index.php?search=${q}&go=Go" rel="noopener" target="_blank">Wikipedia ↗</a>
          <a href="https://www.openstreetmap.org/#map=13/${p.lat}/${p.lng}" rel="noopener" target="_blank">Map ↗</a></p>
          <p class="no-print" style="margin-top:14px"><button class="print-btn" type="button" onclick="print()">🖨️ Print shore-day cheat sheet / PDF</button></p></section>
      </div>
      ${p.entries.length ? `<section class="card"><h2>Tips <small class="muted">(in German)</small></h2><div class="entries" lang="de">${p.entries.map((e) => `<article class="entry">${e.title ? `<h3>${esc(e.title)}</h3>` : ''}${e.text ? `<p>${esc(e.text)}</p>` : ''}${e.tips ? `<p class="tip"><b>Tipp</b> ${esc(e.tips)}</p>` : ''}</article>`).join('')}</div></section>` : ''}
      ${p.sights?.length ? `<section class="card"><h2>Sights nearby</h2><div class="sights">${p.sights.map((x) => `<a class="sight" href="${esc(x.w || x.o)}" rel="noopener" target="_blank">
          <span class="pc-name">${esc(x.n)} ↗</span><span class="pc-country">${esc(KIND[x.k] || x.k)} · ${dist(x.m)}${walk(x.m)}</span></a>`).join('')}</div>
        <p class="muted cl-note">The best-known places within 3 km as the crow flies from the port location; walking times are rough estimates, the pier may be further out. Data: Wikidata (CC0).</p></section>` : ''}
      ${p.climate ? climateHtml(p.climate) : ''}
      <div class="grid-2">
        <section class="card"><h2>Location</h2><div id="map" class="map-small" data-max-zoom="7" ${mapAttrs} role="region" aria-label="Map: ${esc(N(p))} and ports nearby"></div></section>
        <section class="card"><h2>Ports nearby</h2>${p.near.length ? `<div class="near">${p.near.map(({ q: x, km: d }) => `<a class="near-item" href="/en/port/${x.slug}/">
          <span class="pc-name">${esc(N(x))}</span><span class="pc-country">${flag(x.a2)} ${esc(cName(x))} · ${km(d)}</span></a>`).join('')}</div>
          <p class="muted">As the crow flies, only ports on this website.</p>` : '<p class="muted">No other ports of this website within 600 km.</p>'}</section>
      </div>
      <script id="ports" type="application/json">${json(pts)}</script>${mapScripts}`,
    }));
  }

  // Countries
  for (const c of landList) {
    const info = countryInfo[c.a2] || {};
    const zones = [...new Set(c.ports.map(tzZone).filter(Boolean))];
    const facts = [['Continent', esc(cont(c.k))], ['Currency', esc(info.cur || '')], ['Plug type', info.plug ? `Type ${esc(info.plug)}` : ''], ['Time zone', esc(zones.join(' · '))]].filter(([, v]) => v);
    const clim = avgClimate(c.ports);
    const pts = c.ports.map((p) => ({ n: N(p), s: p.slug, c: c.enName, la: p.lat, lo: p.lng, t: 0 }));
    files.set(`en/country/${c.enSlug}/index.html`, page({ lang: 'en', alt: `/land/${c.slug}/`,
      title: `${c.enName} – ${plural(c.ports.length, 'cruise port', 'cruise ports')} | Ports & Ships`, canonical: `/en/country/${c.enSlug}/`,
      desc: `${c.enName} by cruise ship: ${c.ports.slice(0, 4).map((p) => N(p)).join(', ')}${c.ports.length > 4 ? ' and more' : ''} – currency, plug type, time zone and best time to visit.`,
      head: leafletCss, ld: { '@context': 'https://schema.org', '@type': 'Country', name: c.enName, url: `${SITE}/en/country/${c.enSlug}/` },
      body: `<nav class="crumbs"><a href="/en/countries/">Countries</a> › ${esc(c.enName)}</nav>
      <section class="hero"><p class="kicker">${esc(cont(c.k))}</p><h1>${flag(c.a2)} ${esc(c.enName)}</h1><p class="lead">${plural(c.ports.length, 'cruise port', 'cruise ports')}${goodText(clim)}</p></section>
      <div class="grid-2">
        <section class="card"><h2>At a glance</h2><dl class="facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl></section>
        <section class="card"><h2>Location</h2><div id="map" class="map-small" data-max-zoom="6" ${mapAttrs} role="region" aria-label="Map of the ports in ${esc(c.enName)}"></div></section>
      </div>
      <section class="continent"><h2>Ports <small>${c.ports.length}</small></h2><div class="port-grid">${c.ports.map(portCard).join('')}</div></section>
      ${clim ? climateHtml(clim) : ''}
      <script id="ports" type="application/json">${json(pts)}</script>${mapScripts}`,
    }));
  }
  files.set('en/countries/index.html', page({ lang: 'en', alt: '/laender/',
    title: `${landList.length} countries with cruise ports | Ports & Ships`, canonical: '/en/countries/',
    desc: `${landList.length} countries with cruise ports: currency, plug type, time zone and best time to visit per country.`, head: leafletCss,
    body: `<section class="hero"><p class="kicker">Countries</p><h1>${landList.length} countries</h1><p class="lead">Cruise ports by country – with currency, plug type, time zone and best time to visit.</p></section>
    <section class="card"><h2>World map</h2><div id="map" ${mapAttrs} role="region" aria-label="Map of countries and ports"></div></section>
    ${byCont([...landList].sort((a, b) => a.enName.localeCompare(b.enName, 'en')), (c) => c.k).map(([k, list]) => `<section class="continent"><h2>${esc(cont(k))} <small>${list.length}</small></h2>
      <div class="port-grid">${list.map((c) => `<a class="card port-card" href="/en/country/${c.enSlug}/"><span class="pc-name">${flag(c.a2)} ${esc(c.enName)}</span><span class="pc-country">${plural(c.ports.length, 'port', 'ports')}</span></a>`).join('')}</div></section>`).join('')}
    <script id="ports" type="application/json">${json(mapData)}</script>${visited}${mapScripts}`,
  }));

  // Ships
  const byLine = new Map();
  for (const s of shipList) { if (!byLine.has(s.line)) byLine.set(s.line, []); byLine.get(s.line).push(s); }
  files.set('en/ships/index.html', page({ lang: 'en', alt: '/schiffe/',
    title: 'Cruise ships – fact sheets | Ports & Ships', canonical: '/en/ships/',
    desc: `${shipList.length} cruise ships from ${byLine.size} cruise lines: year, size, passengers and shipyard.`,
    body: `<section class="hero"><p class="kicker">Ships</p><h1>${shipList.length} ships, ${byLine.size} cruise lines</h1><p class="lead">Fact sheets with year, size, passenger capacity and shipyard.</p></section>
    ${[...byLine.entries()].sort((a, b) => a[0].localeCompare(b[0], 'en')).map(([line, list]) => `<section class="continent"><h2>${esc(line)} <small>${list.length}</small></h2>
      <div class="ship-grid">${list.map((s) => `<a class="card ship-card" href="/en/ship/${s.slug}/">
        ${s.photo ? `<img src="/assets/img/schiffe/${s.photo.file}" alt="" loading="lazy">` : '<span class="ship-ph" aria-hidden="true">🚢</span>'}
        <span class="sc-body"><span class="sc-name">${esc(s.name)}</span>${stars(s.rating)}</span></a>`).join('')}</div></section>`).join('')}`,
  }));
  for (const s of shipList) {
    const facts = [['Cruise line', s.line], ['In service since', s.built], ['Gross tonnage', s.gt && `${fmt.format(s.gt)} GT`], ['Length', s.length && `${fmt.format(s.length)} m`],
      ['Passengers', s.pax && fmt.format(s.pax)], ['Class', s.cls], ['Shipyard', s.yard], ['IMO number', s.imo]].filter(([, v]) => v);
    const pos = positionLinks(s.imo);
    files.set(`en/ship/${s.slug}/index.html`, page({ lang: 'en', alt: `/schiff/${s.slug}/`,
      title: `${s.name} – ship fact sheet | Ports & Ships`, canonical: `/en/ship/${s.slug}/`,
      desc: `${s.name}${s.line ? ` (${s.line})` : ''}: year, size, passengers and shipyard.`,
      image: s.photo ? `${SITE}/assets/img/schiffe/${s.photo.file}` : '',
      body: `<nav class="crumbs"><a href="/en/ships/">Ships</a> › ${esc(s.name)}</nav>
      <section class="hero"><p class="kicker">${esc(s.line)}</p><h1>${esc(s.name)}</h1></section>
      ${s.photo ? `<figure class="ship-photo card"><img src="/assets/img/schiffe/${s.photo.file}" alt="${esc(s.name)}" loading="lazy">
        <figcaption>${s.photo.own ? 'Photo: private · all rights reserved' : `Public-domain photo (${esc(s.photo.license)}) · <a href="${esc(s.photo.page)}" rel="noopener" target="_blank">${esc(s.photo.source || 'Wikimedia Commons')} ↗</a>`}</figcaption></figure>` : ''}
      <div class="${s.rating || s.verdict ? 'grid-2' : ''}">
        ${s.rating || s.verdict ? `<section class="card"><h2>Our verdict</h2><p class="verdict">${stars(s.rating)}</p>${s.verdict ? `<p lang="de">${esc(s.verdict)} <small class="muted">(in German)</small></p>` : ''}</section>` : ''}
        <section class="card"><h2>Fact sheet</h2><dl class="facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
          ${s.sisters && s.sisters !== '–' ? `<p class="muted">Sister ships: ${esc(s.sisters)}</p>` : ''}
          ${pos.length ? `<h2 class="sub">Where is the ship now?</h2><p class="links">${pos.map(([l, u]) => `<a href="${u.replace('/de/', '/en/')}" rel="noopener nofollow" target="_blank">${l} ↗</a>`).join('')}</p>
          <p class="muted cl-note">Current position from AIS data at external providers; their privacy policies apply.</p>` : ''}</section>
      </div>`,
    }));
  }
}
