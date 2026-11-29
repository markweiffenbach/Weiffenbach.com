// Offene Daten für die Hafen- und Schiffsseiten, beim Build abgerufen und dauerhaft zwischengespeichert:
//   • Sehenswertes rund um den Hafen aus Wikidata (Abfragedienst, CC0)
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

// ---------- Sehenswertes (Wikidata) ----------
// Orte mit Koordinaten im Umkreis des Hafens aus dem Wikidata-Abfragedienst (CC0). Bekanntheit = Zahl der
// Wikipedia-Sprachversionen: so kommen Dom und Festung auf die Liste, nicht jede Kapelle.
const RADIUS_KM = 3;
const SIGHTS_PER_BUILD = 60;
const SIGHTS_BUDGET = 5 * 60000; // höchstens 5 Minuten pro Build, Rest beim nächsten Build
const SIGHTS_MAX_AGE = 180 * DAY;
const WDQS = 'https://query.wikidata.org/sparql';

// Wikidata-Klasse → Bezeichnung (nur direkte „ist ein“-Angaben, Unterklassen wären zu teuer abzufragen)
const TYPES = {
  Q33506: 'Museum', Q207694: 'Museum', Q1007870: 'Museum', Q17431399: 'Museum', Q588140: 'Museum',
  Q23413: 'Burg/Schloss', Q751876: 'Burg/Schloss', Q57821: 'Festung', Q1785071: 'Festung', Q16560: 'Palast',
  Q16970: 'Kirche', Q2977: 'Kathedrale', Q56242215: 'Kathedrale', Q120560: 'Basilika', Q44613: 'Kloster',
  Q32815: 'Moschee', Q44539: 'Tempel', Q5393308: 'Tempel', Q842402: 'Tempel', Q34627: 'Synagoge',
  Q4989906: 'Denkmal', Q575759: 'Denkmal', Q1440300: 'Aussichtsturm', Q11303: 'Hochhaus', Q12518: 'Turm', Q39715: 'Leuchtturm',
  Q839954: 'Historische Stätte', Q109607: 'Ruine', Q82117: 'Stadttor',
  Q22698: 'Park', Q167346: 'Botanischer Garten', Q40080: 'Strand', Q43501: 'Zoo', Q2281788: 'Aquarium', Q194195: 'Freizeitpark',
  Q174782: 'Platz', Q12280: 'Brücke', Q1076486: 'Sportstätte', Q24354: 'Theater', Q153562: 'Oper', Q11315: 'Markt',
  Q570116: 'Sehenswürdigkeit', Q9259: 'Welterbe',
};

function sparql(lat, lng) {
  return `SELECT ?item ?label ?coord ?dist ?type ?links ?de ?en WHERE {
  SERVICE wikibase:around { ?item wdt:P625 ?coord.
    bd:serviceParam wikibase:center "Point(${(+lng).toFixed(5)} ${(+lat).toFixed(5)})"^^geo:wktLiteral.
    bd:serviceParam wikibase:radius "${RADIUS_KM}".
    bd:serviceParam wikibase:distance ?dist. }
  ?item wdt:P31 ?type. VALUES ?type { ${Object.keys(TYPES).map((q) => `wd:${q}`).join(' ')} }
  ?item wikibase:sitelinks ?links. FILTER(?links >= 2)
  OPTIONAL { ?de schema:about ?item; schema:isPartOf <https://de.wikipedia.org/>. }
  OPTIONAL { ?en schema:about ?item; schema:isPartOf <https://en.wikipedia.org/>. }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en,mul". ?item rdfs:label ?label. }
} ORDER BY DESC(?links) LIMIT 60`;
}

/** Aus der SPARQL-Antwort die 10 bekanntesten Orte (nach Wikipedia-Sprachversionen), nach Entfernung sortiert. */
export function parseSights(json) {
  const byItem = new Map();
  for (const b of json?.results?.bindings || []) {
    const id = /Q\d+$/.exec(b.item?.value || '')?.[0];
    const m = /^Point\(([-\d.]+) ([-\d.]+)\)$/.exec(b.coord?.value || '');
    const name = b.label?.value || '';
    if (!id || !m || !name || /^Q\d+$/.test(name)) continue; // ohne deutsches/englisches Label überspringen
    const type = /Q\d+$/.exec(b.type?.value || '')?.[0];
    const prev = byItem.get(id);
    if (prev) { if (prev.k === 'Sehenswürdigkeit' && TYPES[type]) prev.k = TYPES[type]; continue; }
    byItem.set(id, {
      n: name.slice(0, 80), k: TYPES[type] || 'Sehenswürdigkeit', m: Math.round(parseFloat(b.dist?.value || '0') * 1000),
      la: +(+m[2]).toFixed(5), lo: +(+m[1]).toFixed(5), links: +b.links?.value || 0,
      w: b.de?.value || b.en?.value || '', o: `https://www.wikidata.org/wiki/${id}`,
    });
  }
  return [...byItem.values()].sort((a, b) => b.links - a.links).slice(0, 10)
    .map(({ links, ...x }) => x).sort((a, b) => a.m - b.m);
}

/** Ergänzt p.sights = [{ n, k, m, la, lo, w, o }] (höchstens 10, nach Entfernung). */
export async function addSights(ports, cacheDir, { offline = false } = {}) {
  const file = path.join(cacheDir, 'sights.json');
  const cache = await loadJSON(file);
  let fetched = 0, stop = false, errors = 0;
  const started = Date.now(), codes = {};
  for (const p of ports) {
    if (Date.now() - started > SIGHTS_BUDGET) stop = true;
    if (p.lat == null || p.lng == null) continue;
    const k = `wd|${(+p.lat).toFixed(3)},${(+p.lng).toFixed(3)}`;
    const c = cache[k];
    if ((!c || Date.now() - (c.t || 0) > SIGHTS_MAX_AGE) && !offline && !stop && fetched < SIGHTS_PER_BUILD) {
      await sleep(1000); // Wikidata-Abfragedienst schonen
      const res = await fetch(`${WDQS}?${new URLSearchParams({ query: sparql(p.lat, p.lng), format: 'json' })}`,
        { headers: { ...UA, Accept: 'application/sparql-results+json' }, signal: AbortSignal.timeout(45000) })
        .catch((e) => ({ ok: false, status: e?.name === 'TimeoutError' ? 'Zeit' : 'Netz' }));
      const json = res.ok ? await res.json().catch(() => null) : null;
      const code = json ? 'ok' : res.status;
      codes[code] = (codes[code] || 0) + 1;
      if (json) { cache[k] = { t: Date.now(), s: parseSights(json) }; fetched++; errors = 0; }
      else if (++errors >= 3 || res.status === 429) stop = true; // nichts zwischenspeichern, nächster Build versucht es neu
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
