// Packliste für geplante Reisen: Vorlage einmal anpassen, Häkchen je Reise.
// Gespeichert nur auf diesem Gerät (localStorage) – nichts davon geht an den Server.
import { esc } from './charts.js';

const TEMPLATE_KEY = 'wb-pack-template';
const DEFAULT = `# Dokumente
Reisepass / Personalausweis
Reiseunterlagen, Bordkarten, Flugtickets
Auslandskrankenversicherung (Karte)
Kreditkarten
Visa / Einreiseformulare
# Technik
Handy und Ladekabel
Powerbank
Kopfhörer
Kamera und Speicherkarte
Mehrfachsteckdose ohne Überspannungsschutz
# Kleidung
Badesachen
Abendgarderobe
Regenjacke
Bequeme Schuhe für Landgänge
Sonnenhut / Kappe
# Bad & Gesundheit
Sonnencreme
Medikamente
Reisetabletten
Mückenschutz
# Sonstiges
Tagesrucksack
Trinkflasche
Magnethaken für die Kabine
Wäscheklammern`;

const store = {
  get(k, fallback) { try { const v = localStorage.getItem(k); return v == null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* privates Fenster o. Ä.: dann eben ohne Speichern */ } },
};
const tripKey = (c) => `wb-pack-${c.start}-${c.ship}`;

// Vorlage in Gruppen zerlegen; dazu automatische Punkte aus den Ländern der Reise (Steckdosen, Währungen)
function groups(c, countries) {
  const text = store.get(TEMPLATE_KEY, DEFAULT);
  const out = [];
  let cur = { title: 'Allgemein', items: [] };
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    if (line.startsWith('#')) { if (cur.items.length) out.push(cur); cur = { title: line.replace(/^#+\s*/, '') || 'Allgemein', items: [] }; } else cur.items.push(line);
  }
  if (cur.items.length) out.push(cur);
  const metas = c.countryNames.map((n) => countries[n]).filter(Boolean);
  const plugs = [...new Set(metas.flatMap((m) => (m.plug || '').split(/,\s*/)).filter(Boolean))].filter((p) => !['C', 'F'].includes(p)).sort();
  const curs = [...new Set(metas.map((m) => m.cur).filter(Boolean))].filter((x) => x !== 'EUR').sort();
  const auto = [
    plugs.length && `Reisestecker für Steckdosen Typ ${plugs.join(', ')}`,
    curs.length && `Etwas Bargeld: ${curs.join(', ')}`,
  ].filter(Boolean);
  if (auto.length) out.unshift({ title: 'Für diese Reise', items: auto, auto: true });
  return out;
}

export function packHtml(c, countries) {
  const done = new Set(store.get(tripKey(c), []));
  const gs = groups(c, countries);
  const all = gs.flatMap((g) => g.items);
  const n = all.filter((i) => done.has(i)).length;
  return `<section class="tp-extra packlist" data-pack>
    <h3>Packliste <small class="pack-count">· ${n} von ${all.length} eingepackt</small></h3>
    <div class="pack-groups">${gs.map((g) => `<fieldset class="pack-group"><legend>${esc(g.title)}${g.auto ? ' <small>(aus den Ländern der Reise)</small>' : ''}</legend>
      ${g.items.map((i) => `<label class="pack-item"><input type="checkbox" value="${esc(i)}"${done.has(i) ? ' checked' : ''}> <span>${esc(i)}</span></label>`).join('')}</fieldset>`).join('')}</div>
    <p class="pack-actions">
      <button class="text-btn" type="button" data-pack-act="edit">Liste bearbeiten</button>
      <button class="text-btn" type="button" data-pack-act="clear">Häkchen zurücksetzen</button>
      <small class="muted">Nur auf diesem Gerät gespeichert.</small></p>
    <div class="pack-editor" hidden>
      <p class="muted">Eine Sache pro Zeile; Überschriften mit # beginnen. Die Vorlage gilt für alle Reisen.</p>
      <textarea rows="14" spellcheck="false"></textarea>
      <p class="pack-actions"><button class="text-btn" type="button" data-pack-act="save">Speichern</button>
        <button class="text-btn" type="button" data-pack-act="cancel">Abbrechen</button>
        <button class="text-btn" type="button" data-pack-act="reset">Standardliste wiederherstellen</button></p>
    </div>
  </section>`;
}

export function bindPack(root, c, countries) {
  const sec = root.querySelector('[data-pack]');
  if (!sec) return;
  const rerender = () => { sec.outerHTML = packHtml(c, countries); bindPack(root, c, countries); };
  const count = () => {
    const boxes = [...sec.querySelectorAll('.pack-item input')];
    sec.querySelector('.pack-count').textContent = `· ${boxes.filter((b) => b.checked).length} von ${boxes.length} eingepackt`;
  };
  sec.querySelectorAll('.pack-item input').forEach((b) => b.addEventListener('change', () => {
    store.set(tripKey(c), [...sec.querySelectorAll('.pack-item input:checked')].map((x) => x.value));
    count();
  }));
  const editor = sec.querySelector('.pack-editor'), ta = editor.querySelector('textarea');
  sec.querySelectorAll('[data-pack-act]').forEach((btn) => btn.addEventListener('click', () => {
    const a = btn.dataset.packAct;
    if (a === 'edit') { ta.value = store.get(TEMPLATE_KEY, DEFAULT); editor.hidden = false; ta.focus(); }
    if (a === 'cancel') editor.hidden = true;
    if (a === 'save') { store.set(TEMPLATE_KEY, ta.value); rerender(); }
    if (a === 'reset') { ta.value = DEFAULT; }
    if (a === 'clear' && confirm('Alle Häkchen dieser Reise entfernen?')) { store.set(tripKey(c), []); rerender(); }
  }));
}
