// Jahresrückblick: pro Jahr Reisen, Nächte, Seemeilen, neue Häfen und Länder, Besonderheiten und ein paar Fotos.
import { esc, fmt } from './charts.js';
import { photoURL } from './trip.js';
import { flagEmoji } from './diary.js';

const plural = (n, one, many) => `${fmt.format(n)} ${n === 1 ? one : many}`;
const yearOf = (d) => +d.slice(0, 4);

export function renderReview({ el, data, today, onOpenTrip }) {
  if (!el) return;
  const past = data.cruises.filter((c) => c.end < today);
  const years = [...new Set(past.map((c) => yearOf(c.start)))].sort((a, b) => b - a);
  if (!years.length) { el.hidden = true; return; }
  let sel = years[0];

  const draw = () => {
    const trips = past.filter((c) => yearOf(c.start) === sel);
    const sum = (f) => trips.reduce((a, c) => a + (f(c) || 0), 0);
    const ports = new Set(trips.flatMap((c) => c.portNames));
    const newPorts = [...new Set(trips.flatMap((c) => c.newPorts))];
    const newCountries = [...new Set(trips.flatMap((c) => c.newCountries))];
    const ships = [...new Set(trips.map((c) => c.ship))];
    const special = [
      trips.some((c) => c.cross.equator) && 'Äquator überquert',
      trips.some((c) => c.cross.dateline) && 'Datumsgrenze überquert',
      trips.some((c) => c.cross.arctic) && 'Polarkreis überquert',
      sum((c) => c.firstCalls.length) && plural(sum((c) => c.firstCalls.length), 'Erstanlauf', 'Erstanläufe'),
    ].filter(Boolean);
    // Fotos: gleichmäßig über das Jahr verteilt, höchstens 8
    const photos = trips.flatMap((c) => c.photos);
    const pick = photos.length <= 8 ? photos : Array.from({ length: 8 }, (_, i) => photos[Math.floor((i * photos.length) / 8)]);
    const kpis = [
      [plural(trips.length, 'Reise', 'Reisen'), plural(sum((c) => c.nights), 'Nacht', 'Nächte')],
      [`${fmt.format(Math.round(sum((c) => c.nm)))} sm`, 'Seemeilen (grob)'],
      [plural(ports.size, 'Hafen', 'Häfen'), newPorts.length ? `${fmt.format(newPorts.length)} zum ersten Mal` : 'alle schon bekannt'],
      [plural(new Set(trips.flatMap((c) => c.countryNames)).size, 'Land', 'Länder'), newCountries.length ? `${fmt.format(newCountries.length)} neu` : 'keins neu'],
      [plural(ships.length, 'Schiff', 'Schiffe'), plural(sum((c) => c.seaDays), 'Seetag', 'Seetage')],
    ];
    el.innerHTML = `<div class="card-head"><div><h2>Jahresrückblick</h2><p class="card-sub">Was ein Reisejahr ausgemacht hat</p></div></div>
      <div class="review-years" role="tablist" aria-label="Jahr wählen">${years.map((y) => `<button type="button" role="tab" class="chip${y === sel ? ' on' : ''}" aria-selected="${y === sel}" data-year="${y}">${y}</button>`).join('')}</div>
      <div class="review-kpis">${kpis.map(([v, l]) => `<div><b>${v}</b><span>${l}</span></div>`).join('')}</div>
      ${newCountries.length ? `<p class="review-line"><b>Neue Länder:</b> ${newCountries.map((n) => `${flagEmoji((data.countries[n] || {}).a2 || '')} ${esc(n)}`).join(' · ')}</p>` : ''}
      ${special.length ? `<p class="review-line"><b>Besonderes:</b> ${special.map(esc).join(' · ')}</p>` : ''}
      <div class="review-trips">${trips.map((c) => `<button type="button" class="review-trip" data-trip="${c.id}"><b>${esc(c.ship)}</b><span>${esc(c.route)}</span>
        <small>${c.start.slice(8, 10)}.${c.start.slice(5, 7)}. · ${plural(c.nights, 'Nacht', 'Nächte')} · ${plural(c.portNames.length, 'Hafen', 'Häfen')}</small></button>`).join('')}</div>
      ${pick.length ? `<div class="review-photos">${pick.map((p) => `<img data-photo="${esc(p.t)}" alt="">`).join('')}</div>` : ''}`;
    el.querySelectorAll('[data-year]').forEach((b) => b.addEventListener('click', () => { sel = +b.dataset.year; draw(); }));
    el.querySelectorAll('[data-trip]').forEach((b) => b.addEventListener('click', () => onOpenTrip(+b.dataset.trip)));
    el.querySelectorAll('img[data-photo]').forEach((img) => photoURL(img.dataset.photo).then((u) => { img.src = u; img.classList.add('ready'); }).catch(() => img.remove()));
  };
  draw();
  el.hidden = false;
}
