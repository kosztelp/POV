'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');

process.env.ADMIN_PASSWORD = 'teszt-jelszo';
process.env.SESSION_SECRET = 'teszt-titok';
process.env.ADMIN_PATH = 'titkos-szervezo';

const { createApp, detectImage } = require('../src/app');
const local = require('../src/storage/local');

// Minimális érvényes fejléc: JPEG "magic bytes" + kitöltés
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
const DEVICE = 'device-aaaaaaaa';

let base;
let server;
let cookie;
let tmp;

test.before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ek-test-'));
  const app = createApp(local.create(tmp));
  await new Promise((r) => (server = app.listen(0, '127.0.0.1', r)));
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => {
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

function upload(eventId, { device = DEVICE, clientId, body = JPEG, name = '' } = {}) {
  const form = new FormData();
  form.append('device', device);
  form.append('clientId', clientId);
  form.append('name', name);
  form.append('takenAt', String(Date.now()));
  form.append('photo', new Blob([body], { type: 'image/jpeg' }), 'photo.jpg');
  return fetch(`${base}/api/events/${eventId}/photos`, { method: 'POST', body: form });
}

const admin = (p, opts = {}) =>
  fetch(`${base}${p}`, {
    ...opts,
    headers: { cookie, 'content-type': 'application/json', ...(opts.headers || {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });

test('felismeri a képformátumokat', () => {
  assert.equal(detectImage(JPEG).mime, 'image/jpeg');
  assert.equal(detectImage(Buffer.from('hello world, not an image')), null);
});

test('a szervezői oldal csak a titkos címen érhető el', async () => {
  assert.equal((await fetch(`${base}/admin`)).status, 404);
  assert.equal((await fetch(`${base}/titkos-szervezo`)).status, 200);
  const me = await (await fetch(`${base}/api/admin/me`)).json();
  assert.equal(me.admin, false);
  assert.equal(me.adminPath, undefined, 'bejelentkezés nélkül nem árulja el a címet');
  const home = await (await fetch(`${base}/`)).text();
  assert.match(home, /href="\/belepes"/);
  const go = await fetch(`${base}/belepes`, { redirect: 'manual' });
  assert.equal(go.headers.get('location'), '/titkos-szervezo');
});

test('rossz jelszóval nem lehet belépni', async () => {
  const res = await fetch(`${base}/api/admin/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: 'rossz' }),
  });
  assert.equal(res.status, 401);
  assert.equal((await fetch(`${base}/api/admin/events`)).status, 401);
});

test('teljes folyamat: esemény, 10 kép limit, láthatóság, lezárás', async () => {
  const login = await fetch(`${base}/api/admin/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: 'teszt-jelszo' }),
  });
  assert.equal(login.status, 200);
  cookie = login.headers.get('set-cookie').split(';')[0];
  assert.equal((await (await admin('/api/admin/me')).json()).adminPath, '/titkos-szervezo');

  // Esemény létrehozása
  const created = await admin('/api/admin/events', {
    method: 'POST',
    body: { title: 'Anna & Péter esküvője', maxShots: 10, visibility: 'organizer' },
  });
  assert.equal(created.status, 201);
  const ev = await created.json();
  assert.match(ev.id, /^[A-Za-z0-9_-]{8}$/);
  assert.equal(ev.url, `${base}/e/${ev.id}`);

  // Automatikus csatlakozási kód
  assert.match(ev.code, /^[A-Z0-9]{6}$/);
  let join = await fetch(`${base}/api/join/${ev.code.toLowerCase()}`);
  assert.equal(join.status, 200);
  assert.equal((await join.json()).id, ev.id);

  // Saját kód, ékezettel és szóközzel beírva is működik
  let p = await admin(`/api/admin/events/${ev.id}`, { method: 'PATCH', body: { code: 'Anna 26' } });
  assert.equal((await p.json()).code, 'ANNA26');
  assert.equal((await (await fetch(`${base}/api/join/anna-26`)).json()).id, ev.id);
  assert.equal((await fetch(`${base}/api/join/NINCSILYEN`)).status, 404);

  // Foglalt kód másik eseménynél
  const other = await admin('/api/admin/events', { method: 'POST', body: { title: 'Másik', code: 'anna26' } });
  assert.equal(other.status, 409);
  const badCode = await admin(`/api/admin/events/${ev.id}`, { method: 'PATCH', body: { code: 'AB' } });
  assert.equal(badCode.status, 400);

  // Vendég lekéri
  let info = await (await fetch(`${base}/api/events/${ev.id}?device=${DEVICE}`)).json();
  assert.equal(info.remaining, 10);
  assert.equal(info.canViewGallery, false);

  // 10 kép feltöltése
  for (let i = 0; i < 10; i++) {
    const res = await upload(ev.id, { clientId: `client-${i}-xxxx`, name: 'Kati' });
    assert.equal(res.status, 201, `kép #${i}`);
    assert.equal((await res.json()).remaining, 9 - i);
  }
  // Ugyanaz a kép újra (pl. megszakadt válasz) – nem számít bele, nem hiba
  const dup = await upload(ev.id, { clientId: 'client-3-xxxx' });
  assert.equal(dup.status, 200);
  // 11. kép – elutasítva
  const over = await upload(ev.id, { clientId: 'client-10-xxxx' });
  assert.equal(over.status, 409);
  assert.equal((await over.json()).error, 'limit');

  // Másik eszköz még fotózhat
  assert.equal((await upload(ev.id, { device: 'device-bbbbbbbb', clientId: 'other-1-xxxx' })).status, 201);

  // Nem kép
  const bad = await upload(ev.id, { device: 'device-cccccccc', clientId: 'bad-1-xxxx', body: Buffer.from('nem kép, csak szöveg') });
  assert.equal(bad.status, 415);

  // Csak szervező: vendég nem látja, admin igen
  assert.equal((await fetch(`${base}/api/events/${ev.id}/photos`)).status, 403);
  const adminList = await (await admin(`/api/events/${ev.id}/photos`)).json();
  assert.equal(adminList.photos.length, 11);
  assert.equal(adminList.photos.at(-1).guestName, 'Kati');
  assert.equal((await admin(`/api/admin/events/${ev.id}`).then((r) => r.json())).photoCount, 11);

  // Láthatóság átállítása: vendégek is
  const patched = await admin(`/api/admin/events/${ev.id}`, { method: 'PATCH', body: { visibility: 'guests' } });
  assert.equal(patched.status, 200);
  const guestList = await (await fetch(`${base}/api/events/${ev.id}/photos`)).json();
  assert.equal(guestList.photos.length, 11);
  const img = await fetch(`${base}/api/events/${ev.id}/photos/${guestList.photos[0].id}`);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await img.arrayBuffer()), JPEG);

  // Lezárás után nem lehet feltölteni
  await admin(`/api/admin/events/${ev.id}`, { method: 'PATCH', body: { active: false } });
  assert.equal((await upload(ev.id, { device: 'device-dddddddd', clientId: 'late-1-xxxx' })).status, 403);

  // QR-kód
  const qr = await admin(`/api/admin/events/${ev.id}/qr.svg`);
  assert.equal(qr.status, 200);
  assert.match(await qr.text(), /<svg/);

  // Törlés
  assert.equal((await admin(`/api/admin/events/${ev.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await fetch(`${base}/api/events/${ev.id}`)).status, 404);
  assert.equal((await fetch(`${base}/api/admin/events/${ev.id}`, { method: 'DELETE' })).status, 401);

  // Ismeretlen esemény
  assert.equal((await fetch(`${base}/api/events/nincsilyen`)).status, 404);
});

test('e-mail bekérés, vendéglista és CSV-export', async () => {
  const created = await admin('/api/admin/events', {
    method: 'POST',
    body: { title: 'Lagzi', askName: true, askEmail: 'required' },
  });
  const ev = await created.json();
  assert.equal(ev.askEmail, 'required');
  const pub = await (await fetch(`${base}/api/events/${ev.id}`)).json();
  assert.equal(pub.askEmail, 'required');

  const guest = (body) =>
    fetch(`${base}/api/events/${ev.id}/guest`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  // Kötelező e-mail hiányzik / hibás
  assert.equal((await guest({ device: 'device-g1g1g1g1', name: 'Kati' })).status, 400);
  assert.equal((await (await guest({ device: 'device-g1g1g1g1', name: 'Kati', email: 'nem-email' })).json()).error, 'bad_email');
  // Rendben
  assert.equal((await guest({ device: 'device-g1g1g1g1', name: 'Kati', email: 'Kati@Example.com ' })).status, 200);
  assert.equal((await guest({ device: 'device-g2g2g2g2', name: '=HACK()', email: 'odon@example.com' })).status, 200);
  // Ugyanaz az eszköz új címmel: felülírja, nem duplikál
  await guest({ device: 'device-g1g1g1g1', name: 'Kati', email: 'kati.uj@example.com' });
  // Kép az első vendégtől
  assert.equal((await upload(ev.id, { device: 'device-g1g1g1g1', clientId: 'lagzi-1-xxxx' })).status, 201);

  // Vendég nem kérheti le a listát
  assert.equal((await fetch(`${base}/api/admin/events/${ev.id}/guests`)).status, 401);

  const list = await (await admin(`/api/admin/events/${ev.id}/guests`)).json();
  assert.equal(list.guests.length, 2);
  assert.deepEqual(list.emails, ['kati.uj@example.com', 'odon@example.com']);
  assert.equal(list.guests[0].photos, 1);

  const csv = await admin(`/api/admin/events/${ev.id}/guests.csv`);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.match(csv.headers.get('content-disposition'), /vendegek-Lagzi\.csv/);
  const raw = Buffer.from(await csv.arrayBuffer());
  assert.deepEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'BOM az Excel miatt');
  const text = raw.toString('utf8');
  assert.match(text, /"Név";"E-mail";"Képek száma";"Első belépés"/);
  assert.match(text, /"Kati";"kati\.uj@example\.com";"1";/);
  assert.match(text, /"'=HACK\(\)"/, 'képlet-injekció semlegesítve');

  // Opcionális módban üres e-mail is elfogadott
  await admin(`/api/admin/events/${ev.id}`, { method: 'PATCH', body: { askEmail: 'optional' } });
  assert.equal((await guest({ device: 'device-g3g3g3g3', name: 'Béla', email: '' })).status, 200);
  assert.equal((await admin(`/api/admin/events/${ev.id}`, { method: 'PATCH', body: { askEmail: 'mindig' } })).status, 400);
});

test('vendéglista szerkesztése az admin felületen', async () => {
  const ev = await (await admin('/api/admin/events', { method: 'POST', body: { title: 'Javítás', askEmail: 'optional' } })).json();
  await fetch(`${base}/api/events/${ev.id}/guest`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ device: 'device-e1e1e1e1', name: 'Kati', email: 'kati@gmial.com' }),
  });
  const list = async () => (await (await admin(`/api/admin/events/${ev.id}/guests`)).json()).guests;
  const [g] = await list();
  assert.ok(g.id);
  const url = `/api/admin/events/${ev.id}/guests/${g.id}`;

  // Vendég (bejelentkezés nélkül) nem szerkeszthet
  assert.equal((await fetch(`${base}${url}`, { method: 'DELETE' })).status, 401);

  // Elírt e-mail javítása
  assert.equal((await admin(url, { method: 'PATCH', body: { name: 'Kovács Kati', email: 'Kati@Gmail.com' } })).status, 200);
  let rows = await list();
  assert.equal(rows[0].name, 'Kovács Kati');
  assert.equal(rows[0].email, 'kati@gmail.com');
  // Hibás cím / üres sor / ismeretlen vendég
  assert.equal((await admin(url, { method: 'PATCH', body: { name: 'K', email: 'rossz' } })).status, 400);
  assert.equal((await admin(url, { method: 'PATCH', body: { name: '', email: '' } })).status, 400);
  assert.equal((await admin(`/api/admin/events/${ev.id}/guests/nincs-ilyen-1`, { method: 'PATCH', body: { name: 'X' } })).status, 404);

  // Kézi hozzáadás
  assert.equal((await admin(`/api/admin/events/${ev.id}/guests`, { method: 'POST', body: { name: 'Nagyi', email: 'nagyi@example.com' } })).status, 200);
  rows = await list();
  assert.equal(rows.length, 2);
  assert.equal(rows[1].manual, true);
  const csv = await (await admin(`/api/admin/events/${ev.id}/guests.csv`)).text();
  assert.match(csv, /"Nagyi";"nagyi@example\.com"/);

  // Törlés
  assert.equal((await admin(url, { method: 'DELETE' })).status, 200);
  rows = await list();
  assert.deepEqual(rows.map((r) => r.name), ['Nagyi']);
});

test('előnézet beállítása', async () => {
  const ev = await (await admin('/api/admin/events', { method: 'POST', body: { title: 'Előnézet' } })).json();
  assert.equal(ev.preview, true, 'alapból be van kapcsolva');
  const pub = async () => (await (await fetch(`${base}/api/events/${ev.id}`)).json()).preview;
  assert.equal(await pub(), true);
  await admin(`/api/admin/events/${ev.id}`, { method: 'PATCH', body: { preview: false } });
  assert.equal(await pub(), false);
  // Más beállítás módosítása nem kapcsolja vissza
  await admin(`/api/admin/events/${ev.id}`, { method: 'PATCH', body: { maxShots: 5 } });
  assert.equal(await pub(), false);
});

test('a vendég módosíthatja a saját adatait', async () => {
  const ev = await (await admin('/api/admin/events', { method: 'POST', body: { title: 'Saját', askName: true, askEmail: 'optional' } })).json();
  const dev = 'device-s1s1s1s1';
  const guest = (body) => fetch(`${base}/api/events/${ev.id}/guest`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device: dev, ...body }),
  });
  const mine = async (d = dev) => (await (await fetch(`${base}/api/events/${ev.id}?device=${d}`)).json()).guest;
  assert.equal(await mine(), null);
  await guest({ name: 'Kati', email: 'kati@gmial.com' });
  assert.deepEqual(await mine(), { name: 'Kati', email: 'kati@gmial.com' });
  // javítás
  await guest({ name: 'Kovács Kati', email: 'kati@gmail.com' });
  assert.deepEqual(await mine(), { name: 'Kovács Kati', email: 'kati@gmail.com' });
  // a cím törölhető
  await guest({ name: 'Kovács Kati', email: '' });
  assert.deepEqual(await mine(), { name: 'Kovács Kati', email: '' });
  // más eszköz nem látja
  assert.equal(await mine('device-masik00'), null);
  const rows = (await (await admin(`/api/admin/events/${ev.id}/guests`)).json()).guests;
  assert.equal(rows.length, 1);
});

test('saját kép törlése a galériából', async () => {
  const ev = await (await admin('/api/admin/events', { method: 'POST', body: { title: 'Törlés', maxShots: 2 } })).json();
  const A = 'device-aaaa1111';
  const B = 'device-bbbb2222';
  assert.equal((await upload(ev.id, { device: A, clientId: 'del-a-1-xxxx' })).status, 201);
  assert.equal((await upload(ev.id, { device: A, clientId: 'del-a-2-xxxx' })).status, 201);
  assert.equal((await upload(ev.id, { device: B, clientId: 'del-b-1-xxxx' })).status, 201);
  // elfogyott A kerete
  assert.equal((await (await fetch(`${base}/api/events/${ev.id}?device=${A}`)).json()).remaining, 0);

  // privát esemény: eszköz nélkül tilos, eszközzel csak a saját képek; eszközazonosító nem szivárog
  assert.equal((await fetch(`${base}/api/events/${ev.id}/photos`)).status, 403);
  const mine = await (await fetch(`${base}/api/events/${ev.id}/photos?device=${A}`)).json();
  assert.equal(mine.scope, 'mine');
  assert.equal(mine.photos.length, 2);
  assert.ok(mine.photos.every((p) => p.mine && p.canDelete && !('deviceId' in p)));
  const bList = await (await fetch(`${base}/api/events/${ev.id}/photos?device=${B}`)).json();
  const bPhoto = bList.photos[0].id;
  // saját képét megnézheti, másét nem
  assert.equal((await fetch(`${base}/api/events/${ev.id}/photos/${mine.photos[0].id}?device=${A}`)).status, 200);
  assert.equal((await fetch(`${base}/api/events/${ev.id}/photos/${bPhoto}?device=${A}`)).status, 403);

  const del = (id, device) => fetch(`${base}/api/events/${ev.id}/photos/${id}`, {
    method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device }),
  });
  // más képét nem törölheti
  assert.equal((await del(bPhoto, A)).status, 403);
  assert.equal((await del(bPhoto, '')).status, 403);
  // a sajátját igen, és a helye felszabadul
  const r = await del(mine.photos[0].id, A);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).remaining, 1);
  assert.equal((await upload(ev.id, { device: A, clientId: 'del-a-3-xxxx' })).status, 201);
  assert.equal((await del(mine.photos[0].id, A)).status, 404);

  // nyilvános galéria: mindenki képe látszik, de csak a saját törölhető
  await admin(`/api/admin/events/${ev.id}`, { method: 'PATCH', body: { visibility: 'guests' } });
  const all = await (await fetch(`${base}/api/events/${ev.id}/photos?device=${A}`)).json();
  assert.equal(all.scope, 'all');
  assert.equal(all.photos.length, 3);
  assert.equal(all.photos.filter((p) => p.canDelete).length, 2);
  assert.ok(all.photos.every((p) => !('deviceId' in p)));

  // a szervező sem törölheti más képét (bejelentkezve sem)
  assert.equal((await admin(`/api/events/${ev.id}/photos/${bPhoto}`, { method: 'DELETE', body: {} })).status, 403);
  assert.equal((await admin(`/api/events/${ev.id}/photos/${bPhoto}`, { method: 'DELETE', body: { device: A } })).status, 403);
  const adminView = await (await admin(`/api/events/${ev.id}/photos?device=${A}`)).json();
  assert.equal(adminView.photos.filter((p) => p.canDelete).length, 2, 'szervezőként is csak a saját képeinél van törlés');
  assert.equal((await (await admin(`/api/events/${ev.id}/photos`)).json()).photos.length, 3);
});

test('a böngésző nem használ elavult fájlokat', async () => {
  for (const u of ['/static/camera.js', '/static/admin.js', '/']) {
    const r = await fetch(`${base}${u}`);
    assert.equal(r.headers.get('cache-control'), 'no-cache', u);
  }
});

test('hibás beállítások elutasítása', async () => {
  const res = await admin('/api/admin/events', { method: 'POST', body: { title: '', maxShots: 0 } });
  assert.equal(res.status, 400);
});
