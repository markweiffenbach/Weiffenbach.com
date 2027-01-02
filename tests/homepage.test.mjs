// Prüft die Homepage mit frei erfundenen Reisen (kein Netz, keine Secrets): node --test tests/*.test.mjs
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CSP } from '../scripts/public.mjs';
import { stripImageMeta } from '../scripts/photos.mjs';
import { decrypt, deriveKey } from '../site/assets/js/crypto.js';
import { buildIcs } from '../site/assets/js/ics.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PRIVATE_PW = 'nur ein Testpasswort', FRIENDS_PW = 'Freunde im Test';
const SECRETS = ['Mitreisender-Geheim', 'Kabine-Geheim', 'Bemerkung-Geheim', 'Album-Geheim', 'Tagebuch-Geheim', 'Hotel-Geheim', 'Show-Geheim', 'Plan-Geheim'];
const seed = {
  cruises: [
    { start: '2020-01-10', ende: '2020-01-12', schiff: 'Teststern', reederei: 'Testreederei', route: 'Testroute', gebiet: 'Mittelmeer', notiz: 'Bemerkung-Geheim',
      mitreisende: 'Mitreisender-Geheim', kabine: 'Kabine-Geheim', album: 'https://photos.app.goo.gl/Album-Geheim', reiseplan: 'https://docs.google.com/spreadsheets/d/Plan-Geheim' },
    { start: '2098-05-01', ende: '2098-05-03', schiff: 'Zukunftsschiff', reederei: 'Testreederei', route: 'Zukunftsroute', gebiet: 'Karibik' },
  ],
  stops: [
    { datum: '2020-01-10', hafen: 'Alt <b>Hafen</b>', land: 'Italien', typ: 'Hafen', lat: 44.4, lng: 8.9 },
    { datum: '2020-01-12', hafen: 'Zweithafen', land: 'Spanien', typ: 'Hafen', lat: 41.4, lng: 2.2 },
    { datum: '2098-05-01', hafen: 'Zukunftshafen', land: 'Jamaika', typ: 'Hafen', lat: 18.5, lng: -77.9 },
  ],
  ships: [{ Schiff: 'Teststern', Indienststellung: '2010', BRZ: '1000', 'Länge (m)': '100', Passagiere: '100' }],
  missed: [{ datum: '2020-01-11', hafen: 'Ausfallhafen', land: 'Fantasieland', grund: 'Testgrund', lat: 43.3, lng: 5.4, ersatz: 'Falschhafen' }],
  diary: [
    { datum: '2020-01-10', hafen: 'Alt <b>Hafen</b>', titel: 'Tagebuch-Geheim', text: 'Tagebuch-Geheim' },
    { datum: '2020-01-12', hafen: 'Zweithafen', titel: 'Öffentlicher Tipp', text: 'Freigegeben', tipps: 'Freigegebener Tipp', oeffentlich: 'ja' },
  ],
  travel: [{ datum: '2020-01-09', art: 'Hotel', von: 'Hotel-Geheim', anbieter: 'Hotel-Geheim' }],
  onboard: [{ datum: '2020-01-11', art: 'Show', name: 'Show-Geheim' }],
};

let dir, out, pages, log;
before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'homepage-'));
  out = path.join(dir, 'site');
  await writeFile(path.join(dir, 'seed.json'), JSON.stringify(seed));
  const env = { ...process.env, SITE_PASSWORD: PRIVATE_PW, FRIENDS_PASSWORD: FRIENDS_PW };
  for (const k of ['SHEET_PUBLISH_URL', 'GDRIVE_SERVICE_ACCOUNT', 'PHOTO_FOLDER_ID']) delete env[k];
  const run = spawnSync(process.execPath, ['--import', pathToFileURL(path.join(ROOT, 'tests/no-net.mjs')).href, path.join(ROOT, 'scripts/build-data.mjs'),
    '--out', out, '--from-json', path.join(dir, 'seed.json'), '--photo-cache', path.join(dir, 'cache')], { cwd: ROOT, env, encoding: 'utf8' });
  log = run.stdout + run.stderr;
  assert.equal(run.status, 0, log);
  const names = (await readdir(out, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));
  pages = await Promise.all(names.filter((n) => /\.(html|json|xml|js|txt)$/.test(n)).map(async (n) => [path.relative(out, n), await readFile(n, 'utf8')]));
});
after(() => rm(dir, { recursive: true, force: true }));

const open = async (name, pw) => {
  const blob = JSON.parse(await readFile(path.join(out, 'data', name), 'utf8'));
  return decrypt(blob, await deriveKey(pw, blob.iterations));
};

test('öffentliche Dateien enthalten nichts Privates und keine geplanten Reisen', () => {
  assert.ok(pages.some(([n]) => n.startsWith('hafen')), 'Hafenseiten wurden gebaut');
  for (const [name, text] of pages) {
    for (const s of [...SECRETS, 'Zukunftshafen', 'Zukunftsschiff', 'Zukunftsroute']) assert.ok(!text.includes(s), `„${s}“ steht in ${name}`);
  }
  assert.ok(pages.some(([, t]) => t.includes('Freigegebener Tipp')), 'freigegebene Tipps erscheinen');
});

