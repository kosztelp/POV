'use strict';

const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const multer = require('multer');
const QRCode = require('qrcode');

const config = require('./config');
const auth = require('./auth');

const PUBLIC = path.join(__dirname, '..', 'public');
const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;

// Csatlakozási kód: könnyen olvasható betűk/számok (0/O, 1/I/L kihagyva)
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function newJoinCode(len = 6) {
  const bytes = crypto.randomBytes(len);
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}
function normalizeCode(s) {
  return String(s || '')
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Z0-9]/g, '');
}
const CODE_RE = /^[A-Z0-9]{4,12}$/;

// E-mail bekérés: off = nem kéri, optional = üresen hagyható, required = kötelező
const ASK_EMAIL = ['off', 'optional', 'required'];
const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/;
function cleanEmail(s) {
  return String(s || '').trim().toLowerCase().slice(0, 254);
}

// CSV mező (Excel-barát): idézőjelek duplázása, képletként értelmezhető kezdés semlegesítése
function csvCell(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

function newEventId() {
  return crypto.randomBytes(6).toString('base64url'); // 8 karakter, nem kitalálható
}

// Kép típusának ellenőrzése a fájl első bájtjai alapján
function detectImage(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return { mime: 'image/png', ext: 'png' };
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP')
    return { mime: 'image/webp', ext: 'webp' };
  if (buf.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buf.toString('ascii', 8, 12);
    if (/^(heic|heix|hevc|heim|heis|mif1|msf1)$/.test(brand)) return { mime: 'image/heic', ext: 'heic' };
  }
  return null;
}

function cleanName(s) {
  return String(s || '')
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

function publicEvent(ev) {
  const { id, title, maxShots, visibility, active, askName, code } = ev;
  return { id, title, maxShots, visibility, active, askName, askEmail: ev.askEmail || 'off', preview: ev.preview !== false, code: code || '' };
}

function validateSettings(body, { partial }) {
  const out = {};
  const errors = [];
  if (body.title !== undefined || !partial) {
    const title = cleanName(body.title).slice(0, 80);
    if (!title) errors.push('Adj meg egy nevet az eseménynek.');
    out.title = title;
  }
  if (body.maxShots !== undefined || !partial) {
    const n = Number(body.maxShots ?? 10);
    if (!Number.isInteger(n) || n < 1 || n > 100) errors.push('A képek száma 1 és 100 között lehet.');
    out.maxShots = n;
  }
  if (body.visibility !== undefined || !partial) {
    const v = body.visibility ?? 'organizer';
    if (!['organizer', 'guests'].includes(v)) errors.push('Érvénytelen láthatóság.');
    out.visibility = v;
  }
  if (body.code !== undefined) {
    const code = normalizeCode(body.code);
    if (code && !CODE_RE.test(code)) errors.push('A kód 4–12 betű vagy szám lehet (ékezet és szóköz nélkül).');
    out.code = code;
  }
  if (body.active !== undefined || !partial) out.active = body.active === undefined ? true : !!body.active;
  if (body.askName !== undefined || !partial) out.askName = !!body.askName;
  if (body.preview !== undefined || !partial) out.preview = body.preview === undefined ? true : !!body.preview;
  if (body.askEmail !== undefined || !partial) {
    const v = body.askEmail ?? 'off';
    if (!ASK_EMAIL.includes(v)) errors.push('Érvénytelen e-mail beállítás.');
    out.askEmail = v;
  }
  return { out, errors };
}

function createApp(storage) {
  const app = express();
  app.set('trust proxy', true);
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=()');
    next();
  });

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: config.maxUploadBytes, files: 1, fields: 10 },
  });

  // Egy eszköz egyszerre csak egy képet tölthet fel eseményenként (a limit miatt)
  const locks = new Map();
  async function withLock(key, fn) {
    const prev = locks.get(key) || Promise.resolve();
    let release;
    const mine = new Promise((r) => (release = r));
    const chain = prev.then(() => mine);
    locks.set(key, chain);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (locks.get(key) === chain) locks.delete(key);
    }
  }

  async function loadEvent(req, res) {
    const { id } = req.params;
    if (!ID_RE.test(id)) {
      res.status(404).json({ error: 'not_found' });
      return null;
    }
    const ev = await storage.getEvent(id);
    if (!ev) {
      res.status(404).json({ error: 'not_found' });
      return null;
    }
    return ev;
  }

  function eventUrl(req, id) {
    const base = config.publicUrl || `${req.protocol}://${req.get('host')}`;
    return `${base}/e/${id}`;
  }

  // ---------- Oldalak ----------
  const page = (file) => (req, res) => res.sendFile(path.join(PUBLIC, file), { headers: { 'Cache-Control': 'no-cache' } });
  app.get('/', page('index.html'));
  app.get(config.adminPath, page('admin.html'));
  // A kezdőlapi „Szervező vagy?” link ide mutat, és a szervezői oldalra irányít
  app.get('/belepes', (req, res) => res.redirect(config.adminPath));
  app.get('/adatvedelem', page('privacy.html'));
  app.get(`${config.adminPath}/nyomtatas/:id`, page('print.html'));
  app.get('/e/:id', page('camera.html'));
  app.get('/e/:id/galeria', page('gallery.html'));
  // no-cache: a böngésző minden betöltéskor rákérdez (ETag), így frissítés után azonnal az új verzió fut
  app.use('/static', express.static(PUBLIC, { cacheControl: false, setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') }));

  // Melyik verzió fut (Renderen a telepített commit rövid azonosítója), hogy a frissítés ellenőrizhető legyen
  const startedAt = new Date();
  const version = (process.env.RENDER_GIT_COMMIT || '').slice(0, 7) || require('../package.json').version;
  app.get('/api/app', (req, res) => res.json({
    appName: config.appName, contactEmail: config.contactEmail, version, startedAt: startedAt.toISOString(),
  }));

  // Egyszerű korlát a kódpróbálgatás ellen: IP-nként percenként 20 próbálkozás
  const joinHits = new Map();
  function joinLimited(ip) {
    const now = Date.now();
    const rec = joinHits.get(ip) || { n: 0, t: now };
    if (now - rec.t > 60_000) {
      rec.n = 0;
      rec.t = now;
    }
    rec.n++;
    joinHits.set(ip, rec);
    if (joinHits.size > 5000) joinHits.clear();
    return rec.n > 20;
  }

  // ---------- Vendég API ----------
  app.get('/api/join/:code', async (req, res) => {
    if (joinLimited(req.ip)) return res.status(429).json({ error: 'too_many' });
    const code = normalizeCode(req.params.code);
    if (!CODE_RE.test(code)) return res.status(404).json({ error: 'not_found' });
    const ev = await storage.findEventByCode(code);
    if (!ev) return res.status(404).json({ error: 'not_found' });
    res.json({ id: ev.id });
  });

  app.get('/api/events/:id', async (req, res) => {
    const ev = await loadEvent(req, res);
    if (!ev) return;
    const device = String(req.query.device || '');
    let used = 0;
    let guest = null;
    if (ID_RE.test(device)) {
      used = await storage.countPhotosByDevice(ev.id, device);
      // A vendég a saját (esetleg a szervező által javított) adatait látja – az eszközazonosító csak az ő telefonján van meg
      const g = (await storage.getGuests(ev.id)).find((x) => x.device === device);
      if (g) guest = { name: g.name || '', email: g.email || '' };
    }
    res.json({
      ...publicEvent(ev),
      used,
      remaining: Math.max(0, ev.maxShots - used),
      canViewGallery: ev.visibility === 'guests' || auth.isAdmin(req),
      isAdmin: auth.isAdmin(req),
      guest,
      ...(auth.isAdmin(req) ? { adminPath: config.adminPath } : {}),
    });
  });

  app.post('/api/events/:id/photos', upload.single('photo'), async (req, res) => {
    const ev = await loadEvent(req, res);
    if (!ev) return;
    if (!ev.active) return res.status(403).json({ error: 'closed' });

    const device = String(req.body.device || '');
    const clientId = String(req.body.clientId || '');
    if (!ID_RE.test(device) || !ID_RE.test(clientId)) return res.status(400).json({ error: 'bad_request' });
    if (!req.file) return res.status(400).json({ error: 'no_file' });
    const type = detectImage(req.file.buffer);
    if (!type) return res.status(415).json({ error: 'not_image' });

    const guestName = cleanName(req.body.name);
    const takenAt = new Date(Number(req.body.takenAt) || Date.now());

    const result = await withLock(`${ev.id}:${device}`, async () => {
      // Ha ezt a képet már feltöltötték (pl. megszakadt a válasz), ne számoljuk újra
      if (await storage.hasPhoto(ev.id, clientId)) {
        return { status: 200, duplicate: true };
      }
      const used = await storage.countPhotosByDevice(ev.id, device);
      if (used >= ev.maxShots) return { status: 409, error: 'limit' };
      const fileName = [stamp(takenAt), guestName.replace(/ /g, '-') || null, clientId.slice(0, 6)]
        .filter(Boolean)
        .join('_') + `.${type.ext}`;
      await storage.addPhoto(ev.id, {
        buffer: req.file.buffer,
        mime: type.mime,
        ext: type.ext,
        fileName,
        deviceId: device,
        clientId,
        guestName,
      });
      return { status: 201 };
    });

    const used = await storage.countPhotosByDevice(ev.id, device);
    const body = { remaining: Math.max(0, ev.maxShots - used) };
    if (result.error) body.error = result.error;
    res.status(result.status).json(body);
  });

  function canView(req, ev) {
    return ev.visibility === 'guests' || auth.isAdmin(req);
  }

  // Vendég adatai (név, e-mail) – eszközönként egy bejegyzés, felülírható
  app.post('/api/events/:id/guest', express.json({ limit: '4kb' }), async (req, res) => {
    const ev = await loadEvent(req, res);
    if (!ev) return;
    const body = req.body || {};
    const device = String(body.device || '');
    if (!ID_RE.test(device)) return res.status(400).json({ error: 'bad_request' });
    const name = cleanName(body.name);
    const email = cleanEmail(body.email);
    if (email && !EMAIL_RE.test(email)) return res.status(400).json({ error: 'bad_email' });
    if ((ev.askEmail || 'off') === 'required' && !email) return res.status(400).json({ error: 'email_required' });

    await withLock(`guests:${ev.id}`, async () => {
      const guests = await storage.getGuests(ev.id);
      const now = new Date().toISOString();
      const existing = guests.find((g) => g.device === device);
      if (!existing && !name && !email) return;
      if (existing) {
        // név: kötelező nevet nem lehet üresre törölni; a saját e-mail cím törölhető
        if (name || !ev.askName) existing.name = name;
        existing.email = email;
        existing.updatedAt = now;
      } else {
        if (guests.length >= 5000) return;
        guests.push({ device, name, email, createdAt: now, updatedAt: now });
      }
      await storage.saveGuests(ev.id, guests);
    });
    res.json({ ok: true });
  });

  // Képlista: ha a galéria látható (vagy szervező), mindenki képe; különben csak a saját képeid.
  // Az eszközazonosítót soha nem adjuk ki, csak azt, hogy a kép a tiéd-e (mine).
  app.get('/api/events/:id/photos', async (req, res) => {
    const ev = await loadEvent(req, res);
    if (!ev) return;
    const device = String(req.query.device || '');
    const validDevice = ID_RE.test(device);
    const all = canView(req, ev);
    if (!all && !validDevice) return res.status(403).json({ error: 'private' });
    const isAdmin = auth.isAdmin(req);
    const photos = (await storage.listPhotos(ev.id))
      .filter((p) => all || p.deviceId === device)
      .map((p) => {
        const mine = validDevice && p.deviceId === device;
        return { id: p.id, name: p.name, guestName: p.guestName, createdAt: p.createdAt, mine, canDelete: mine || isAdmin };
      });
    res.json({ event: publicEvent(ev), scope: all ? 'all' : 'mine', photos: photos.reverse() });
  });

  async function findPhoto(ev, photoId) {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(photoId)) return null;
    return (await storage.listPhotos(ev.id)).find((p) => p.id === photoId) || null;
  }

  app.get('/api/events/:id/photos/:photoId', async (req, res) => {
    const ev = await loadEvent(req, res);
    if (!ev) return;
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(req.params.photoId)) return res.status(404).end();
    if (!canView(req, ev)) {
      // privát galéria: csak a saját képedet nézheted meg
      const device = String(req.query.device || '');
      const p = ID_RE.test(device) ? await findPhoto(ev, req.params.photoId) : null;
      if (!p || p.deviceId !== device) return res.status(403).json({ error: 'private' });
    }
    const photo = await storage.getPhoto(ev.id, req.params.photoId);
    if (!photo) return res.status(404).end();
    res.setHeader('Content-Type', photo.mime);
    res.setHeader('Cache-Control', 'private, max-age=86400');
    photo.stream.on('error', () => res.destroy());
    photo.stream.pipe(res);
  });

  // Kép törlése: a vendég csak a saját képét (a helye felszabadul); a bejelentkezett szervező bármelyiket
  app.delete('/api/events/:id/photos/:photoId', express.json({ limit: '1kb' }), async (req, res) => {
    const ev = await loadEvent(req, res);
    if (!ev) return;
    const device = String((req.body && req.body.device) || '');
    const isAdmin = auth.isAdmin(req);
    if (!isAdmin && !ID_RE.test(device)) return res.status(403).json({ error: 'forbidden' });
    const p = await findPhoto(ev, req.params.photoId);
    if (!p) return res.status(404).json({ error: 'not_found' });
    if (!isAdmin && p.deviceId !== device) return res.status(403).json({ error: 'forbidden' });
    await withLock(`${ev.id}:${p.deviceId || 'x'}`, () => storage.deletePhoto(ev.id, p.id));
    const used = ID_RE.test(device) ? await storage.countPhotosByDevice(ev.id, device) : 0;
    res.json({ ok: true, mine: p.deviceId === device, remaining: Math.max(0, ev.maxShots - used) });
  });

  // ---------- Szervezői API ----------
  app.post('/api/admin/login', express.json(), (req, res) => {
    if (!config.adminPassword) return res.status(500).json({ error: 'no_admin_password' });
    if (!auth.checkPassword(req.body && req.body.password)) return res.status(401).json({ error: 'wrong_password' });
    auth.setAdminCookie(req, res);
    res.json({ ok: true });
  });

  app.post('/api/admin/logout', (req, res) => {
    auth.clearAdminCookie(res);
    res.json({ ok: true });
  });

  app.get('/api/admin/me', (req, res) => {
    const admin = auth.isAdmin(req);
    // A szervezői cím csak bejelentkezve derül ki
    res.json({ admin, storage: storage.kind, ...(admin ? { adminPath: config.adminPath } : {}) });
  });

  app.get('/api/admin/events', auth.requireAdmin, async (req, res) => {
    const events = await storage.listEvents();
    res.json({ events: events.map((ev) => ({ ...ev, url: eventUrl(req, ev.id) })) });
  });

  app.get('/api/admin/events/:id', auth.requireAdmin, async (req, res) => {
    const ev = await loadEvent(req, res);
    if (!ev) return;
    const photos = await storage.listPhotos(ev.id);
    res.json({ ...ev, url: eventUrl(req, ev.id), photoCount: photos.length });
  });

  app.post('/api/admin/events', auth.requireAdmin, express.json(), async (req, res) => {
    const { out, errors } = validateSettings(req.body || {}, { partial: false });
    if (errors.length) return res.status(400).json({ error: errors.join(' ') });
    if (!out.code) {
      do out.code = newJoinCode();
      while (await storage.findEventByCode(out.code));
    } else if (await storage.findEventByCode(out.code)) {
      return res.status(409).json({ error: 'Ez a kód már egy másik eseményé, válassz másikat.' });
    }
    const ev = await storage.createEvent({ id: newEventId(), ...out, createdAt: new Date().toISOString() });
    res.status(201).json({ ...ev, url: eventUrl(req, ev.id) });
  });

  app.patch('/api/admin/events/:id', auth.requireAdmin, express.json(), async (req, res) => {
    const ev = await loadEvent(req, res);
    if (!ev) return;
    const { out, errors } = validateSettings(req.body || {}, { partial: true });
    if (errors.length) return res.status(400).json({ error: errors.join(' ') });
    if (out.code) {
      const other = await storage.findEventByCode(out.code);
      if (other && other.id !== ev.id) {
        return res.status(409).json({ error: 'Ez a kód már egy másik eseményé, válassz másikat.' });
      }
    }
    const next = await storage.updateEvent(ev.id, out);
    res.json({ ...next, url: eventUrl(req, ev.id) });
  });

  // Vendéglista (név, e-mail, képek száma) – az admin felületnek és a CSV-exportnak
  async function guestRows(ev) {
    const [guests, photos] = await Promise.all([storage.getGuests(ev.id), storage.listPhotos(ev.id)]);
    const counts = new Map();
    for (const p of photos) if (p.deviceId) counts.set(p.deviceId, (counts.get(p.deviceId) || 0) + 1);
    return guests
      .map((g) => ({
        id: g.device, name: g.name || '', email: g.email || '', photos: counts.get(g.device) || 0,
        createdAt: g.createdAt, manual: !!g.manual,
      }))
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  }

  app.get('/api/admin/events/:id/guests', auth.requireAdmin, async (req, res) => {
    const ev = await loadEvent(req, res);
    if (!ev) return;
    const rows = await guestRows(ev);
    const emails = [...new Set(rows.map((r) => r.email).filter(Boolean))];
    res.json({ guests: rows, emails });
  });

  // Vendéglista szerkesztése az admin felületen (elírt név/e-mail javítása, törlés, kézi hozzáadás)
  function guestInput(body) {
    const name = cleanName(body && body.name);
    const email = cleanEmail(body && body.email);
    if (email && !EMAIL_RE.test(email)) return { error: 'Ez nem tűnik érvényes e-mail címnek.' };
    if (!name && !email) return { error: 'Adj meg legalább egy nevet vagy e-mail címet.' };
    return { name, email };
  }

  app.post('/api/admin/events/:id/guests', auth.requireAdmin, express.json({ limit: '4kb' }), async (req, res) => {
    const ev = await loadEvent(req, res);
    if (!ev) return;
    const input = guestInput(req.body);
    if (input.error) return res.status(400).json({ error: input.error });
    const now = new Date().toISOString();
    const guest = { device: `kezi-${crypto.randomBytes(9).toString('base64url')}`, ...input, createdAt: now, updatedAt: now, manual: true };
    const ok = await withLock(`guests:${ev.id}`, async () => {
      const guests = await storage.getGuests(ev.id);
      if (guests.length >= 5000) return false;
      guests.push(guest);
      await storage.saveGuests(ev.id, guests);
      return true;
    });
    if (!ok) return res.status(400).json({ error: 'Túl sok vendég.' });
    res.json({ ok: true, id: guest.device });
  });

  app.patch('/api/admin/events/:id/guests/:guestId', auth.requireAdmin, express.json({ limit: '4kb' }), async (req, res) => {
    const ev = await loadEvent(req, res);
    if (!ev) return;
    const input = guestInput(req.body);
    if (input.error) return res.status(400).json({ error: input.error });
    const found = await withLock(`guests:${ev.id}`, async () => {
      const guests = await storage.getGuests(ev.id);
      const g = guests.find((x) => x.device === req.params.guestId);
      if (!g) return false;
      Object.assign(g, input, { updatedAt: new Date().toISOString() });
      await storage.saveGuests(ev.id, guests);
      return true;
    });
    if (!found) return res.status(404).json({ error: 'Nincs ilyen vendég (lehet, hogy közben törölték).' });
    res.json({ ok: true });
  });

  app.delete('/api/admin/events/:id/guests/:guestId', auth.requireAdmin, async (req, res) => {
    const ev = await loadEvent(req, res);
    if (!ev) return;
    await withLock(`guests:${ev.id}`, async () => {
      const guests = await storage.getGuests(ev.id);
      const rest = guests.filter((x) => x.device !== req.params.guestId);
      if (rest.length !== guests.length) await storage.saveGuests(ev.id, rest);
    });
    res.json({ ok: true });
  });

  app.get('/api/admin/events/:id/guests.csv', auth.requireAdmin, async (req, res) => {
    const ev = await loadEvent(req, res);
    if (!ev) return;
    const rows = await guestRows(ev);
    const lines = [['Név', 'E-mail', 'Képek száma', 'Első belépés'].map(csvCell).join(';')];
    for (const r of rows) {
      const when = r.createdAt ? new Date(r.createdAt).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest' }) : '';
      lines.push([r.name, r.email, r.photos, when].map(csvCell).join(';'));
    }
    const safe = ev.title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'esemeny';
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="vendegek-${safe}.csv"`);
    // BOM: így az Excel helyesen mutatja az ékezeteket
    res.send('\uFEFF' + lines.join('\r\n') + '\r\n');
  });

  app.delete('/api/admin/events/:id', auth.requireAdmin, async (req, res) => {
    const ev = await loadEvent(req, res);
    if (!ev) return;
    await storage.deleteEvent(ev.id);
    res.json({ ok: true, storage: storage.kind });
  });

  app.get('/api/admin/events/:id/qr.:fmt', auth.requireAdmin, async (req, res) => {
    const ev = await loadEvent(req, res);
    if (!ev) return;
    const url = eventUrl(req, ev.id);
    if (req.params.fmt === 'svg') {
      res.type('image/svg+xml').send(await QRCode.toString(url, { type: 'svg', margin: 2 }));
    } else if (req.params.fmt === 'png') {
      res.setHeader('Content-Disposition', `attachment; filename="qr-${ev.id}.png"`);
      res.type('image/png').send(await QRCode.toBuffer(url, { width: 1200, margin: 2 }));
    } else {
      res.status(404).end();
    }
  });

  // ---------- Hibakezelés ----------
  app.use('/api', (req, res) => res.status(404).json({ error: 'not_found' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof multer.MulterError) {
      return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: err.code });
    }
    console.error(err);
    if (res.headersSent) return;
    if (err.code === 'google_auth_expired') return res.status(503).json({ error: 'google_auth_expired' });
    res.status(500).json({ error: 'server_error' });
  });

  return app;
}

module.exports = { createApp, detectImage };
