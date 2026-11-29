// Kalender-Export (.ics) einer Reise – wird im Browser aus den entschlüsselten Daten erzeugt und direkt heruntergeladen;
// nichts davon liegt unverschlüsselt auf dem Server.
import { allAboardAt } from './board.js';

const pad = (n) => String(n).padStart(2, '0');
const day = (d) => d.replace(/-/g, '');
const nextDay = (d) => new Date(Date.parse(d + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10);
const utc = (ms) => { const x = new Date(ms); return `${x.getUTCFullYear()}${pad(x.getUTCMonth() + 1)}${pad(x.getUTCDate())}T${pad(x.getUTCHours())}${pad(x.getUTCMinutes())}00Z`; };
const text = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
// Zeilen nach RFC 5545 auf 75 Bytes falten
const fold = (line) => {
  const out = []; let cur = '', bytes = 0;
  for (const ch of line) {
    const b = new TextEncoder().encode(ch).length;
    if (bytes + b > 74) { out.push(cur); cur = ' '; bytes = 1; }
    cur += ch; bytes += b;
  }
  out.push(cur);
  return out.join('\r\n');
};
const localMs = (d, hm, tz) => { const [h, m] = hm.split(':').map(Number); return Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10), h, m) - tz * 3600000; };

export function buildIcs(c) {
  const stamp = utc(Date.now());
  const events = [];
  let n = 0;
  const ev = (props) => events.push(['BEGIN:VEVENT', `UID:${day(c.start)}-${n++}-${encodeURIComponent(c.ship)}@weiffenbach.com`, `DTSTAMP:${stamp}`, ...props, 'END:VEVENT']);
  const allDay = (d, d2 = nextDay(d)) => [`DTSTART;VALUE=DATE:${day(d)}`, `DTEND;VALUE=DATE:${day(d2)}`];

  ev([...allDay(c.start, nextDay(c.end)), `SUMMARY:${text(`🚢 ${c.ship} – ${c.route}`)}`, 'TRANSP:TRANSPARENT']);
  for (const s of c.legs.filter((x) => x.type === 'Hafen')) {
    const times = s.arr && s.dep ? `Liegezeit ${s.arr}–${s.dep} Uhr (Ortszeit)` : s.arr ? `Ankunft ${s.arr} Uhr` : s.dep ? `Abfahrt ${s.dep} Uhr` : '';
    const aboard = s.dep ? `Alle an Bord ${new Date(allAboardAt(s.d, s.dep, s.tz ?? 0) + (s.tz ?? 0) * 3600000).toISOString().slice(11, 16)} Uhr` : '';
    const desc = [times, aboard, s.tender && 'Ausbooten mit Tenderbooten'].filter(Boolean).join('\\n');
    const head = [`SUMMARY:${text(`⚓ ${s.port}${s.country ? ` (${s.country})` : ''}`)}`, ...(desc ? [`DESCRIPTION:${desc.split('\\n').map(text).join('\\n')}`] : []), ...(s.lat != null ? [`GEO:${s.lat};${s.lng}`] : [])];
    // Mit bekannter Zeitzone als Termin mit Uhrzeit, sonst ganztägig (Liegezeit steht in der Beschreibung)
    if (s.arr && s.dep && s.tz != null) ev([`DTSTART:${utc(localMs(s.d, s.arr, s.tz))}`, `DTEND:${utc(localMs(s.d, s.dep, s.tz))}`, ...head]);
    else ev([...allDay(s.d), ...head, 'TRANSP:TRANSPARENT']);
  }
  for (const t of c.travel || []) {
    const what = `${t.kind || 'Reise'}${t.from || t.to ? `: ${[t.from, t.to].filter(Boolean).join(' → ')}` : ''}`;
    ev([...allDay(t.d), `SUMMARY:${text(`🧳 ${what}`)}`, ...([t.by, t.note].filter(Boolean).length ? [`DESCRIPTION:${text([t.by, t.note].filter(Boolean).join(' · '))}`] : []), 'TRANSP:TRANSPARENT']);
  }
  for (const o of c.aboard || []) {
    ev([...allDay(o.d), `SUMMARY:${text(`🍽️ ${o.name}${o.kind ? ` (${o.kind})` : ''}`)}`, ...(o.note ? [`DESCRIPTION:${text(o.note)}`] : []), 'TRANSP:TRANSPARENT']);
  }
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//weiffenbach.com//Schiffsurlaube//DE', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${text(c.ship)}`, ...events.flat(), 'END:VCALENDAR'];
  return lines.map(fold).join('\r\n') + '\r\n';
}

export function downloadIcs(c) {
  const blob = new Blob([buildIcs(c)], { type: 'text/calendar;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${c.start}-${c.ship.replace(/[^\w-]+/g, '-')}.ics`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
