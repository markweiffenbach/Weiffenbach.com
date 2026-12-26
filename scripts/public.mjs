// Öffentlicher Teil von weiffenbach.com: Hafen- und Schiffsführer ohne Anmeldung.
//
// Bewusst streng – keine Rückschlüsse auf uns:
//   • nur Häfen und Schiffe vergangener Reisen, ohne Jahre, Anzahl Besuche oder Reisen, ohne Namen
//   • Tagebuch nur mit „ja“ in der Spalte „Öffentlich“ und nur aus der Vergangenheit (Titel, Text, Tipps, Links, Art)
//   • Bilder nur eigene Schiffsfotos (ohne Metadaten) oder gemeinfrei (Public Domain / CC0) – nichts mit fremdem Urheberrecht oder Personenbezug
import { readFile, writeFile, mkdir, access, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { addClimate, timeZoneText, distanceKm } from './climate.mjs';
import { addSights, positionLinks } from './opendata.mjs';
import { buildEnglish } from './public-en.mjs';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SITE = 'https://www.weiffenbach.com';
// Nur eigene Dateien, keine Inline-Skripte; muss mit site/index.html übereinstimmen (tests/homepage.test.mjs prüft das)
export const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; font-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'self'; form-action 'self'";

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const slug = (s) => s.toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const flag = (a2) => (/^[A-Z]{2}$/.test(a2 || '') ? String.fromCodePoint(...[...a2].map((c) => 0x1f1a5 + c.charCodeAt(0))) : '');
const fmt = new Intl.NumberFormat('de-DE');
const fmt1 = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });
const fmt1d = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const ORDER = ['Europa', 'Asien', 'Nordamerika', 'Südamerika', 'Afrika', 'Ozeanien', 'Antarktis', 'Sonstige'];

// ---------- Schiffsfotos aus Wikimedia Commons ----------
const UA = { 'User-Agent': 'weiffenbach.com-build/1.0 (cruise port guide)' };
// Mit kurzer Pause und Wiederholung, sonst drosselt Wikipedia bei vielen Abfragen (HTTP 429)
async function getJSON(u) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await new Promise((r) => setTimeout(r, 250 + attempt * 1500));
      const res = await fetch(u, { headers: UA, signal: AbortSignal.timeout(15000) });
      if (res.status === 429 || res.status >= 500) continue;
      return res.ok ? await res.json() : null;
    } catch { /* erneut versuchen */ }
  }
  return null;
}
const SHIPLIKE = /ship|schiff|cruise|kreuzfahrt|vessel|liner/i;
async function articleImage(lang, title) {
  const j = await getJSON(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`);
  if (!j || j.type === 'disambiguation' || !SHIPLIKE.test(`${j.description || ''} ${j.extract || ''}`)) return null;
  const q = await getJSON(`https://${lang}.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=pageimages&piprop=name&titles=${encodeURIComponent(j.title)}`);
  return Object.values(q?.query?.pages || {})[0]?.pageimage || null;
}
async function commonsFileName(name, src) {
  const file = src.match(/^(?:commons:)?(?:File|Datei):(.+)$/i);
  if (file) return file[1].trim();
  const art = src.match(/^(de|en):(.+)$/);
  const tries = art ? [[art[1], art[2]]] : [];
  tries.push(['en', name], ['de', name], ['en', `${name} (ship)`], ['de', `${name} (Schiff)`]);
  for (const [lang, t] of tries) { const f = await articleImage(lang, t); if (f) return f; }
  return null;
}
const PUBLIC_DOMAIN = /(^|[^a-z])(pd|cc0)([^a-z]|$)|public domain|gemeinfrei/i;
const strip = (html) => String(html || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const isPD = (info) => { const m = info?.extmetadata || {}; return PUBLIC_DOMAIN.test(`${m.License?.value || ''} ${m.LicenseShortName?.value || ''}`); };
const squash = (t) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
const IMG = 'prop=imageinfo&iiprop=url|extmetadata|size|mime&iiurlwidth=1280';
// Eine bestimmte Commons-Datei samt Lizenz
async function fileInfo(name) {
  const q = await getJSON(`https://commons.wikimedia.org/w/api.php?action=query&format=json&${IMG}&titles=${encodeURIComponent('File:' + name)}`);
  return Object.values(q?.query?.pages || {})[0]?.imageinfo?.[0] || null;
}
// Alle Commons-Dateien zum Schiff durchsuchen: gemeinfrei, Foto im Querformat, Schiffsname im Dateinamen
async function searchPD(shipName) {
  const want = squash(shipName);
  const q = await getJSON(`https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit=50&gsrsearch=${encodeURIComponent(`"${shipName}" filetype:bitmap`)}&${IMG}`);
  const hits = Object.values(q?.query?.pages || {}).sort((x, y) => (x.index ?? 0) - (y.index ?? 0));
  for (const p of hits) {
    const info = p.imageinfo?.[0];
    if (!info || !isPD(info) || !/jpe?g|png/.test(info.mime || '')) continue;
    if (!squash(p.title).includes(want)) continue;
    if (!(info.width >= 800 && info.width > info.height * 1.2)) continue;
    return info;
  }
  return null;
}
// Openverse (Bildersuche über Flickr, Commons, Museen, Behörden): nur CC0 und Public Domain Mark
async function openversePD(shipName) {
  const want = squash(shipName);
  const q = await getJSON(`https://api.openverse.org/v1/images/?q=${encodeURIComponent(`"${shipName}"`)}&license=cc0,pdm&page_size=40`);
  for (const r of q?.results || []) {
    if (!['cc0', 'pdm'].includes(String(r.license).toLowerCase()) || !r.url) continue;
    // Name im Titel oder in den Schlagwörtern (auf Flickr steht er oft nur dort)
    if (!squash(`${r.title || ''} ${(r.tags || []).map((t) => t.name).join(' ')}`).includes(want)) continue;
    if (r.width && r.height && !(r.width >= 800 && r.width > r.height * 1.2)) continue;
    return { url: r.url, page: r.foreign_landing_url || r.url, license: r.license === 'cc0' ? 'CC0' : 'Public Domain', source: r.source || 'Openverse' };
  }
  return null;
}
async function download(url, file) {
  let res = null;
  for (let attempt = 0; attempt < 3 && !res?.ok; attempt++) {
    await new Promise((r) => setTimeout(r, 250 + attempt * 1500));
    res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(30000) }).catch(() => null);
  }
  if (!res?.ok || !/^image\//.test(res.headers.get('content-type') || '')) return false;
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, Buffer.from(await res.arrayBuffer()));
  return true;
}
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return 'Quelle'; } };

// Eigenes Foto aus Drive „Schiffsbilder öffentlich“: Dateiname = Schiffsname (Leer-/Sonderzeichen egal, Ziffern am Ende erlaubt)
export function ownPhotoFor(item, own) {
  // Name mit und ohne Klammerzusatz, z. B. „Benoa (Bali)“ passt auf Benoa_Bali.jpg und Benoa.jpg
  const wants = [...new Set([squash(item.name), squash(item.name.replace(/\s*\(.*?\)/g, ''))])].filter(Boolean);
  return own.find((o) => {
    const base = squash(o.name.replace(/\.[^.]+$/, ''));
    return wants.some((want) => base === want || (base.startsWith(want) && /^\d+$/.test(base.slice(want.length))));
  }) || null;
}

// Eigenes Hafenfoto (Drive „Hafenbilder öffentlich“), Metadaten schon beim Laden entfernt
async function portPhoto(port, cache, dir, own) {
  const mine = ownPhotoFor(port, own);
  if (!mine) return null;
  const key = `port|${mine.id}|${mine.rev}`;
  if (cache[key]?.file) { try { await access(path.join(dir, cache[key].file)); return cache[key]; } catch { /* neu laden */ } }
  const img = await mine.load();
  if (!img) { mine.failed = true; return null; }
  const name = `${port.slug}-eigen.${img.ext}`;
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, name), img.bytes);
  cache[key] = { own: true, file: name };
  return cache[key];
}

