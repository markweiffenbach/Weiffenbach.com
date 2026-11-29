// Klima je Hafen (Monatsmittel 2020–2024) und Zeitzone aus Open-Meteo (ERA5-Reanalyse, Daten CC BY 4.0).
// Wird einmal je Hafen abgefragt und dauerhaft im Cache gehalten; pro Build nur eine begrenzte Zahl
// neuer Häfen, damit das kostenlose Kontingent von Open-Meteo nicht überschritten wird.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const YEARS = [2020, 2024];
const NEW_PER_BUILD = 40;
const UA = { 'User-Agent': 'weiffenbach.com-build/1.0 (cruise port guide)' };

const keyOf = (p) => `${(+p.lat).toFixed(2)},${(+p.lng).toFixed(2)}`;
const round1 = (x) => Math.round(x * 10) / 10;

async function fetchClimate(p) {
  const u = `https://archive-api.open-meteo.com/v1/archive?latitude=${p.lat}&longitude=${p.lng}`
    + `&start_date=${YEARS[0]}-01-01&end_date=${YEARS[1]}-12-31`
    + '&daily=temperature_2m_max,temperature_2m_min,precipitation_sum&timezone=auto';
  const res = await fetch(u, { headers: UA, signal: AbortSignal.timeout(30000) }).catch(() => null);
  if (!res) return { error: 'net' };
  if (res.status === 429) return { error: 'limit' };
  if (!res.ok) return { error: res.status };
  const j = await res.json().catch(() => null);
  const d = j?.daily;
  if (!d?.time?.length) return { error: 'leer' };
  const acc = Array.from({ length: 12 }, () => ({ hi: 0, lo: 0, n: 0, rain: 0 }));
  d.time.forEach((t, i) => {
    const hi = d.temperature_2m_max[i], lo = d.temperature_2m_min[i], pr = d.precipitation_sum[i];
    if (hi == null || lo == null) return;
    const a = acc[+t.slice(5, 7) - 1];
    a.hi += hi; a.lo += lo; a.n++;
    if (pr != null && pr >= 1) a.rain++;
  });
  const years = YEARS[1] - YEARS[0] + 1;
  if (acc.some((a) => !a.n)) return { error: 'lücke' };
  return { tz: j.timezone || '', m: acc.map((a) => [round1(a.hi / a.n), round1(a.lo / a.n), Math.round(a.rain / years)]) };
}

/** Ergänzt p.climate = { tz, m: [[Ø max, Ø min, Regentage] × 12] } für alle Häfen, soweit verfügbar. */
export async function addClimate(ports, cacheDir, { offline = false } = {}) {
  const file = path.join(cacheDir, 'climate.json');
  const cache = await readFile(file, 'utf8').then(JSON.parse).catch(() => ({}));
  let fetched = 0, limited = false, errors = 0;
  const started = Date.now();
  for (const p of ports) {
    if (Date.now() - started > 5 * 60000) limited = true; // höchstens 5 Minuten pro Build
    if (p.lat == null || p.lng == null) continue;
    const k = keyOf(p);
    if (!cache[k] && !offline && !limited && fetched < NEW_PER_BUILD) {
      // Open-Meteo zählt 5 Jahre Tageswerte als viele Einzelabfragen (Grenze 600 pro Minute) – daher langsam
      await new Promise((r) => setTimeout(r, 4500));
      const c = await fetchClimate(p);
      if (c.error === 'limit' || (c.error && ++errors >= 3)) limited = true;
      else if (!c.error) { cache[k] = c; fetched++; errors = 0; }
    }
    if (cache[k]) p.climate = cache[k];
  }
  await mkdir(cacheDir, { recursive: true });
  await writeFile(file, JSON.stringify(cache));
  return { fetched, have: ports.filter((p) => p.climate).length, limited, years: `${YEARS[0]}–${YEARS[1]}` };
}

// Abstand der Zeitzone zu Deutschland im Winter (15. Januar) und Sommer (15. Juli), in Minuten
function offsetMin(tz, date) {
  const s = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' }).formatToParts(date)
    .find((x) => x.type === 'timeZoneName')?.value || 'GMT';
  const m = s.match(/GMT([+-])(\d{2}):(\d{2})/);
  return m ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) : 0;
}
const hours = (min) => {
  const h = Math.abs(min) / 60;
  return `${Number.isInteger(h) ? h : String(h).replace('.', ',')} Std.`;
};
const utc = (min) => (min === 0 ? 'UTC' : `UTC${min > 0 ? '+' : '−'}${hours(min).replace(' Std.', '')}`);

/** Text wie „UTC+8 · 7 Std. vor Deutschland (im Sommer 6 Std.)“, oder '' bei unbekannter Zeitzone. */
export function timeZoneText(tz, year = new Date().getUTCFullYear()) {
  if (!tz) return '';
  try {
    const w = new Date(Date.UTC(year, 0, 15, 12)), s = new Date(Date.UTC(year, 6, 15, 12));
    const lw = offsetMin(tz, w), ls = offsetMin(tz, s);
    const dw = lw - offsetMin('Europe/Berlin', w), ds = ls - offsetMin('Europe/Berlin', s);
    const zone = lw === ls ? utc(lw) : `${utc(lw)} / ${utc(ls)}`;
    const rel = (d) => (d === 0 ? 'gleiche Uhrzeit wie in Deutschland' : `${hours(d)} ${d > 0 ? 'vor' : 'hinter'} Deutschland`);
    if (dw === ds) return `${zone} · ${rel(dw)}`;
    return `${zone} · im Winter ${rel(dw).replace(' wie in Deutschland', '')}, im Sommer ${rel(ds).replace(' wie in Deutschland', '')}`
      .replace(/(vor|hinter) Deutschland, im Sommer/, '$1 Deutschland, im Sommer');
  } catch {
    return '';
  }
}

// Luftlinie in km
export function distanceKm(a, b) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
