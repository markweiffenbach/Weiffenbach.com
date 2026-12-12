// Offline-Zwischenspeicher für unterwegs (z. B. an Bord ohne Internet).
// Seite, Daten, Skripte und Stile: erst Netz (mit kurzer Wartezeit), sonst die gespeicherte Fassung –
// so passen sie nach einem Update immer zusammen. Fotos, Landkarte, Bibliotheken und das Hintergrundfoto:
// sofort aus dem Speicher, im Hintergrund aktualisieren.
// Alles Gespeicherte ist dieselbe öffentliche bzw. verschlüsselte Fassung, die auch der Server ausliefert.
const CACHE = 'wb-offline-v6';
const SHELL = [
  './', 'index.html', 'data/data.enc.json', 'data/friends.enc.json',
  'assets/css/site.css', 'assets/vendor/leaflet/leaflet.css', 'assets/vendor/leaflet/leaflet.js', 'assets/vendor/topojson-client.min.js',
  'assets/geo/countries-50m.json',
  'assets/js/app.js', 'assets/js/archive.js', 'assets/js/charts.js', 'assets/js/crypto.js', 'assets/js/diary.js',
  'assets/js/map.js', 'assets/js/seas.js', 'assets/js/ships.js', 'assets/js/trip.js', 'assets/js/pack.js', 'assets/js/review.js', 'assets/js/board.js', 'assets/js/ics.js',
  'assets/js/public-map.js', 'assets/js/public-anim.js', 'manifest.webmanifest', 'assets/img/icon-192.png',
];
const FRESH = /\/(index\.html)?$|\/data\/[a-z]+\.enc\.json$|\/assets\/(js|css)\//;

self.addEventListener('install', (ev) => {
  ev.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (ev) => {
  ev.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// Erst Netz, nach 5 s die gespeicherte Fassung. Die Netzanfrage läuft danach weiter und aktualisiert den Speicher
// trotzdem – sonst bliebe die Seite bei langsamem Internet (an Bord) dauerhaft auf dem alten Stand.
// Kommt so eine verspätete neue Fassung an, bekommt die Seite Bescheid und bietet „Neu laden“ an.
async function networkFirst(req, ev) {
  const cache = await caches.open(CACHE);
  let late = false;
  const net = fetch(req).then(async (res) => {
    if (res.ok) {
      await cache.put(req, res.clone());
      if (late) (await self.clients.matchAll({ type: 'window' })).forEach((c) => c.postMessage({ type: 'wb-updated' }));
    }
    return res;
  });
  ev.waitUntil(net.catch(() => {}));
  try {
    return await Promise.race([net.then((r) => r.clone()), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 5000))]);
  } catch {
    late = true;
    return (await cache.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' && (await cache.match('index.html'))) || net.catch(() => Response.error());
  }
}

async function cacheFirst(req, ev) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  const update = fetch(req).then((res) => { if (res.ok || res.type === 'opaque') cache.put(req, res.clone()); return res; });
  if (hit) { ev.waitUntil(update.catch(() => {})); return hit; }
  return update;
}

self.addEventListener('fetch', (ev) => {
  const req = ev.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const same = url.origin === location.origin;
  if (same && (req.mode === 'navigate' || FRESH.test(url.pathname))) { ev.respondWith(networkFirst(req, ev)); return; }
  // eigene Dateien (Fotos, Landkarte, Bibliotheken, Hintergrundfoto)
  if (same) ev.respondWith(cacheFirst(req, ev));
});