// Reihenfolge: „kein“ in Spalte „Bild öffentlich“, sonst eigenes Foto, sonst Spalte „Bild öffentlich“ (File:… aus Commons,
// https-Link auf ein selbst geprüftes gemeinfreies Bild), sonst gemeinfreies Titelbild bzw. Suche in Wikimedia Commons, sonst Openverse.
async function shipPhoto(ship, cache, dir, offline, own = []) {
  const manual = (ship.pubImg || '').trim();
  if (/^(kein|keins|nein|-|–)$/i.test(manual)) return null;
  const mine = ownPhotoFor(ship, own);
  if (mine) {
    const okey = `own|${mine.id}|${mine.rev}`;
    if (cache[okey]?.file) { try { await access(path.join(dir, cache[okey].file)); return cache[okey]; } catch { /* neu laden */ } }
    const img = await mine.load();
    if (img) {
      const name = `${ship.slug}-eigen.${img.ext}`;
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, name), img.bytes);
      cache[okey] = { own: true, file: name };
      return cache[okey];
    }
    mine.failed = true;
  }
  const key = `v3|${ship.name}|${ship.src}|${manual}`;
  const file = path.join(dir, `${ship.slug}.jpg`);
  if (cache[key]?.file && cache[key].pd) { try { await access(file); return cache[key]; } catch { /* neu laden */ } }
  // Erfolglose Suchen eine Woche lang nicht wiederholen – sonst dauert jeder Build viele Minuten
  // (gilt nur für Einträge, bei denen Openverse schon mitgesucht wurde)
  if (cache[key]?.fail && cache[key].ov && Date.now() - cache[key].fail < 7 * 86400000) return null;
  if (offline) return null;
  const failed = () => { cache[key] = { fail: Date.now(), ov: 1 }; return null; };
  const done = (c) => { cache[key] = { pd: true, file: `${ship.slug}.jpg`, ...c }; return cache[key]; };

  if (/^https:\/\//i.test(manual)) { // selbst ausgewählt und geprüft
    return (await download(manual, file)) ? done({ license: 'gemeinfrei', page: manual, source: host(manual) }) : failed();
  }
  const fileName = /^(?:commons:)?(?:File|Datei):/i.test(manual) ? manual : (/^https?:/i.test(ship.src) ? '' : ship.src);
  const name = await commonsFileName(ship.name, fileName);
  let info = name ? await fileInfo(name) : null;
  if (!isPD(info)) info = await searchPD(ship.name);
  if (info) {
    const m = info.extmetadata || {};
    return (await download(info.thumburl || info.url, file))
      ? done({ license: strip(m.LicenseShortName?.value) || 'gemeinfrei', page: info.descriptionurl, source: 'Wikimedia Commons' }) : failed();
  }
  const ov = await openversePD(ship.name);
  if (ov && await download(ov.url, file)) return done({ license: ov.license, page: ov.page, source: ov.source === 'flickr' ? 'Flickr' : ov.source });
  return failed();
}

// ---------- Seitenrahmen ----------
const OG_IMAGE = `${SITE}/assets/img/og.jpg`;
// schema.org: Brotkrümel und Orte (Google zeigt sie im Suchergebnis)
const crumbsLd = (items) => ({ '@type': 'BreadcrumbList', itemListElement: items.map(([name, url], i) => ({ '@type': 'ListItem', position: i + 1, name, item: `${SITE}${url}` })) });
const graph = (...nodes) => ({ '@context': 'https://schema.org', '@graph': nodes });
// Seitenrahmen deutsch/englisch; alt = Pfad der Seite in der anderen Sprache (für hreflang und den Sprachumschalter)
export function page({ title, desc, canonical, body, head = '', image = '', ld = null, lang = 'de', alt = '' }) {
  const en = lang === 'en';
  const deUrl = en ? alt : canonical, enUrl = en ? canonical : alt;
  return `<!doctype html>
<html lang="${en ? 'en' : 'de'}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${SITE}${canonical}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Häfen &amp; Schiffe">
<meta property="og:locale" content="${en ? 'en_US' : 'de_DE'}">
${deUrl && enUrl ? `<link rel="alternate" hreflang="de" href="${SITE}${deUrl}"><link rel="alternate" hreflang="en" href="${SITE}${enUrl}"><link rel="alternate" hreflang="x-default" href="${SITE}${deUrl}">` : ''}
<meta property="og:url" content="${SITE}${canonical}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="${esc(image || OG_IMAGE)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#0a0a0a">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%230b1d30'/%3E%3Ctext x='32' y='44' font-size='34' text-anchor='middle'%3E%E2%9A%93%3C/text%3E%3C/svg%3E">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="apple-touch-icon" href="/assets/img/icon-180.png">
<link rel="stylesheet" href="/assets/css/public.css">
${ld ? `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>` : ''}
${head}
</head>
<body>
<header class="top"><div class="wrap top-bar">
  ${en ? `<a class="brand" href="/en/"><span class="brand-mark" aria-hidden="true">⚓</span><span><span class="brand-title">Ports &amp; Ships</span><span class="brand-sub">Shore days on your own</span></span></a>
  <nav class="top-nav"><a href="/en/ports/">Ports</a><a href="/en/countries/">Countries</a><a href="/en/ships/">Ships</a><a href="${alt || '/'}" lang="de" hreflang="de">Deutsch</a></nav>`
  : `<a class="brand" href="/"><span class="brand-mark" aria-hidden="true">⚓</span><span><span class="brand-title">Häfen &amp; Schiffe</span><span class="brand-sub">Landgang auf eigene Faust</span></span></a>
  <nav class="top-nav"><a href="/suche/" aria-label="Suche">🔍</a><a href="/haefen/">Häfen</a><a href="/laender/">Länder</a><a href="/schiffe/">Schiffe</a><a href="${alt || '/en/'}" lang="en" hreflang="en">EN</a><a href="/#anmelden" class="login">Anmelden</a></nav>`}
</div></header>
<main class="wrap">
${body}
</main>
<footer class="foot wrap">
  ${en ? `<p>Personal cruise experiences, without guarantee. Prices, opening hours and routes change – check locally.</p>
  <p>Countries: Natural Earth (public domain) · Climate and time zones: <a href="https://open-meteo.com/" rel="noopener" target="_blank">Open-Meteo</a> (CC BY 4.0) · Sights and IMO numbers: Wikidata (CC0) · Ship photos: own pictures or public-domain images (Wikimedia Commons, Openverse), credit below each image</p>
  <p><a href="/impressum/" hreflang="de">Legal notice (German)</a> · <a href="/datenschutz/" hreflang="de">Privacy policy (German)</a></p>`
  : `<p>Persönliche Erfahrungen von Kreuzfahrten, ohne Gewähr. Preise, Öffnungszeiten und Wege ändern sich – vor Ort prüfen.</p>
  <p>Länder: Natural Earth (gemeinfrei) · Klima und Zeitzonen: <a href="https://open-meteo.com/" rel="noopener" target="_blank">Open-Meteo</a> (CC BY 4.0) · Sehenswertes und IMO-Nummern: Wikidata (CC0) · Schiffsfotos: eigene Aufnahmen oder gemeinfreie Bilder (Wikimedia Commons, Openverse), Nachweis am Bild</p>
  <p><a href="/impressum/">Impressum</a> · <a href="/datenschutz/">Datenschutz</a></p>`}
</footer>
${body.includes('data-print') ? '<script src="/assets/js/public-print.js"></script>\n' : ''}</body>
</html>
`;
}

/**
 * Schreibt die öffentlichen Seiten nach outDir. data: Ergebnis von build() (vor dem Verschlüsseln),
 * ships: Schiffsdaten mit Bild-Vorgabe (imgSrc), today: JJJJ-MM-TT.
 */
