// Häfen-Übersicht: Suche nach Hafen oder Land und Filter „angenehme Reisezeit im Monat“; blendet leere Kontinente aus
(() => {
  const q = document.getElementById('q');
  const m = document.getElementById('m');
  if (!q) return;
  const nohits = document.getElementById('nohits');
  const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const apply = () => {
    const t = norm(q.value.trim());
    const month = m ? m.value : '';
    let total = 0;
    document.querySelectorAll('.continent').forEach((sec) => {
      let n = 0;
      sec.querySelectorAll('.port-card').forEach((a) => {
        const hit = (!t || norm(a.textContent).includes(t)) && (!month || (a.dataset.good || '').split(' ').includes(month));
        a.hidden = !hit;
        if (hit) n++;
      });
      sec.hidden = !n;
      total += n;
    });
    if (nohits) nohits.hidden = total > 0;
  };
  q.addEventListener('input', apply);
  if (m) m.addEventListener('change', apply);
})();