test('Build-Ausgabe nennt Zeilen statt Inhalte', () => {
  const names = [...seed.cruises.flatMap((c) => [c.schiff, c.route]), ...seed.stops.map((s) => s.hafen), 'Ausfallhafen', 'Fantasieland', 'Falschhafen'];
  for (const s of [...SECRETS, ...names, PRIVATE_PW, FRIENDS_PW]) assert.ok(!log.includes(s), `„${s}“ steht in der Ausgabe`);
  assert.ok(!/\d+ (Reisen|Stopps|Tage|Anreise)/.test(log), 'nur allgemeine Meldungen');
  assert.match(log, /Kreuzfahrten, Zeile 3: Schiff fehlt/);
  assert.match(log, /Ausgefallen, Zeile 2: Land unbekannt/);
  assert.match(log, /Ausgefallen, Zeile 2: Ersatzhafen/);
});

test('Angaben aus dem Sheet werden auf den Seiten maskiert', () => {
  for (const [name, text] of pages) if (name.endsWith('.html')) assert.ok(!text.includes('<b>Hafen</b>'), name);
});

test('privater Bereich: im Browser mit dem richtigen Passwort lesbar, sonst nicht', async () => {
  const data = await open('data.enc.json', ` ${PRIVATE_PW}\n`);
  assert.equal(data.role, 'private');
  assert.equal(data.cruises.length, 2);
  assert.equal(data.cruises[0].companions, 'Mitreisender-Geheim');
  await assert.rejects(open('data.enc.json', FRIENDS_PW));
});

test('Bereich Freunde: nur vergangene Reisen, ohne private Angaben', async () => {
  const text = JSON.stringify(await open('friends.enc.json', FRIENDS_PW));
  assert.ok(text.includes('Teststern'));
  for (const s of [...SECRETS, 'Zukunftshafen', 'Zukunftsschiff']) assert.ok(!text.includes(s), s);
  await assert.rejects(open('friends.enc.json', PRIVATE_PW));
});

test('Content-Security-Policy: auf jeder Seite gleich, keine Inline-Skripte', async () => {
  const index = await readFile(path.join(ROOT, 'site/index.html'), 'utf8');
  assert.ok(index.includes(`content="${CSP}"`), 'site/index.html und scripts/public.mjs stimmen überein');
  for (const [name, html] of [['index.html (Vorlage)', index], ...pages.filter(([n]) => n.endsWith('.html'))]) {
    if (/<html/.test(html)) assert.ok(html.includes(`content="${CSP}"`), `CSP fehlt in ${name}`);
    assert.doesNotMatch(html, /<[a-z][^>]*\son[a-z]+\s*=/i, `Inline-Ereignis in ${name}`);
    assert.doesNotMatch(html, /href="javascript:/i, name);
    for (const [, attrs] of html.matchAll(/<script\b([^>]*)>/g)) {
      assert.ok(/\bsrc="(?!https?:|\/\/)/.test(attrs) || /type="application\/(ld\+)?json"/.test(attrs), `Skript in ${name}: ${attrs}`);
    }
  }
});

test('Fotos: Metadaten (GPS, Kamera) werden entfernt, Unlesbares wird nicht veröffentlicht', () => {
  const seg = (m, body) => { const b = Buffer.from(body); const h = Buffer.from([0xff, m, 0, 0]); h.writeUInt16BE(b.length + 2, 2); return Buffer.concat([h, b]); };
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe0, 'JFIF'), seg(0xe1, 'Exif GPS-Geheim'), seg(0xfe, 'Kommentar-Geheim'), Buffer.from([0xff, 0xda, 1, 2, 3, 0xff, 0xd9])]);
  const res = stripImageMeta(jpg);
  assert.equal(res.ext, 'jpg');
  assert.ok(!res.bytes.toString('latin1').includes('Geheim'));
  assert.ok(res.bytes.toString('latin1').includes('JFIF'));
  assert.equal(stripImageMeta(Buffer.from('kein Bild')), null);
});

test('Kalender-Export: Zeitzone, Maskierung und Zeilenlänge', () => {
  const ics = buildIcs({ start: '2098-05-01', end: '2098-05-03', ship: 'Teststern', route: 'A, B; C – eine sehr lange Beschreibung der Route mit vielen Umlauten äöü äöü äöü',
    legs: [{ type: 'Hafen', d: '2098-05-01', port: 'Testhafen', country: 'Jamaika', arr: '08:00', dep: '17:00', tz: -5, lat: 18.5, lng: -77.9 }] });
  assert.match(ics, /DTSTART:20980501T130000Z/);
  assert.match(ics, /A\\, B\\; C/);
  for (const line of ics.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, line);
});