export async function buildPublic({ data, ships, outDir, cacheDir, today, offline = false, own = [], ownPorts = [] }) {
  const countryInfo = JSON.parse(await readFile(path.join(HERE, 'countryinfo.json'), 'utf8'));
  const past = new Set(data.cruises.filter((c) => c.end < today).map((c) => c.id));

  // Häfen vergangener Reisen
  const ports = new Map();
  for (const s of data.stops) {
    if (s.type !== 'Hafen' || s.cruise == null || !past.has(s.cruise) || s.d >= today) continue;
    let p = ports.get(s.port);
    if (!p) {
      const meta = data.countries[s.country] || {};
      p = { name: s.port, slug: slug(s.port), country: s.country, a2: meta.a2 || '', k: s.k || meta.k || 'Sonstige', lat: s.lat, lng: s.lng, tender: false, entries: [] };
      ports.set(s.port, p);
    }
    if (s.tender) p.tender = true;
  }
  const seen = new Map();
  for (const p of ports.values()) { const n = seen.get(p.slug) || 0; seen.set(p.slug, n + 1); if (n) p.slug += `-${n + 1}`; }

  // Freigegebene Tipps
  let tips = 0;
  for (const e of data.diary) {
    if (!e.pub || e.d >= today || (e.cruise != null && !past.has(e.cruise))) continue;
    const p = ports.get(e.port);
    if (!p) continue;
    p.entries.push({ d: e.d, title: e.title, text: e.text, tips: e.tips, art: e.art, links: (e.links || []).filter((u) => /^https:\/\//i.test(u)) }); // d nur zum Sortieren, wird nie gezeigt
    tips++;
  }

  // Schiffe vergangener Reisen
  const shipNames = new Set(data.cruises.filter((c) => past.has(c.id)).map((c) => c.ship));
  const lineOf = new Map(data.cruises.map((c) => [c.ship, c.line]));
  const shipList = [...shipNames].filter((n) => ships[n]).map((n) => ({ name: n, slug: slug(n), line: lineOf.get(n) || '', ...ships[n], src: ships[n].imgSrc || '' }))
    .sort((a, b) => a.name.localeCompare(b.name, 'de'));
  const photoDir = path.join(cacheDir, 'public-ships');
  const cacheFile = path.join(cacheDir, 'public-ships.json');
  const photoCache = await readFile(cacheFile, 'utf8').then(JSON.parse).catch(() => ({}));
  let photos = 0, ownPhotos = 0;
  for (const s of shipList) {
    s.photo = await shipPhoto(s, photoCache, photoDir, offline, own);
    if (s.photo?.own) ownPhotos++; else if (s.photo) photos++;
  }
  const ownUnused = own.filter((o) => !shipList.some((s) => ownPhotoFor(s, [o]))).length;
  await mkdir(cacheDir, { recursive: true });
  await writeFile(cacheFile, JSON.stringify(photoCache, null, 1));

  const portList = [...ports.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'));
  const countries = new Set(portList.map((p) => p.country));
  // Eigene Hafenfotos
  const portPhotoDir = path.join(cacheDir, 'public-ports');
  let portPhotos = 0;
  for (const p of portList) { p.photo = await portPhoto(p, photoCache, portPhotoDir, ownPorts); if (p.photo) portPhotos++; }
  const portUnused = ownPorts.filter((o) => !portList.some((p) => ownPhotoFor(p, [o]))).length;
  await writeFile(cacheFile, JSON.stringify(photoCache, null, 1));
  const climate = await addClimate(portList, cacheDir, { offline });
  // Reisezeit je Monat aus Ø Höchsttemperatur und Regentagen; „gut“ = angenehm oder warm, nicht regnerisch
  const RZ = { kalt: 'kalt', kuehl: 'kühl', gut: 'gut', warm: 'warm', heiss: 'heiß', nass: 'nass' };
  const RZ_LONG = { kalt: 'kalt (unter 12 °C)', kuehl: 'kühl (12–18 °C)', gut: 'angenehm (18–29 °C)', warm: 'warm (29–32 °C)', heiss: 'heiß (über 32 °C)', nass: 'regnerisch (13+ Regentage)' };
  const rateMonth = ([hi, , rain]) => (hi < 12 ? 'kalt' : hi < 18 ? 'kuehl' : rain >= 13 ? 'nass' : hi <= 29 ? 'gut' : hi <= 32 ? 'warm' : 'heiss');
  const goodMonths = (c) => (c ? c.m.map((x, i) => (['gut', 'warm'].includes(rateMonth(x)) ? i : -1)).filter((i) => i >= 0) : []);
  const MONTHS_LONG = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
  // Mittleres Klima mehrerer Häfen (für Länderseiten)
  const avgClimate = (list) => {
    const cs = list.map((p) => p.climate).filter(Boolean);
    if (!cs.length) return null;
    return { m: Array.from({ length: 12 }, (_, i) => [0, 1, 2].map((j) => Math.round((cs.reduce((a, c) => a + c.m[i][j], 0) / cs.length) * 10) / 10)), n: cs.length };
  };
  const sights = await addSights(portList, cacheDir, { offline });
  // Häfen in der Nähe (Luftlinie, höchstens 6 innerhalb von 600 km)
  for (const p of portList) {
    p.near = portList.filter((q) => q !== p && q.lat != null && p.lat != null).map((q) => ({ q, km: distanceKm(p, q) }))
      .filter((x) => x.km <= 600).sort((a, b) => a.km - b.km).slice(0, 6);
  }
  const files = new Map();
  const countryLine = (p) => `${flag(p.a2)} ${esc(p.country)}`;
  const stars = (n) => (n ? `<span class="stars" aria-label="${n} von 5 Sternen">${'★'.repeat(n)}${'☆'.repeat(5 - n)}</span>` : '');
  // Länder: Gruppen, Slugs, ISO-Nummern (für die eingefärbte Weltkarte)
  const lands = new Map();
  for (const p of portList) {
    let c = lands.get(p.country);
    if (!c) {
      const enName = (() => { try { return /^[A-Z]{2}$/.test(p.a2) ? new Intl.DisplayNames(['en'], { type: 'region' }).of(p.a2) : p.country; } catch { return p.country; } })();
      c = { name: p.country, a2: p.a2, k: p.k, n: (data.countries[p.country] || {}).n || '', slug: slug(p.country), enName, enSlug: slug(enName), ports: [] };
      lands.set(p.country, c);
    }
    c.ports.push(p);
  }
  const landList = [...lands.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'));
  const visitedJson = `<script id="visited" type="application/json">${JSON.stringify([...new Set(landList.map((c) => c.n).filter(Boolean))])}</script>`;
  const countryLink = (p) => `<a href="/land/${lands.get(p.country).slug}/">${countryLine(p)}</a>`;
  const portCard = (p) => `<a class="card port-card" href="/hafen/${p.slug}/" data-good="${goodMonths(p.climate).join(' ')}">
      <span class="pc-name">${esc(p.name)}</span><span class="pc-country">${countryLine(p)}</span>
      ${p.entries.length || p.tender ? `<span class="pc-meta">${p.entries.length ? `<span class="badge">${p.entries.length} ${p.entries.length === 1 ? 'Tipp' : 'Tipps'}</span>` : ''}${p.tender ? '<span class="badge">Tender</span>' : ''}</span>` : ''}
    </a>`;
  const entryHtml = (e) => `<article class="entry">
      ${e.art ? `<p class="entry-meta">${esc(e.art)}</p>` : ''}
      ${e.title ? `<h3>${esc(e.title)}</h3>` : ''}
      ${e.text ? `<p>${esc(e.text)}</p>` : ''}
      ${e.tips ? `<p class="tip"><b>Tipp</b> ${esc(e.tips)}</p>` : ''}
      ${e.links.length ? `<p class="links">${e.links.map((u) => `<a href="${esc(u)}" rel="noopener nofollow" target="_blank">${esc(new URL(u).hostname.replace(/^www\./, ''))} ↗</a>`).join('')}</p>` : ''}
    </article>`;

  const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
  const deg = (x) => `${fmt1.format(Math.round(x) || 0)}°`;
  const climateHtml = (c) => `<section class="card"><h2>Klima</h2>
      <div class="climate" role="table" aria-label="Klima nach Monat">
        <div class="cl-row cl-head" role="row"><span role="rowheader"></span>${MONTHS.map((m) => `<span role="columnheader">${m}</span>`).join('')}</div>
        <div class="cl-row cl-rz" role="row"><span role="rowheader">Reisezeit</span>${c.m.map((x, i) => { const r = rateMonth(x); return `<span role="cell" class="rz rz-${r}" title="${MONTHS_LONG[i]}: ${RZ_LONG[r]}">${RZ[r]}</span>`; }).join('')}</div>
        <div class="cl-row" role="row"><span role="rowheader">Ø Höchst&shy;temperatur</span>${c.m.map(([hi]) => `<span role="cell" class="cl-hi">${deg(hi)}</span>`).join('')}</div>
        <div class="cl-row" role="row"><span role="rowheader">Ø Tiefst&shy;temperatur</span>${c.m.map(([, lo]) => `<span role="cell">${deg(lo)}</span>`).join('')}</div>
        <div class="cl-row" role="row"><span role="rowheader">Regentage</span>${c.m.map(([, , r]) => `<span role="cell">${r}</span>`).join('')}</div>
      </div>
      <p class="rz-legend">${Object.keys(RZ).map((r) => `<span class="rz rz-${r}">${RZ[r]}</span> ${RZ_LONG[r].replace(/^\S+ \((.*)\)$/, '$1')}`).join(' ')}</p>
      <p class="muted cl-note">${c.n > 1 ? `Mittel über ${c.n} Häfen; ` : ''}Monatsmittel ${climate.years}, Regentage mit mindestens 1 mm Niederschlag. Daten: Open-Meteo (ERA5), CC BY 4.0.</p></section>`;
  const km = (x) => (x < 10 ? '< 10 km' : `≈ ${fmt.format(Math.round(x / 10) * 10)} km`);
  // Gehzeit grob aus der Luftlinie (Umwegfaktor 1,3, 4,5 km/h)
  const walk = (m) => { const min = Math.max(5, Math.round((m * 1.3) / 75 / 5) * 5); return min > 60 ? '' : ` · ≈ ${min} Min. zu Fuß`; };
  const dist = (m) => (m < 1000 ? `${Math.round(m / 50) * 50} m` : `${fmt1d.format(m / 1000)} km`);
  const sightsHtml = (list) => `<section class="card"><h2>Sehenswertes in der Nähe</h2>
      <div class="sights">${list.map((x) => `<a class="sight" href="${esc(x.w || x.o)}" rel="noopener" target="_blank">
        <span class="pc-name">${esc(x.n)} ↗</span><span class="pc-country">${esc(x.k)} · ${dist(x.m)}${walk(x.m)}</span></a>`).join('')}</div>
      <p class="muted cl-note">Die bekanntesten Orte bis 3 km Luftlinie vom Hafen-Standort; Gehzeiten grob geschätzt, der Anleger kann weiter draußen liegen. Daten: Wikidata (CC0).</p></section>`;
  for (const p of portList) {
    const info = countryInfo[p.a2] || {};
    const [tzZone = '', tzDiff = ''] = timeZoneText(p.climate?.tz).split(' · ');
    const facts = [['Land', countryLink(p)], ['Kontinent', esc(p.k)], ['Währung', esc(info.cur || '')], ['Sprache', esc(info.lang || '')],
      ['Steckdose', info.plug ? `Typ ${esc(info.plug)}` : ''], ['Zeitzone', esc(tzZone)], ['Zeitunterschied', esc(tzDiff)],
      ['Ausbooten', p.tender ? 'Tender (Ausbooten)' : 'Anleger, soweit bekannt']].filter(([, v]) => v);
    const mapPts = [{ n: p.name, s: p.slug, c: p.country, la: p.lat, lo: p.lng, t: p.entries.length, cur: 1 },
      ...p.near.map(({ q }) => ({ n: q.name, s: q.slug, c: q.country, la: q.lat, lo: q.lng, t: q.entries.length }))];
    const q = encodeURIComponent(p.name.replace(/\s*\(.*\)/, ''));
    files.set(`hafen/${p.slug}/index.html`, page({
      title: `${p.name} – Landgang auf eigene Faust | Häfen & Schiffe`, canonical: `/hafen/${p.slug}/`, alt: `/en/port/${p.slug}/`,
      desc: `${p.name} (${p.country}) als Kreuzfahrthafen: ${p.entries.length ? p.entries.map((e) => e.title).filter(Boolean).slice(0, 3).join(', ') : 'Infos für den Landgang'}.`,
      image: p.photo ? `${SITE}/assets/img/haefen/${p.photo.file}` : '',
      ld: graph({ '@type': 'TouristDestination', name: p.name, url: `${SITE}/hafen/${p.slug}/`, ...(p.photo ? { image: `${SITE}/assets/img/haefen/${p.photo.file}` } : {}),
        geo: { '@type': 'GeoCoordinates', latitude: p.lat, longitude: p.lng }, containedInPlace: { '@type': 'Country', name: p.country, url: `${SITE}/land/${lands.get(p.country).slug}/` } },
        crumbsLd([['Häfen', '/haefen/'], [p.name, `/hafen/${p.slug}/`]])),
      body: `<nav class="crumbs"><a href="/haefen/">Häfen</a> › ${esc(p.name)}</nav>
      <section class="hero"><p class="kicker">${countryLink(p)}</p><h1>${esc(p.name)}</h1>
        <p class="lead">${p.entries.length ? `${p.entries.length} ${p.entries.length === 1 ? 'Tipp' : 'Tipps'} für den Landgang` : `Infos für den Landgang: ${[p.sights?.length && 'Sehenswertes', 'Land', p.climate && 'Klima, Zeitzone'].filter(Boolean).join(', ')} und Häfen in der Nähe.`}</p></section>
      ${p.photo ? `<figure class="ship-photo card port-photo"><img src="/assets/img/haefen/${p.photo.file}" alt="${esc(p.name)}" loading="lazy">
        <figcaption>Foto: privat · alle Rechte vorbehalten</figcaption></figure>` : ''}
      <div class="grid-2">
        <section class="card"><h2>Auf einen Blick</h2><dl class="facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl></section>
        <section class="card"><h2>Nachschlagen</h2><p class="links">
          <a href="https://de.wikivoyage.org/w/index.php?search=${q}&go=Artikel" rel="noopener" target="_blank">Wikivoyage ↗</a>
          <a href="https://de.wikipedia.org/w/index.php?search=${q}&go=Artikel" rel="noopener" target="_blank">Wikipedia ↗</a>
          <a href="https://www.openstreetmap.org/#map=13/${p.lat}/${p.lng}" rel="noopener" target="_blank">Karte ↗</a></p>
          <p class="no-print" style="margin-top:14px"><button class="print-btn" type="button" data-print>🖨️ Landgang-Spickzettel drucken / als PDF</button></p></section>
      </div>
      ${p.entries.length ? `<section class="card"><h2>Tipps</h2><div class="entries">${p.entries.map(entryHtml).join('')}</div></section>` : ''}
      ${p.sights?.length ? sightsHtml(p.sights) : ''}
      ${p.climate ? climateHtml(p.climate) : ''}
      <div class="grid-2">
        <section class="card"><h2>Lage</h2><div id="map" class="map-small" data-max-zoom="7" role="region" aria-label="Karte: ${esc(p.name)} und Häfen in der Nähe"></div></section>
        <section class="card"><h2>Häfen in der Nähe</h2>${p.near.length ? `<div class="near">${p.near.map(({ q, km: d }) => `<a class="near-item" href="/hafen/${q.slug}/">
          <span class="pc-name">${esc(q.name)}</span><span class="pc-country">${flag(q.a2)} ${esc(q.country)} · ${km(d)}</span></a>`).join('')}</div>
          <p class="muted">Luftlinie, nur Häfen auf dieser Website.</p>` : '<p class="muted">Keine weiteren Häfen dieser Website im Umkreis von 600 km.</p>'}</section>
      </div>
      <script id="ports" type="application/json">${JSON.stringify(mapPts).replace(/</g, '\\u003c')}</script>
      <script src="/assets/vendor/leaflet/leaflet.js"></script><script src="/assets/vendor/topojson-client.min.js"></script>
      <script src="/assets/js/public-map.js"></script>`,
      head: '<link rel="stylesheet" href="/assets/vendor/leaflet/leaflet.css">',
    }));
  }

  for (const s of shipList) {
    const facts = [['Reederei', s.line], ['In Dienst seit', s.built], ['Vermessung', s.gt && `${fmt.format(s.gt)} BRZ`], ['Länge', s.length && `${fmt.format(s.length)} m`],
      ['Passagiere', s.pax && fmt.format(s.pax)], ['Klasse', s.cls], ['Werft', s.yard], ['IMO-Nummer', s.imo], ['Früher', s.note]].filter(([, v]) => v);
    const pos = positionLinks(s.imo);
    files.set(`schiff/${s.slug}/index.html`, page({
      title: `${s.name} – Erfahrungen | Häfen & Schiffe`, canonical: `/schiff/${s.slug}/`, alt: `/en/ship/${s.slug}/`,
      desc: `${s.name}${s.line ? ` (${s.line})` : ''}: ${s.rating || s.verdict ? 'Steckbrief und Fazit nach einer Reise an Bord' : 'Steckbrief mit Baujahr, Größe und Werft'}.`,
      image: s.photo ? `${SITE}/assets/img/schiffe/${s.photo.file}` : '',
      ld: graph(crumbsLd([['Schiffe', '/schiffe/'], [s.name, `/schiff/${s.slug}/`]])),
      body: `<nav class="crumbs"><a href="/schiffe/">Schiffe</a> › ${esc(s.name)}</nav>
      <section class="hero"><p class="kicker">${esc(s.line)}</p><h1>${esc(s.name)}</h1></section>
      ${s.photo ? `<figure class="ship-photo card"><img src="/assets/img/schiffe/${s.photo.file}" alt="${esc(s.name)}" loading="lazy">
        <figcaption>${s.photo.own ? 'Foto: privat · alle Rechte vorbehalten' : `Gemeinfreies Foto (${esc(s.photo.license)}) · <a href="${esc(s.photo.page)}" rel="noopener" target="_blank">${esc(s.photo.source || 'Wikimedia Commons')} ↗</a>`}</figcaption></figure>` : ''}
      <div class="${s.rating || s.verdict ? 'grid-2' : ''}">
        ${s.rating || s.verdict ? `<section class="card"><h2>Fazit</h2><p class="verdict">${stars(s.rating)}</p>${s.verdict ? `<p>${esc(s.verdict)}</p>` : ''}</section>` : ''}
        <section class="card"><h2>Steckbrief</h2><dl class="facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
          ${s.sisters && s.sisters !== '–' ? `<p class="muted">Schwesterschiffe: ${esc(s.sisters)}</p>` : ''}
          <p class="links"><a href="/schiffe/vergleich/?a=${s.slug}">Mit einem anderen Schiff vergleichen ›</a></p>
          ${pos.length ? `<h2 class="sub">Wo ist das Schiff gerade?</h2><p class="links">${pos.map(([l, u]) => `<a href="${u}" rel="noopener nofollow" target="_blank">${l} ↗</a>`).join('')}</p>
          <p class="muted cl-note">Aktuelle Position nach AIS-Daten bei externen Anbietern; dort gelten deren Datenschutzbestimmungen.</p>` : ''}</section>
      </div>`,
    }));
  }

  // Übersicht Häfen mit Karte und Suche
  const byK = new Map();
  for (const p of portList) { if (!byK.has(p.k)) byK.set(p.k, []); byK.get(p.k).push(p); }
  const mapData = portList.map((p) => ({ n: p.name, s: p.slug, c: p.country, la: p.lat, lo: p.lng, t: p.entries.length }));
  files.set('haefen/index.html', page({
    title: `Häfen & Schiffe – ${tips ? 'Landgang-Tipps' : 'Kreuzfahrthäfen'} auf eigene Faust`, canonical: '/haefen/', alt: '/en/ports/',
    desc: `${tips ? 'Landgang-Tipps' : 'Landgang-Infos'} für ${portList.length} Kreuzfahrthäfen in ${countries.size} Ländern: Land, Klima, Zeitzone und Häfen in der Nähe.`,
    head: '<link rel="stylesheet" href="/assets/vendor/leaflet/leaflet.css">',
    body: `<section class="hero"><p class="kicker">Landgang auf eigene Faust</p><h1>${portList.length} Häfen in ${countries.size} Ländern</h1>
      <p class="lead">${tips ? 'Was man in Kreuzfahrthäfen ohne Schiffsausflug unternehmen kann – mit Tipps, Länderinfos und Klima.' : 'Kreuzfahrthäfen mit Länderinfos, Klima, Zeitzone und Häfen in der Nähe.'}</p>
      <div class="filters"><input class="search" id="q" type="search" placeholder="Hafen oder Land suchen" aria-label="Hafen oder Land suchen">
      <select class="search" id="m" aria-label="Nur Häfen mit angenehmer Reisezeit im Monat"><option value="">Reisezeit: alle Monate</option>${MONTHS_LONG.map((m, i) => `<option value="${i}">Angenehm im ${m}</option>`).join('')}</select></div>
      <p class="muted" id="nohits" hidden>Kein Hafen passt zu dieser Auswahl.</p></section>
    <section class="card"><h2>Weltkarte</h2><div id="map" role="region" aria-label="Karte der Häfen"></div></section>
    ${[...byK.entries()].sort((a, b) => ORDER.indexOf(a[0]) - ORDER.indexOf(b[0])).map(([k, list]) => `<section class="continent"><h2>${esc(k)} <small>${list.length}</small></h2>
      <div class="port-grid">${list.map(portCard).join('')}</div></section>`).join('')}
    <script id="ports" type="application/json">${JSON.stringify(mapData).replace(/</g, '\\u003c')}</script>${visitedJson}
    <script src="/assets/vendor/leaflet/leaflet.js"></script><script src="/assets/vendor/topojson-client.min.js"></script>
    <script src="/assets/js/public-map.js"></script><script src="/assets/js/public-search.js"></script>`,
  }));

  // Länderseiten und Länderübersicht
  for (const c of landList) {
    const info = countryInfo[c.a2] || {};
    const zones = [...new Set(c.ports.map((p) => timeZoneText(p.climate?.tz).split(' · ')[0]).filter(Boolean))];
    const diffs = [...new Set(c.ports.map((p) => timeZoneText(p.climate?.tz).split(' · ')[1]).filter(Boolean))];
    const facts = [['Kontinent', esc(c.k)], ['Währung', esc(info.cur || '')], ['Sprache', esc(info.lang || '')], ['Steckdose', info.plug ? `Typ ${esc(info.plug)}` : ''],
      ['Zeitzone', esc(zones.join(' · '))], ['Zeitunterschied', diffs.length === 1 ? esc(diffs[0]) : '']].filter(([, v]) => v);
    const clim = avgClimate(c.ports);
    const pts = c.ports.map((p) => ({ n: p.name, s: p.slug, c: p.country, la: p.lat, lo: p.lng, t: p.entries.length }));
    const good = clim ? goodMonths(clim).map((i) => MONTHS_LONG[i]) : [];
    files.set(`land/${c.slug}/index.html`, page({
      title: `${c.name} – ${c.ports.length === 1 ? 'Kreuzfahrthafen' : `${c.ports.length} Kreuzfahrthäfen`} | Häfen & Schiffe`, canonical: `/land/${c.slug}/`, alt: `/en/country/${c.enSlug}/`,
      ld: graph({ '@type': 'Country', name: c.name, url: `${SITE}/land/${c.slug}/`, containsPlace: c.ports.map((p) => ({ '@type': 'TouristDestination', name: p.name, url: `${SITE}/hafen/${p.slug}/` })) },
        crumbsLd([['Länder', '/laender/'], [c.name, `/land/${c.slug}/`]])),
      desc: `${c.name} mit dem Kreuzfahrtschiff: ${c.ports.slice(0, 4).map((p) => p.name).join(', ')}${c.ports.length > 4 ? ' u. a.' : ''} – Währung, Steckdose, Zeitzone und beste Reisezeit.`,
      head: '<link rel="stylesheet" href="/assets/vendor/leaflet/leaflet.css">',
      body: `<nav class="crumbs"><a href="/laender/">Länder</a> › ${esc(c.name)}</nav>
      <section class="hero"><p class="kicker">${esc(c.k)}</p><h1>${flag(c.a2)} ${esc(c.name)}</h1>
        <p class="lead">${c.ports.length === 1 ? '1 Kreuzfahrthafen' : `${c.ports.length} Kreuzfahrthäfen`}${good.length && good.length < 12 ? ` · angenehme Reisezeit: ${good.length > 4 ? `${good[0]} bis ${good.at(-1)}` : good.join(', ')}` : ''}</p></section>
      <div class="grid-2">
        <section class="card"><h2>Auf einen Blick</h2><dl class="facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl></section>
        <section class="card"><h2>Lage</h2><div id="map" class="map-small" data-max-zoom="6" role="region" aria-label="Karte der Häfen in ${esc(c.name)}"></div></section>
      </div>
      <section class="continent"><h2>Häfen <small>${c.ports.length}</small></h2><div class="port-grid">${c.ports.map(portCard).join('')}</div></section>
      ${clim ? climateHtml(clim) : ''}
      <script id="ports" type="application/json">${JSON.stringify(pts).replace(/</g, '\\u003c')}</script>
      <script src="/assets/vendor/leaflet/leaflet.js"></script><script src="/assets/vendor/topojson-client.min.js"></script>
      <script src="/assets/js/public-map.js"></script>`,
    }));
  }
  const findIndex = [
    ...portList.map((p) => ({ t: 'Hafen', n: p.name, s: `${flag(p.a2)} ${p.country}`, u: `/hafen/${p.slug}/` })),
    ...landList.map((c) => ({ t: 'Land', n: c.name, s: `${flag(c.a2)} ${c.ports.length === 1 ? '1 Hafen' : `${c.ports.length} Häfen`} · ${c.k}`, u: `/land/${c.slug}/` })),
    ...shipList.map((s) => ({ t: 'Schiff', n: s.name, s: `🚢 ${s.line}`, u: `/schiff/${s.slug}/` })),
  ];
  files.set('suche/index.html', page({
    title: 'Suche | Häfen & Schiffe', canonical: '/suche/', desc: 'Häfen, Länder und Schiffe durchsuchen.', head: '<meta name="robots" content="noindex">',
    body: `<section class="hero"><p class="kicker">Suche</p><h1>Häfen, Länder, Schiffe</h1>
      <input class="search" id="find" type="search" placeholder="z. B. Lissabon, Japan oder AIDA" aria-label="Suchbegriff" autofocus autocomplete="off"></section>
    <section class="card"><div id="find-results" aria-live="polite"><p class="muted">${fmt.format(portList.length)} Häfen, ${fmt.format(landList.length)} Länder und ${fmt.format(shipList.length)} Schiffe – einfach lostippen.</p></div></section>
    <script id="find-index" type="application/json">${JSON.stringify(findIndex).replace(/</g, '\\u003c')}</script>
    <script src="/assets/js/public-find.js"></script>`,
  }));
  const landsByK = new Map();
  for (const c of landList) { if (!landsByK.has(c.k)) landsByK.set(c.k, []); landsByK.get(c.k).push(c); }
  files.set('laender/index.html', page({
    title: `${landList.length} Länder mit Kreuzfahrthäfen | Häfen & Schiffe`, canonical: '/laender/', alt: '/en/countries/',
    desc: `${landList.length} Länder mit Kreuzfahrthäfen: Währung, Steckdose, Zeitzone und beste Reisezeit je Land.`,
    head: '<link rel="stylesheet" href="/assets/vendor/leaflet/leaflet.css">',
    body: `<section class="hero"><p class="kicker">Länder</p><h1>${landList.length} Länder auf ${landsByK.size} Kontinenten</h1>
      <p class="lead">Kreuzfahrthäfen nach Land – mit Währung, Steckdose, Zeitzone und bester Reisezeit.</p></section>
    <section class="card"><h2>Weltkarte</h2><div id="map" role="region" aria-label="Karte der Länder und Häfen"></div></section>
    ${[...landsByK.entries()].sort((a, b) => ORDER.indexOf(a[0]) - ORDER.indexOf(b[0])).map(([k, list]) => `<section class="continent"><h2>${esc(k)} <small>${list.length}</small></h2>
      <div class="port-grid">${list.map((c) => `<a class="card port-card" href="/land/${c.slug}/"><span class="pc-name">${flag(c.a2)} ${esc(c.name)}</span>
        <span class="pc-country">${c.ports.length === 1 ? '1 Hafen' : `${c.ports.length} Häfen`}</span></a>`).join('')}</div></section>`).join('')}
    <script id="ports" type="application/json">${JSON.stringify(mapData).replace(/</g, '\\u003c')}</script>${visitedJson}
    <script src="/assets/vendor/leaflet/leaflet.js"></script><script src="/assets/vendor/topojson-client.min.js"></script>
    <script src="/assets/js/public-map.js"></script>`,
  }));

  const byLine = new Map();
  for (const s of shipList) { if (!byLine.has(s.line)) byLine.set(s.line, []); byLine.get(s.line).push(s); }
  const rated = shipList.filter((s) => s.rating || s.verdict).length;
  const cmp = shipList.map((s) => ({ n: s.name, s: s.slug, l: s.line, b: s.built || null, gt: s.gt || null, len: s.length || null, pax: s.pax || null,
    c: s.cls || '', y: s.yard || '', r: s.rating || 0, f: s.photo ? s.photo.file : '', sis: s.sisters && s.sisters !== '–' ? s.sisters : '' }));
  files.set('schiffe/vergleich/index.html', page({
    title: 'Kreuzfahrtschiffe vergleichen | Häfen & Schiffe', canonical: '/schiffe/vergleich/',
    desc: `Zwei von ${shipList.length} Kreuzfahrtschiffen nebeneinander: Größe, Passagiere, Baujahr, Werft und Fazit.`,
    body: `<nav class="crumbs"><a href="/schiffe/">Schiffe</a> › Vergleich</nav>
    <section class="hero"><p class="kicker">Schiffe</p><h1>Schiffe vergleichen</h1>
      <p class="lead">Zwei Schiffe nebeneinander – Größe, Passagiere, Baujahr und Werft.</p>
      <div class="filters"><select class="search" id="cmp-a" aria-label="Erstes Schiff"></select><select class="search" id="cmp-b" aria-label="Zweites Schiff"></select></div></section>
    <section class="card cmp-card"><div id="cmp" aria-live="polite"><p class="muted">Vergleich wird geladen …</p></div></section>
    <script id="ships" type="application/json">${JSON.stringify(cmp).replace(/</g, '\\u003c')}</script>
    <script src="/assets/js/public-compare.js"></script>`,
  }));

  files.set('schiffe/index.html', page({
    title: `Kreuzfahrtschiffe – ${rated ? 'Steckbrief und Fazit' : 'Steckbriefe'} | Häfen & Schiffe`, canonical: '/schiffe/', alt: '/en/ships/',
    desc: `${shipList.length} Kreuzfahrtschiffe von ${byLine.size} Reedereien mit Steckbrief${rated ? ' und Fazit' : ''}.`,
    body: `<section class="hero"><p class="kicker">Schiffe</p><h1>${shipList.length} Schiffe, ${byLine.size} Reedereien</h1>
      <p class="lead">${rated ? `Steckbrief und ehrliches Fazit nach einer Reise an Bord${rated < shipList.length ? ` (bisher zu ${rated} Schiffen)` : ''}.` : 'Steckbriefe mit Baujahr, Größe, Passagierzahl und Werft.'}</p>
      <p class="links" style="margin-top:12px"><a href="/schiffe/vergleich/">Zwei Schiffe vergleichen ›</a></p></section>
    ${[...byLine.entries()].sort((a, b) => a[0].localeCompare(b[0], 'de')).map(([line, list]) => `<section class="continent"><h2>${esc(line)} <small>${list.length}</small></h2>
      <div class="ship-grid">${list.map((s) => `<a class="card ship-card" href="/schiff/${s.slug}/">
        ${s.photo ? `<img src="/assets/img/schiffe/${s.photo.file}" alt="" loading="lazy">` : '<span class="ship-ph" aria-hidden="true">🚢</span>'}
        <span class="sc-body"><span class="sc-name">${esc(s.name)}</span>${stars(s.rating)}</span></a>`).join('')}</div></section>`).join('')}`,
  }));

  // Englische Fassung (/en/)
  buildEnglish({ files, page, esc, flag, SITE, portList, landList, shipList, countryInfo, rateMonth, goodMonths, avgClimate,
    climateYears: climate.years, timeZoneText, positionLinks, ORDER });

  files.set('404.html', page({ title: 'Seite nicht gefunden | Häfen & Schiffe', canonical: '/404.html', desc: 'Diese Seite gibt es nicht.', head: '<meta name="robots" content="noindex">',
    body: `<section class="hero"><p class="kicker">Fehler 404</p><h1>Diese Seite gibt es nicht</h1>
      <p class="lead">Vielleicht hat sich die Adresse geändert. Hier geht es weiter:</p></section>
    <div class="grid-2">
      <a class="card" href="/haefen/"><h2>Häfen</h2><p class="muted">${fmt.format(portList.length)} Häfen in ${fmt.format(countries.size)} Ländern, mit Karte und Suche</p></a>
      <a class="card" href="/schiffe/"><h2>Schiffe</h2><p class="muted">${fmt.format(shipList.length)} Schiffe von ${fmt.format(byLine.size)} Reedereien</p></a>
    </div>
    <p class="muted" style="margin-top:16px"><a href="/">Zur Startseite</a></p>` }));
  for (const [rel, html] of files) {
    await mkdir(path.join(outDir, path.dirname(rel)), { recursive: true });
    await writeFile(path.join(outDir, rel), html);
  }
  const imgOut = path.join(outDir, 'assets', 'img', 'schiffe');
  await mkdir(imgOut, { recursive: true });
  for (const s of shipList) if (s.photo) await copyFile(path.join(photoDir, s.photo.file), path.join(imgOut, s.photo.file)).catch(() => {});
  const portImgOut = path.join(outDir, 'assets', 'img', 'haefen');
  await mkdir(portImgOut, { recursive: true });
  for (const p of portList) if (p.photo) await copyFile(path.join(portPhotoDir, p.photo.file), path.join(portImgOut, p.photo.file)).catch(() => {});

  // ---------- Impressum und Datenschutz ----------
  // Name und Anschrift kommen aus GitHub-Secrets (IMPRESSUM_NAME, IMPRESSUM_ANSCHRIFT mit „|“ als Zeilentrenner, optional IMPRESSUM_EMAIL),
  // damit sie nicht im öffentlichen Code stehen. Fehlen sie, steht ein Hinweis auf der Seite und im Build-Log.
  const imp = { name: (process.env.IMPRESSUM_NAME || '').trim(), addr: (process.env.IMPRESSUM_ANSCHRIFT || '').split('|').map((l) => l.trim()).filter(Boolean),
    email: (process.env.IMPRESSUM_EMAIL || '').trim() };
  const impComplete = !!(imp.name && imp.addr.length);
  const contact = impComplete
    ? `<p>${esc(imp.name)}<br>${imp.addr.map(esc).join('<br>')}</p>${imp.email ? `<p>E-Mail: <a href="mailto:${esc(imp.email)}">${esc(imp.email)}</a></p>` : ''}`
    : '<p class="muted">Die Angaben zum Anbieter werden gerade ergänzt.</p>';
  const stand = new Date(today + 'T12:00:00Z').toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
  files.set('impressum/index.html', page({ title: 'Impressum | Häfen & Schiffe', canonical: '/impressum/', desc: 'Anbieterkennzeichnung.', head: '<meta name="robots" content="noindex">',
    body: `<section class="hero"><p class="kicker">Rechtliches</p><h1>Impressum</h1></section>
    <section class="card prose"><h2>Verantwortlich für diese Website</h2>${contact}
      <p>Angaben gemäß § 18 Abs. 1 Medienstaatsvertrag. Diese Website ist ein privates, nicht kommerzielles Angebot ohne Werbung.</p></section>
    <section class="card prose"><h2>Haftung für Inhalte und Links</h2>
      <p>Die Tipps beruhen auf eigenen Erfahrungen und wurden sorgfältig erstellt; für Richtigkeit, Vollständigkeit und Aktualität wird keine Gewähr übernommen. Preise, Öffnungszeiten und Wege können sich geändert haben.</p>
      <p>Für Inhalte verlinkter fremder Websites sind ausschließlich deren Betreiber verantwortlich. Zum Zeitpunkt der Verlinkung waren keine Rechtsverstöße erkennbar; bei Bekanntwerden werden entsprechende Links entfernt.</p></section>
    <section class="card prose"><h2>Bildnachweise</h2>
      <p>Schiffsfotos sind entweder eigene Aufnahmen (alle Rechte vorbehalten) oder gemeinfrei (Public Domain oder CC0) aus Wikimedia Commons bzw. über Openverse (z. B. Flickr); der Nachweis steht unter jedem Bild. Ländergrenzen: Natural Earth (gemeinfrei). Klima und Zeitzonen der Häfen: Open-Meteo (ERA5-Reanalyse, Copernicus/ECMWF), Lizenz CC BY 4.0; Sehenswertes rund um die Häfen und IMO-Nummern der Schiffe: Wikidata (CC0). Alle diese Daten werden beim Erstellen der Website abgerufen, nicht beim Besuch.</p></section>` }));
  files.set('datenschutz/index.html', page({ title: 'Datenschutzerklärung | Häfen & Schiffe', canonical: '/datenschutz/', desc: 'Informationen zum Datenschutz.', head: '<meta name="robots" content="noindex">',
    body: `<section class="hero"><p class="kicker">Rechtliches</p><h1>Datenschutzerklärung</h1><p class="lead">Stand: ${esc(stand)}</p></section>
    <section class="card prose"><h2>Verantwortlicher</h2>${contact}</section>
    <section class="card prose"><h2>Kurz gesagt</h2>
      <p>Diese Website setzt keine Cookies, nutzt keine Analyse- oder Tracking-Dienste, keine Werbung und keine eingebundenen Inhalte Dritter (keine externen Schriften, Karten-Kacheln, Videos oder Social-Media-Knöpfe). Alle Dateien werden von dieser Domain geladen.</p></section>
    <section class="card prose"><h2>Hosting und Server-Protokolle</h2>
      <p>Die Website wird über GitHub Pages bereitgestellt (GitHub, Inc., 88 Colin P. Kelly Jr. Street, San Francisco, CA 94107, USA). Beim Aufruf verarbeitet GitHub technisch notwendige Daten wie IP-Adresse, Datum und Uhrzeit, aufgerufene Adresse und Browserkennung, um die Seiten auszuliefern und vor Missbrauch zu schützen. Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO (berechtigtes Interesse an einem sicheren, funktionierenden Angebot). Eine Übermittlung in die USA ist dabei möglich; GitHub stützt sich nach eigenen Angaben auf das EU-US Data Privacy Framework und Standardvertragsklauseln. Näheres: <a href="https://docs.github.com/de/site-policy/privacy-policies/github-general-privacy-statement" rel="noopener" target="_blank">Datenschutzerklärung von GitHub ↗</a>.</p></section>
    <section class="card prose"><h2>Geschützter Bereich</h2>
      <p>Der Bereich nach der Anmeldung ist nur für Familie und Freunde gedacht. Seine Inhalte liegen verschlüsselt auf dem Server und werden erst im Browser mit dem Passwort entschlüsselt; das Passwort wird dabei nicht übertragen. Wer „angemeldet bleiben“ wählt, speichert einen daraus abgeleiteten Schlüssel nur im eigenen Browser. Zusätzlich speichert der Browser Anzeige-Einstellungen und – für die Nutzung ohne Internet – eine Kopie der Seiten. Diese Speicherung ist für die gewünschte Funktion unbedingt erforderlich (§ 25 Abs. 2 Nr. 2 TDDDG) und lässt sich jederzeit über die Browsereinstellungen löschen.</p></section>
    <section class="card prose"><h2>Externe Links</h2>
      <p>Links zu anderen Websites (z. B. Wikivoyage, Wikipedia, OpenStreetMap, VesselFinder, MarineTraffic) werden erst beim Anklicken aufgerufen; dann gelten die Datenschutzbestimmungen des jeweiligen Anbieters.</p></section>
    <section class="card prose"><h2>Ihre Rechte</h2>
      <p>Sie haben das Recht auf Auskunft, Berichtigung, Löschung und Einschränkung der Verarbeitung sowie auf Widerspruch (Art. 15–18, 21 DSGVO). Wenden Sie sich dazu an den oben genannten Verantwortlichen. Außerdem können Sie sich bei einer Datenschutz-Aufsichtsbehörde beschweren (Art. 77 DSGVO).</p></section>` }));
  if (!impComplete) console.log('⚠ Impressum unvollständig: Secrets IMPRESSUM_NAME und IMPRESSUM_ANSCHRIFT fehlen.');
  for (const rel of ['impressum/index.html', 'datenschutz/index.html']) {
    await mkdir(path.join(outDir, path.dirname(rel)), { recursive: true });
    await writeFile(path.join(outDir, rel), files.get(rel));
  }

  // Startseite: öffentliches Dashboard in index.html einsetzen
  const indexFile = path.join(outDir, 'index.html');
  const index = await readFile(indexFile, 'utf8').catch(() => null);
  if (index?.includes('<!--PUBLIC-DASHBOARD-->')) {
    const bars = (rows) => { const max = Math.max(1, ...rows.map((r) => r.n)); return `<div class="pub-bars">${rows.map((r) => `<div class="pub-bar"><span class="pb-label">${r.label}</span>
      <span class="pb-track"><i style="width:${Math.max(2, (r.n / max) * 100)}%"></i><b>${fmt.format(r.n)}</b></span></div>`).join('')}</div>`; };
    const contRows = [...byK.entries()].sort((a, b) => b[1].length - a[1].length).map(([k, list]) => ({ label: esc(k), n: list.length }));
    const lineRows = [...byLine.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'de')).map(([l, list]) => ({ label: esc(l), n: list.length }));
    const byCountry = new Map();
    for (const p of portList) { const c = byCountry.get(p.country) || { a2: p.a2, n: 0 }; c.n++; byCountry.set(p.country, c); }
    // Ausgewählte Tipps: feste, vom Inhalt abhängige Reihenfolge – bewusst nicht nach Datum, damit nicht erkennbar ist, wo zuletzt jemand war
    const mix = (t) => createHash('sha256').update(t).digest('hex');
    const latest = portList.flatMap((p) => p.entries.map((e) => ({ e, p, h: mix(`${p.slug}|${e.title}|${e.tips}`) })))
      .sort((a, b) => a.h.localeCompare(b.h)).slice(0, 6);
    const topShips = [...shipList].sort((a, b) => (b.rating || 0) - (a.rating || 0) || (b.photo ? 1 : 0) - (a.photo ? 1 : 0) || a.name.localeCompare(b.name, 'de')).slice(0, 8);
    const lead = `${tips ? 'Tipps und Infos' : 'Infos'} für ${fmt.format(portList.length)} Kreuzfahrthäfen in ${fmt.format(countries.size)} Ländern – mit Klima, Zeitzone und Karte`
      + (rated ? ` – und ein ehrliches Fazit zu ${fmt.format(rated)} ${rated === 1 ? 'Schiff' : 'Schiffen'}.` : `, dazu Steckbriefe von ${fmt.format(shipList.length)} Schiffen.`);
    const kpi = (n, label, href) => `<${href ? `a href="${href}"` : 'div'} class="pub-kpi"><b>${fmt.format(n)}</b><span>${label}</span></${href ? 'a' : 'div'}>`;
    const dash = `
    <section class="pub-hero"><p class="pub-kicker">Landgang auf eigene Faust</p><h1 id="pub-h1">Häfen &amp; Schiffe</h1>
      <p class="pub-lead">${lead}</p>
      <div class="pub-horizon" aria-hidden="true">
        <span class="pub-liner"><svg viewBox="0 0 200 56" fill="currentColor"><path d="M4 41H178C186 41 192 39.5 197 36.5C193.5 45 185 50 172 50H17C10.5 50 6.5 46.5 4 41Z"/><path d="M14 39.5V34H169C175.5 34 180.5 36 184 39.5Z" opacity=".92"/><path d="M22 32.5V28H157C163 28 167.5 29.8 170.5 32.5Z" opacity=".86"/><path d="M31 26.5V22H145C150 22 153.8 23.8 156 26.5Z" opacity=".8"/><path d="M44 20.5V16.5H127C131 16.5 134 18 136 20.5Z" opacity=".74"/><path d="M62 16.5L57 5.5H71.5L78 16.5Z" opacity=".9"/><path d="M57 5.5H71.5L72.6 7.4H57.9Z" opacity=".5"/><path d="M117.4 16.5V10.6H118.8V16.5Z" opacity=".7"/><circle cx="118.1" cy="8.6" r="2.3" opacity=".7"/></svg></span>
        <span class="pub-wave w1"></span><span class="pub-wave w2"></span><span class="pub-wave w3"></span>
      </div></section>
    <div class="pub-kpis">${kpi(portList.length, 'Häfen', '/haefen/')}${kpi(countries.size, 'Länder')}${kpi(byK.size, 'Kontinente')}${kpi(shipList.length, 'Schiffe', '/schiffe/')}${kpi(byLine.size, 'Reedereien', '/schiffe/')}${tips ? kpi(tips, 'Tipps', '/haefen/') : ''}</div>
    <div class="pub-grid">
      <section class="pub-card pub-wide"><div class="pub-head"><h2>Weltkarte</h2><a href="/haefen/">Alle Häfen ›</a></div><div id="pub-map" role="region" aria-label="Karte der Häfen"></div></section>
      <section class="pub-card"><h2>Häfen nach Kontinent</h2>${bars(contRows)}</section>
      <section class="pub-card"><h2>Schiffe nach Reederei</h2>${bars(lineRows)}</section>
      ${latest.length ? `<section class="pub-card pub-wide"><div class="pub-head"><h2>Ausgewählte Tipps</h2><a href="/haefen/">Alle Häfen ›</a></div><div class="pub-tips">${latest.map(({ e, p }) => `<a class="pub-tip" href="/hafen/${p.slug}/">
        <span class="pt-where">${flag(p.a2)} ${esc(p.name)}</span><span class="pt-title">${esc(e.title || e.tips.slice(0, 90))}</span></a>`).join('')}</div></section>` : ''}
      <section class="pub-card pub-wide"><div class="pub-head"><h2>Schiffe</h2><a href="/schiffe/">Alle Schiffe ›</a></div><div class="pub-ships">${topShips.map((s) => `<a class="pub-ship" href="/schiff/${s.slug}/">
        ${s.photo ? `<img src="/assets/img/schiffe/${s.photo.file}" alt="" loading="lazy">` : '<span class="ps-ph" aria-hidden="true">🚢</span>'}
        <span class="ps-name">${esc(s.name)}</span><span class="ps-line">${esc(s.line)} ${stars(s.rating)}</span></a>`).join('')}</div></section>
      <section class="pub-card pub-wide"><div class="pub-head"><h2>Länder</h2><a href="/laender/">Alle Länder ›</a></div><div class="pub-flags">${[...byCountry.entries()].sort((a, b) => a[0].localeCompare(b[0], 'de'))
        .map(([c, v]) => `<a class="pub-flag" href="/land/${lands.get(c).slug}/">${flag(v.a2)} ${esc(c)} <small>${v.n}</small></a>`).join('')}</div></section>
    </div>
    <script id="ports" type="application/json">${JSON.stringify(mapData).replace(/</g, '\\u003c')}</script>${visitedJson}`;
    await writeFile(indexFile, index.replace('<!--PUBLIC-DASHBOARD-->', dash));
  }

  const urls = ['/', ...[...files.keys()].filter((r) => !/^(impressum|datenschutz|suche)\/|^404\.html$/.test(r)).map((r) => '/' + r.replace(/index\.html$/, ''))];
  await writeFile(path.join(outDir, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${SITE}${u}</loc></url>`).join('\n')}\n</urlset>\n`);
  return { portPhotos, portUnused, portFailed: ownPorts.filter((o) => o.failed).length, sights, ports: portList.length, ships: shipList.length, photos, ownPhotos, ownUnused, ownFailed: own.filter((o) => o.failed).length, tips, pages: files.size, climate };
}
