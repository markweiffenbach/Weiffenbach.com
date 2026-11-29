// Offene Daten für die Hafen- und Schiffsseiten, beim Build abgerufen und dauerhaft zwischengespeichert:
//   • Sehenswertes rund um den Hafen aus OpenStreetMap (Overpass-API; © OpenStreetMap-Mitwirkende, ODbL)
//   • IMO-Nummern der Schiffe aus Wikidata (CC0) – für Links zur aktuellen Position
// Besucher laden nichts davon bei Dritten nach.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const UA = { 'User-Agent': 'weiffenbach.com-build/1.0 (cruise port guide)' };
const DAY = 86400000;
const squash = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function loadJSON(file) { return readFile(file, 'utf8').then(JSON.parse).catch(() => ({})); }
async function saveJSON(file, data) { await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, JSON.stringify(data)); }

// ---------- Sehenswertes (OpenStreetMap) ----------
const RADIUS = 3000; // Meter um den Hafen-Standort
const SIGHTS_PER_BUILD = 40;
const SIGHTS_BUDGET = 5 * 60000; // höchstens 4 Minuten pro Build, Rest beim nächsten Build
const SIGHTS_MAX_AGE = 180 * DAY;
// Öffentliche Overpass-Server, der Reihe nach probiert (der Hauptserver ist oft ausgelastet)
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

const KIND = [
  [(t) => t.tourism === 'museum' || t.tourism === 'gallery', 'Museum'],
  [(t) => t.tourism === 'viewpoint', 'Aussichtspunkt'],
  [(t) => t.tourism === 'zoo' || t.tourism === 'aquarium', (t) => (t.tourism === 'zoo' ? 'Zoo' : 'Aquarium')],
  [(t) => t.tourism === 'theme_park', 'Freizeitpark'],
  [(t) => t.natural === 'beach', 'Strand'],
  [(t) => /^(castle|fort|palace)$/.test(t.historic || ''), (t) => ({ castle: 'Burg/Schloss', fort: 'Festung', palace: 'Palast' }[t.historic])],
  [(t) => /^(ruins|archaeological_site)$/.test(t.historic || ''), 'Historische Stätte'],
  [(t) => /^(monument|city_gate)$/.test(t.historic || ''), 'Denkmal'],
  [(t) => t.amenity === 'place_of_worship', 'Gotteshaus'],
  [(t) => t.leisure === 'park' || t.leisure === 'garden', 'Park/Garten'],
  [(t) => t.tourism === 'attraction', 'Sehenswürdigkeit'],
];
const kindOf = (t) => { for (const [test, label] of KIND) if (test(t)) return typeof label === 'function' ? label(t) : label; return 'Sehenswürdigkeit'; };

