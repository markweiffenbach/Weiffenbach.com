// Bord-Modus: große, ruhige Tagesansicht für unterwegs – Hafen, Liegezeit und Countdown bis „Alle an Bord“
// (Abfahrt minus 30 Minuten, in der Ortszeit des Hafens). Läuft offline; aktualisiert sich jede halbe Minute.
import { esc } from './charts.js';
import { flagEmoji, stopDetails, fmtDay } from './diary.js';

const ALL_ABOARD_MIN = 30;
const pad = (n) => String(n).padStart(2, '0');
let timer = null, wakeLock = null;

// Zeitpunkt „Alle an Bord“ als Epoch-ms. tz = UTC-Versatz des Hafens in Stunden (aus dem Wetter), sonst Gerätezeit.
export function allAboardAt(d, dep, tz) {
  const [h, m] = dep.split(':').map(Number);
  const local = Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10), h, m);
  const t = tz != null ? local - tz * 3600000 : new Date(`${d}T${pad(h)}:${pad(m)}:00`).getTime();
  return t - ALL_ABOARD_MIN * 60000;
}
const clock = (ms, tz) => { const x = new Date(ms + (tz != null ? tz * 3600000 : -new Date(ms).getTimezoneOffset() * 60000)); return `${pad(x.getUTCHours())}:${pad(x.getUTCMinutes())}`; };

function portBlock(s, d) {
  const meta = s.countryMeta || {};
  let count = '';
  if (s.dep) {
    const at = allAboardAt(d, s.dep, s.tz), left = at - Date.now();
    const when = `${clock(at, s.tz)} Uhr${s.tz != null ? ' Ortszeit' : ''}`;
    if (left > 0) {
      const h = Math.floor(left / 3600000), m = Math.floor((left % 3600000) / 60000);
      count = `<div class="board-count${left < 3600000 ? ' soon' : ''}"><span>Alle an Bord in</span><b>${h ? `${h}:${pad(m)} h` : `${m} Min.`}</b><small>um ${when}</small></div>`;
    } else count = `<div class="board-count done"><span>Alle an Bord war um ${when}</span><b>Abfahrt ${esc(s.dep)}</b></div>`;
  }
  return `<section class="board-port">
      <p class="board-country">${meta.a2 ? flagEmoji(meta.a2) + ' ' : ''}${esc(s.country)}</p>
      <h2>${esc(s.port)}</h2>
      ${stopDetails(s)}
      ${count}
      ${s.dep && s.tz == null ? '<p class="board-note">Ortszeit unbekannt – Countdown nach der Uhrzeit dieses Geräts.</p>' : ''}
      ${s.tz != null ? `<p class="board-note">Ortszeit jetzt: ${clock(Date.now(), s.tz)} Uhr</p>` : ''}
    </section>`;
}

function render(el, ctx) {
  const p = ctx.dayPlan(ctx.today), next = ctx.dayPlan(ctx.addDay(ctx.today, 1));
  if (!p) { el.querySelector('.board-body').innerHTML = '<p class="board-note">Heute ist kein Reisetag.</p>'; return; }
  const { c, legs, aboard } = p;
  const n = c ? Math.round((Date.parse(ctx.today) - Date.parse(c.start)) / 86400000) : 0;
  const ports = legs.filter((s) => s.type === 'Hafen' || s.type === 'Passage').map((s) => ({ ...s, countryMeta: ctx.countries[s.country] }));
  const tomorrow = next?.legs.filter((s) => s.type === 'Hafen') || [];
  el.querySelector('.board-body').innerHTML = `
    <p class="board-ship">${c ? `${esc(c.ship)} · Tag ${n + 1} von ${c.nights + 1}` : ''} · ${fmtDay(ctx.today)}</p>
    ${ports.length ? ports.map((s) => portBlock(s, ctx.today)).join('') : `<section class="board-port"><h2>${c && n === 0 ? 'Einschiffung' : c && n === c.nights ? 'Ausschiffung' : 'Seetag'}</h2></section>`}
    ${aboard.length ? `<section class="board-list"><h3>Heute an Bord</h3><ul>${aboard.map((o) => `<li><b>${esc(o.name)}</b>${o.kind ? ` <small>${esc(o.kind)}</small>` : ''}${o.note ? ` – ${esc(o.note)}` : ''}</li>`).join('')}</ul></section>` : ''}
    ${tomorrow.length ? `<section class="board-list"><h3>Morgen</h3><ul>${tomorrow.map((s) => `<li><b>${esc(s.port)}</b>${s.arr ? ` <small>an ${esc(s.arr)}${s.dep ? ` · ab ${esc(s.dep)}` : ''}</small>` : ''}</li>`).join('')}</ul></section>` : ''}`;
}

export function openBoard(ctx) {
  let el = document.getElementById('board');
  if (!el) {
    el = document.createElement('div');
    el.id = 'board'; el.className = 'board'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Bord-Modus');
    el.innerHTML = `<div class="board-top"><span class="board-title">⚓ Bord-Modus</span>
        <span><button type="button" class="text-btn" data-board="wake" hidden>Bildschirm anlassen</button>
        <button type="button" class="icon-btn" data-board="close" aria-label="Schließen">✕</button></span></div><div class="board-body"></div>`;
    document.body.append(el);
    el.querySelector('[data-board="close"]').addEventListener('click', closeBoard);
    const wake = el.querySelector('[data-board="wake"]');
    if ('wakeLock' in navigator) {
      wake.hidden = false;
      wake.addEventListener('click', async () => {
        try {
          if (wakeLock) { await wakeLock.release(); wakeLock = null; wake.textContent = 'Bildschirm anlassen'; return; }
          wakeLock = await navigator.wakeLock.request('screen'); wake.textContent = 'Bildschirm bleibt an ✓';
          wakeLock.addEventListener('release', () => { wakeLock = null; wake.textContent = 'Bildschirm anlassen'; });
        } catch { wake.textContent = 'Nicht möglich'; }
      });
    }
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !el.hidden) closeBoard(); });
  }
  el.hidden = false;
  document.documentElement.classList.add('no-scroll');
  render(el, ctx);
  clearInterval(timer);
  timer = setInterval(() => render(el, ctx), 30000);
  el.querySelector('[data-board="close"]').focus();
}

export function closeBoard() {
  const el = document.getElementById('board');
  if (el) el.hidden = true;
  clearInterval(timer);
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  document.documentElement.classList.remove('no-scroll');
}
