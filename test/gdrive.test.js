'use strict';

/*
 * A Google Drive adapter tesztje egy memóriában futó, leegyszerűsített
 * "hamis Drive"-val. Ez a kérések felépítését (keresés, multipart feltöltés,
 * letöltés) ellenőrzi – azt NEM bizonyítja, hogy a valódi Google API
 * pontosan így válaszol.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const gdrive = require('../src/storage/gdrive');

function fakeDrive() {
  const files = new Map();
  let n = 0;
  const calls = [];

  function matches(f, qs) {
    const parent = qs.match(/'([^']+)' in parents/);
    if (parent && !(f.parents || []).includes(parent[1])) return false;
    const mime = qs.match(/mimeType='([^']+)'/);
    if (mime && f.mimeType !== mime[1]) return false;
    const contains = qs.match(/mimeType contains '([^']+)'/);
    if (contains && !f.mimeType.includes(contains[1])) return false;
    const prop = qs.match(/key='(\w+)' and value='([^']+)'/);
    if (prop && (f.appProperties || {})[prop[1]] !== prop[2]) return false;
    return !f.trashed;
  }

  const json = (data, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

  async function handler(url, opts = {}) {
    const u = new URL(url);
    const method = opts.method || 'GET';
    calls.push(`${method} ${u.pathname}`);
    if (u.host === 'oauth2.googleapis.com') return json({ access_token: 'tok', expires_in: 3600 });
    assert.equal(opts.headers.authorization, 'Bearer tok');

    if (u.pathname === '/drive/v3/files' && method === 'GET') {
      const list = [...files.values()].filter((f) => matches(f, u.searchParams.get('q')));
      return json({ files: list });
    }
    if (u.pathname === '/drive/v3/files' && method === 'POST') {
      const meta = JSON.parse(opts.body);
      const f = { id: `f${++n}`, webViewLink: `https://drive.example/f${n}`, ...meta };
      files.set(f.id, f);
      return json(f);
    }
    const up = u.pathname.match(/^\/upload\/drive\/v3\/files\/([^/]+)$/);
    if (up && method === 'PATCH') {
      assert.equal(u.searchParams.get('uploadType'), 'media');
      const f = files.get(decodeURIComponent(up[1]));
      if (!f) return json({ error: 'notFound' }, 404);
      f.media = Buffer.from(opts.body);
      return json({ id: f.id });
    }
    if (u.pathname === '/upload/drive/v3/files') {
      assert.equal(u.searchParams.get('uploadType'), 'multipart');
      const boundary = opts.headers['content-type'].match(/boundary=(\S+)/)[1];
      const body = opts.body;
      const text = body.toString('latin1');
      const parts = text.split(`--${boundary}`);
      assert.equal(parts.at(-1).trim(), '--', 'záró boundary');
      const meta = JSON.parse(Buffer.from(parts[1].split('\r\n\r\n')[1].trimEnd(), 'latin1').toString('utf8'));
      const mediaStart = text.indexOf('\r\n\r\n', text.indexOf(`--${boundary}`, 10)) + 4;
      const mediaEnd = text.lastIndexOf(`\r\n--${boundary}--`);
      const f = { id: `f${++n}`, ...meta, media: body.subarray(mediaStart, mediaEnd), createdTime: new Date().toISOString() };
      files.set(f.id, f);
      return json({ id: f.id });
    }
    const m = u.pathname.match(/^\/drive\/v3\/files\/([^/]+)$/);
    if (m) {
      const f = files.get(decodeURIComponent(m[1]));
      if (!f) return json({ error: 'notFound' }, 404);
      if (method === 'PATCH') {
        const { appProperties, ...rest } = JSON.parse(opts.body);
        Object.assign(f, rest);
        if (appProperties) {
          f.appProperties = { ...(f.appProperties || {}) };
          for (const [k, v] of Object.entries(appProperties)) {
            if (v === null) delete f.appProperties[k];
            else f.appProperties[k] = v;
          }
        }
        return json(f);
      }
      if (u.searchParams.get('alt') === 'media') {
        return new Response(f.media, { headers: { 'content-type': f.mimeType } });
      }
      return json(f);
    }
    throw new Error(`váratlan kérés: ${method} ${url}`);
  }

  return { files, calls, handler };
}

test('Google Drive adapter – hamis Drive-val', async () => {
  const drive = fakeDrive();
  const realFetch = global.fetch;
  global.fetch = drive.handler;
  try {
    const s = gdrive.create({ clientId: 'c', clientSecret: 's', refreshToken: 'r', rootFolderName: 'Eseménykamera' });

    const ev = await s.createEvent({
      id: 'evt12345', title: 'Anna & Péter', maxShots: 10, visibility: 'organizer',
      active: true, askName: true, createdAt: '2026-12-02T10:00:00Z',
    });
    assert.equal(ev.title, 'Anna & Péter');
    assert.equal(ev.askName, true);
    assert.ok(ev.storageUrl);

    // A gyökérmappát csak egyszer hozza létre
    await s.createEvent({ id: 'evt99999', title: 'Másik', maxShots: 5, visibility: 'guests', active: true, askName: false, createdAt: '2026-12-01T10:00:00Z' });
    const roots = [...drive.files.values()].filter((f) => f.appProperties && f.appProperties.ekRoot);
    assert.equal(roots.length, 1);

    assert.equal((await s.listEvents()).length, 2);
    assert.equal((await s.getEvent('evt12345')).maxShots, 10);
    assert.equal(await s.getEvent('nincsilyen'), null);

    assert.equal(await s.findEventByCode('ANNA26'), null);
    await s.updateEvent('evt12345', { code: 'ANNA26' });
    assert.equal((await s.findEventByCode('ANNA26')).id, 'evt12345');

    const updated = await s.updateEvent('evt12345', { visibility: 'guests', title: 'Új név' });
    assert.equal(updated.code, 'ANNA26', 'a kód megmarad más mezők módosításakor');
    assert.equal(updated.visibility, 'guests');
    assert.equal(updated.title, 'Új név');
    assert.equal(updated.askName, true);
    assert.equal(updated.preview, true, 'régi eseménynél (nincs mentve) alapból bekapcsolva');
    await s.updateEvent('evt12345', { preview: false });
    assert.equal((await s.getEvent('evt12345')).preview, false, 'az előnézet beállítása a Drive-ra mentődik');

    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from([0, 13, 10, 45, 45, 255, 128])]);
    const { id } = await s.addPhoto('evt12345', {
      buffer: jpeg, mime: 'image/jpeg', ext: 'jpg', fileName: 'kep.jpg',
      deviceId: 'dev-aaaaaa', clientId: 'cli-aaaaaa', guestName: 'Kati',
    });
    assert.equal(await s.countPhotosByDevice('evt12345', 'dev-aaaaaa'), 1);
    assert.equal(await s.countPhotosByDevice('evt12345', 'dev-bbbbbb'), 0);
    assert.equal(await s.hasPhoto('evt12345', 'cli-aaaaaa'), true);

    const photos = await s.listPhotos('evt12345');
    assert.equal(photos.length, 1);
    assert.equal(photos[0].guestName, 'Kati');

    const got = await s.getPhoto('evt12345', id);
    const chunks = [];
    for await (const c of got.stream) chunks.push(c);
    assert.deepEqual(Buffer.concat(chunks), jpeg, 'a feltöltött bájtok változatlanul visszajönnek');

    // Másik esemény azonosítójával nem lehet elkérni a képet
    assert.equal(await s.getPhoto('evt99999', id), null);

    // Vendéglista: létrehozás, majd felülírás ugyanabban a fájlban
    assert.deepEqual(await s.getGuests('evt12345'), []);
    await s.saveGuests('evt12345', [{ device: 'dev-aaaaaa', name: 'Kati', email: 'kati@example.com' }]);
    await s.saveGuests('evt12345', [{ device: 'dev-aaaaaa', name: 'Kati', email: 'kati@example.com' }, { device: 'dev-bbbbbb', name: 'Ödön', email: '' }]);
    const guests = await s.getGuests('evt12345');
    assert.equal(guests.length, 2);
    assert.equal(guests[1].name, 'Ödön');
    const guestFiles = [...drive.files.values()].filter((f) => f.appProperties && f.appProperties.ekGuests);
    assert.equal(guestFiles.length, 1, 'egyetlen vendégfájl az esemény mappájában');
    assert.equal((await s.listPhotos('evt12345')).length, 1, 'a vendégfájl nem jelenik meg képként');
    assert.equal((await s.listPhotos('evt12345'))[0].deviceId, 'dev-aaaaaa');

    // Kép törlése: másik esemény nevében nem megy; a sajátjából a kukába kerül, és a keret felszabadul
    assert.equal(await s.deletePhoto('evt99999', id), false);
    assert.equal(await s.deletePhoto('evt12345', id), true);
    assert.equal(drive.files.get(id).trashed, true, 'nem végleges törlés, hanem Drive-kuka');
    assert.equal((await s.listPhotos('evt12345')).length, 0);
    assert.equal(await s.countPhotosByDevice('evt12345', 'dev-aaaaaa'), 0);
    assert.equal(await s.getPhoto('evt12345', id), null);
    assert.equal(await s.deletePhoto('evt12345', id), false, 'kétszer nem törölhető');
    assert.equal(await s.deletePhoto('evt12345', 'nincs-ilyen'), false);

    // Törlés: a mappa a kukába kerül, utána az esemény nem található
    await s.deleteEvent('evt99999');
    assert.equal(await s.getEvent('evt99999'), null);
    assert.equal((await s.listEvents()).length, 1);
  } finally {
    global.fetch = realFetch;
  }
});

test('lejárt Google-token: érthető hibakód a felületnek', async () => {
  const { createApp } = require('../src/app');
  const realFetch = global.fetch;
  const app = createApp(gdrive.create({ clientId: 'c', clientSecret: 's', refreshToken: 'lejart', rootFolderName: 'X' }));
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  global.fetch = async (url, opts) => {
    if (String(url).startsWith('https://oauth2.googleapis.com')) {
      return new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }), { status: 400 });
    }
    return realFetch(url, opts);
  };
  const origErr = console.error;
  console.error = () => {};
  try {
    const res = await realFetch(`${base}/api/events/abcdefgh`);
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error, 'google_auth_expired');
  } finally {
    console.error = origErr;
    global.fetch = realFetch;
    server.close();
  }
});