function overpassQuery(lat, lng) {
  // Fester Ausschnitt statt Umkreissuche (deutlich schneller); auf RADIUS zugeschnitten wird danach in parseSights
  const dLat = RADIUS / 111320, dLng = RADIUS / (111320 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  const bbox = [lat - dLat, lng - dLng, lat + dLat, lng + dLng].map((x) => x.toFixed(4)).join(',');
  // Nur Orte mit Wikidata-/Wikipedia-Verweis (Bekanntheit), benannte Strände auch ohne
  return `[out:json][timeout:30][bbox:${bbox}];(
nwr["tourism"~"^(attraction|museum|gallery|viewpoint|zoo|aquarium|theme_park)$"]["wikidata"];
nwr["historic"~"^(castle|fort|palace|ruins|archaeological_site|monument|city_gate)$"]["wikidata"];
nwr["amenity"="place_of_worship"]["wikipedia"];
nwr["leisure"~"^(park|garden)$"]["wikipedia"];
nwr["natural"="beach"]["name"];
);out center tags 150;`;
}

function distM(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function parseSights(port, json) {
  const seen = new Set();
  const out = [];
  for (const e of json?.elements || []) {
    const t = e.tags || {};
    const lat = e.lat ?? e.center?.lat, lng = e.lon ?? e.center?.lon;
    const name = t['name:de'] || t['name:en'] || t.name;
    if (lat == null || !name) continue;
    const key = t.wikidata || squash(name);
    if (seen.has(key)) continue;
    seen.add(key);
    const wp = /^([a-z-]{2,12}):(.+)$/.exec(t.wikipedia || '');
    out.push({
      n: name.slice(0, 80), k: kindOf(t), m: Math.round(distM(port, { lat, lng })), la: +lat.toFixed(5), lo: +lng.toFixed(5),
      w: wp ? `https://${wp[1]}.wikipedia.org/wiki/${encodeURIComponent(wp[2].replace(/ /g, '_'))}` : '',
      o: `https://www.openstreetmap.org/${e.type}/${e.id}`,
    });
  }
  return out.filter((x) => x.m <= RADIUS).sort((a, b) => a.m - b.m).slice(0, 10);
}

/** Ergänzt p.sights = [{ n, k, m, la, lo, w, o }] (höchstens 10, nach Entfernung). */
export async function addSights(ports, cacheDir, { offline = false } = {}) {
  const file = path.join(cacheDir, 'sights.json');
  const cache = await loadJSON(file);
  let fetched = 0, stop = false, errors = 0;
  const started = Date.now(), codes = {}, bad = {};
  const ask = async (url, body) => {
    const res = await fetch(url, { method: 'POST', headers: { ...UA, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body, signal: AbortSignal.timeout(45000) }).catch((e) => ({ ok: false, status: e?.name === 'TimeoutError' ? 'Zeit' : 'Netz' }));
    const json = res.ok ? await res.json().catch(() => null) : null;
    const code = `${new URL(url).hostname.split('.').slice(-3, -1).join('.')} ${json ? 'ok' : res.status}`;
    codes[code] = (codes[code] || 0) + 1;
    return { json, status: res.status };
  };
  for (const p of ports) {
    if (Date.now() - started > SIGHTS_BUDGET) stop = true;
    if (p.lat == null || p.lng == null) continue;
    const k = `${(+p.lat).toFixed(3)},${(+p.lng).toFixed(3)}`;
    const c = cache[k];
    const stale = !c || Date.now() - (c.t || 0) > (c.fail ? 7 * DAY : SIGHTS_MAX_AGE);
    if (stale && !offline && !stop && fetched < SIGHTS_PER_BUILD) {
      const body = new URLSearchParams({ data: overpassQuery(p.lat, p.lng) });
      let json = null;
      for (const url of OVERPASS) {
        if (bad[url] >= 2) continue; // zweimal versagt: für diesen Build überspringen
        await sleep(1500); // Overpass-Nutzungsregeln: wenige, langsame Abfragen
        ({ json } = await ask(url, body));
        if (json) break;
        bad[url] = (bad[url] || 0) + 1;
      }
      if (json) { cache[k] = { t: Date.now(), s: parseSights(p, json) }; fetched++; errors = 0; }
      // Kein Server erreichbar: nach drei Häfen in Folge für diesen Build aufhören (nichts zwischenspeichern, nächster Build versucht es neu)
      else if (++errors >= 3) stop = true;
    }
    if (cache[k]?.s) p.sights = cache[k].s;
  }
  await saveJSON(file, cache);
  return { fetched, have: ports.filter((p) => p.sights).length, limited: stop,
    codes: Object.entries(codes).map(([c, n]) => `${c}×${n}`).join(', ') };
}

// ---------- IMO-Nummern (Wikidata) ----------
const WD = 'https://www.wikidata.org/w/api.php';
const IMO_RE = /^\d{7}$/;
const yearOf = (claims, prop) => {
  const v = claims?.[prop]?.[0]?.mainsnak?.datavalue?.value?.time;
  return v ? parseInt(v.slice(1, 5), 10) : null;
};

async function wdJSON(params) {
  const u = `${WD}?${new URLSearchParams({ format: 'json', ...params })}`;
  for (let i = 0; i < 3; i++) {
    const res = await fetch(u, { headers: UA, signal: AbortSignal.timeout(20000) }).catch(() => null);
    if (res?.ok) return res.json().catch(() => null);
    if (res && res.status !== 429 && res.status < 500) return null;
    await sleep(1000 + i * 2000);
  }
  return null;
}

// Kandidaten mit gleichem Namen und IMO-Nummer; bei mehreren gewinnt das Baujahr, sonst das jüngste Schiff
async function lookupImo(name, built) {
  // Volltextsuche nur unter Objekten mit IMO-Nummer (P458), ergänzt um die normale Namenssuche
  const [hits, found] = await Promise.all([
    wdJSON({ action: 'query', list: 'search', srsearch: `${name} haswbstatement:P458`, srnamespace: '0', srlimit: '10' }),
    wdJSON({ action: 'wbsearchentities', search: name, language: 'de', uselang: 'de', type: 'item', limit: '10' }),
  ]);
  const ids = [...new Set([...(hits?.query?.search || []).map((s) => s.title), ...(found?.search || []).map((s) => s.id)])]
    .filter((id) => /^Q\d+$/.test(id)).slice(0, 50);
  if (!ids.length) return null;
  const ents = await wdJSON({ action: 'wbgetentities', ids: ids.join('|'), props: 'claims|labels|aliases' });
  const want = squash(name);
  const cands = [];
  for (const e of Object.values(ents?.entities || {})) {
    const names = [...Object.values(e.labels || {}).map((l) => l.value), ...Object.values(e.aliases || {}).flat().map((a) => a.value)];
    if (!names.some((n) => squash(n) === want)) continue;
    const imo = e.claims?.P458?.[0]?.mainsnak?.datavalue?.value;
    if (!IMO_RE.test(String(imo || ''))) continue;
    cands.push({ imo: String(imo), year: yearOf(e.claims, 'P729') || yearOf(e.claims, 'P571') || yearOf(e.claims, 'P606') });
  }
  if (!cands.length) return null;
  if (built) { const exact = cands.find((c) => c.year && Math.abs(c.year - built) <= 1); if (exact) return exact.imo; }
  return cands.sort((a, b) => (b.year || 0) - (a.year || 0))[0].imo;
}

/** Ergänzt ships[name].imo (Spalte „IMO“ im Sheet hat Vorrang, sonst Wikidata). */
export async function addImo(ships, cacheDir, { offline = false } = {}) {
  const file = path.join(cacheDir, 'imo.json');
  const cache = await loadJSON(file);
  let fetched = 0, missing = 0;
  const started = Date.now();
  for (const [name, s] of Object.entries(ships)) {
    if (IMO_RE.test(s.imo || '')) continue;
    const k = `v2|${name}|${s.built || ''}`;
    const old = cache[`${name}|${s.built || ''}`];
    if (old?.imo && !cache[k]) cache[k] = old; // Treffer der alten Suche behalten
    const c = cache[k];
    if ((!c || (c.fail && Date.now() - c.t > 30 * DAY)) && !offline && Date.now() - started < 3 * 60000) {
      await sleep(300);
      const imo = await lookupImo(name, s.built);
      cache[k] = imo ? { imo, t: Date.now() } : { fail: 1, t: Date.now() };
      fetched++;
    }
    if (cache[k]?.imo) s.imo = cache[k].imo; else missing++;
  }
  await saveJSON(file, cache);
  return { fetched, missing };
}

export const positionLinks = (imo) => (IMO_RE.test(imo || '') ? [
  ['VesselFinder', `https://www.vesselfinder.com/de/vessels/details/${imo}`],
  ['MarineTraffic', `https://www.marinetraffic.com/de/ais/details/ships/imo:${imo}`],
] : []);
