'use strict';

/*
 * Google Drive tárhely – a szervező saját (privát Gmail) Drive-jába ment.
 *
 * Az app OAuth-tal, a szervező nevében dolgozik (refresh token), "drive.file"
 * jogosultsággal: csak azokat a fájlokat/mappákat látja, amelyeket ő maga hozott
 * létre. Szerkezet a Drive-ban:
 *
 *   Eseménykamera/                (gyökérmappa, appProperties.ekRoot = '1')
 *     Anna & Péter esküvője/      (esemény, appProperties.ekEvent = <id>,
 *       2026-12-02_18-30-12_...jpg  beállítások JSON-ban a mappa leírásában)
 *
 * Képek appProperties: ekDevice (eszközazonosító), ekClient (kliens képazonosító).
 */

const { Readable } = require('node:stream');
const crypto = require('node:crypto');

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER = 'application/vnd.google-apps.folder';
const SETTINGS_KEYS = ['maxShots', 'visibility', 'active', 'askName', 'askEmail', 'preview', 'createdAt'];
const GUESTS_FILE_NAME = 'Vendégek (név, e-mail).json';

// Drive keresőkifejezésbe kerülő érték escape-elése
const q = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");

function create(google) {
  const missing = [
    ['GOOGLE_CLIENT_ID', google.clientId],
    ['GOOGLE_CLIENT_SECRET', google.clientSecret],
    ['GOOGLE_REFRESH_TOKEN', google.refreshToken],
  ]
    .filter(([, v]) => !v)
    .map(([k]) => k);
  if (missing.length) {
    throw new Error(
      `Google Drive tárhelyhez hiányzik a .env fájlból: ${missing.join(', ')}. ` +
        'Ellenőrizd, hogy minden sor csak egyszer szerepel-e (egy későbbi üres sor felülírja a korábbit). ' +
        'A refresh tokent az `npm run google-auth` paranccsal kapod meg.'
    );
  }

  let token = null; // { value, exp }
  let rootId = null;
  const folderCache = new Map(); // eventId -> folderId
  const photoParent = new Map(); // photoId -> folderId
  const guestsFileCache = new Map(); // eventId -> fileId

  async function accessToken() {
    if (token && token.exp > Date.now() + 60_000) return token.value;
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: google.clientId,
        client_secret: google.clientSecret,
        refresh_token: google.refreshToken,
        grant_type: 'refresh_token',
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(`Google token hiba (${res.status}): ${data.error || ''} ${data.error_description || ''}`);
      if (data.error === 'invalid_grant') {
        // Lejárt vagy visszavont refresh token (Testing módban 7 nap után lejár)
        err.code = 'google_auth_expired';
        err.message +=
          '\n  → A Google-bejelentkezés lejárt. Futtasd: npm run google-auth, és az új GOOGLE_REFRESH_TOKEN-t írd be a .env-be.';
      }
      throw err;
    }
    token = { value: data.access_token, exp: Date.now() + data.expires_in * 1000 };
    return token.value;
  }

  async function call(url, { method = 'GET', query, json, body, headers = {}, raw = false } = {}) {
    const u = new URL(url);
    for (const [k, v] of Object.entries(query || {})) u.searchParams.set(k, v);
    const h = { authorization: `Bearer ${await accessToken()}`, ...headers };
    let payload = body;
    if (json !== undefined) {
      h['content-type'] = 'application/json; charset=UTF-8';
      payload = JSON.stringify(json);
    }
    const res = await fetch(u, { method, headers: h, body: payload });
    if (raw) return res;
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(`Drive API hiba (${res.status}) ${method} ${u.pathname}: ${text.slice(0, 500)}`);
      err.status = res.status;
      throw err;
    }
    return text ? JSON.parse(text) : {};
  }

  async function listAll(qStr, fields, extra = {}) {
    const files = [];
    let pageToken;
    do {
      const data = await call(`${API}/files`, {
        query: {
          q: qStr,
          fields: `nextPageToken, files(${fields})`,
          pageSize: '1000',
          spaces: 'drive',
          ...extra,
          ...(pageToken ? { pageToken } : {}),
        },
      });
      files.push(...(data.files || []));
      pageToken = data.nextPageToken;
    } while (pageToken);
    return files;
  }

  async function root() {
    if (rootId) return rootId;
    const found = await listAll(
      `mimeType='${FOLDER}' and trashed=false and appProperties has { key='ekRoot' and value='1' }`,
      'id'
    );
    if (found.length) {
      rootId = found[0].id;
    } else {
      const created = await call(`${API}/files`, {
        method: 'POST',
        query: { fields: 'id' },
        json: { name: google.rootFolderName, mimeType: FOLDER, appProperties: { ekRoot: '1' } },
      });
      rootId = created.id;
    }
    return rootId;
  }

  const EVENT_FIELDS = 'id, name, description, webViewLink, appProperties';

  function folderToEvent(f) {
    let settings = {};
    try {
      settings = JSON.parse(f.description || '{}');
    } catch {
      /* sérült leírás – alapértékek */
    }
    return {
      id: f.appProperties.ekEvent,
      title: f.name,
      maxShots: settings.maxShots ?? 10,
      visibility: settings.visibility ?? 'organizer',
      active: settings.active ?? true,
      askName: settings.askName ?? false,
      preview: settings.preview ?? true,
      askEmail: settings.askEmail ?? 'off',
      createdAt: settings.createdAt ?? '',
      code: f.appProperties.ekCode || '',
      storageUrl: f.webViewLink,
    };
  }

  function settingsOf(event) {
    const s = {};
    for (const k of SETTINGS_KEYS) s[k] = event[k];
    return JSON.stringify(s);
  }

  async function findEventFolder(id) {
    const files = await listAll(
      `mimeType='${FOLDER}' and trashed=false and appProperties has { key='ekEvent' and value='${q(id)}' }`,
      EVENT_FIELDS
    );
    if (!files.length) return null;
    folderCache.set(id, files[0].id);
    return files[0];
  }

  async function folderId(eventId) {
    if (folderCache.has(eventId)) return folderCache.get(eventId);
    const f = await findEventFolder(eventId);
    if (!f) throw new Error('event folder not found');
    return f.id;
  }

  async function guestsFileId(eventId) {
    if (guestsFileCache.has(eventId)) return guestsFileCache.get(eventId);
    const fid = await folderId(eventId);
    const files = await listAll(
      `'${q(fid)}' in parents and trashed=false and appProperties has { key='ekGuests' and value='1' }`,
      'id'
    );
    const id = files.length ? files[0].id : null;
    if (id) guestsFileCache.set(eventId, id);
    return id;
  }

  return {
    kind: 'gdrive',

    async listEvents() {
      const rid = await root();
      const files = await listAll(
        `'${q(rid)}' in parents and mimeType='${FOLDER}' and trashed=false`,
        EVENT_FIELDS
      );
      return files
        .filter((f) => f.appProperties && f.appProperties.ekEvent)
        .map(folderToEvent)
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    },

    async getEvent(id) {
      const f = await findEventFolder(id);
      return f ? folderToEvent(f) : null;
    },

    async createEvent(event) {
      const rid = await root();
      const f = await call(`${API}/files`, {
        method: 'POST',
        query: { fields: EVENT_FIELDS },
        json: {
          name: event.title,
          mimeType: FOLDER,
          parents: [rid],
          description: settingsOf(event),
          appProperties: event.code ? { ekEvent: event.id, ekCode: event.code } : { ekEvent: event.id },
        },
      });
      folderCache.set(event.id, f.id);
      return folderToEvent(f);
    },

    async updateEvent(id, patch) {
      const current = await this.getEvent(id);
      if (!current) throw new Error('not found');
      const next = { ...current, ...patch, id };
      const f = await call(`${API}/files/${encodeURIComponent(await folderId(id))}`, {
        method: 'PATCH',
        query: { fields: EVENT_FIELDS },
        json: { name: next.title, description: settingsOf(next), appProperties: { ekCode: next.code || null } },
      });
      return folderToEvent(f);
    },

    async getGuests(eventId) {
      const fileId = await guestsFileId(eventId);
      if (!fileId) return [];
      const res = await call(`${API}/files/${encodeURIComponent(fileId)}`, { query: { alt: 'media' }, raw: true });
      if (res.status === 404) {
        guestsFileCache.delete(eventId);
        return [];
      }
      if (!res.ok) throw new Error(`Drive letöltési hiba (${res.status})`);
      try {
        const data = JSON.parse(await res.text());
        return Array.isArray(data) ? data : [];
      } catch {
        return [];
      }
    },

    async saveGuests(eventId, guests) {
      const body = Buffer.from(JSON.stringify(guests, null, 2));
      const fileId = await guestsFileId(eventId);
      if (fileId) {
        await call(`${UPLOAD}/files/${encodeURIComponent(fileId)}`, {
          method: 'PATCH',
          query: { uploadType: 'media', fields: 'id' },
          headers: { 'content-type': 'application/json' },
          body,
        });
        return;
      }
      const fid = await folderId(eventId);
      const boundary = `ek${crypto.randomBytes(12).toString('hex')}`;
      const meta = { name: GUESTS_FILE_NAME, parents: [fid], mimeType: 'application/json', appProperties: { ekGuests: '1' } };
      const f = await call(`${UPLOAD}/files`, {
        method: 'POST',
        query: { uploadType: 'multipart', fields: 'id' },
        headers: { 'content-type': `multipart/related; boundary=${boundary}` },
        body: Buffer.concat([
          Buffer.from(
            `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n` +
              `--${boundary}\r\nContent-Type: application/json\r\n\r\n`
          ),
          body,
          Buffer.from(`\r\n--${boundary}--\r\n`),
        ]),
      });
      guestsFileCache.set(eventId, f.id);
    },

    async findEventByCode(code) {
      const files = await listAll(
        `mimeType='${FOLDER}' and trashed=false and appProperties has { key='ekCode' and value='${q(code)}' }`,
        EVENT_FIELDS
      );
      const f = files.find((x) => x.appProperties && x.appProperties.ekEvent);
      if (!f) return null;
      folderCache.set(f.appProperties.ekEvent, f.id);
      return folderToEvent(f);
    },

    async deleteEvent(id) {
      // Nem végleges törlés: a mappa a Drive kukájába kerül (onnan visszaállítható)
      await call(`${API}/files/${encodeURIComponent(await folderId(id))}`, {
        method: 'PATCH',
        query: { fields: 'id' },
        json: { trashed: true },
      });
      folderCache.delete(id);
    },

    async countPhotosByDevice(eventId, deviceId) {
      const fid = await folderId(eventId);
      const files = await listAll(
        `'${q(fid)}' in parents and trashed=false and appProperties has { key='ekDevice' and value='${q(deviceId)}' }`,
        'id'
      );
      return files.length;
    },

    async hasPhoto(eventId, clientId) {
      const fid = await folderId(eventId);
      const files = await listAll(
        `'${q(fid)}' in parents and trashed=false and appProperties has { key='ekClient' and value='${q(clientId)}' }`,
        'id'
      );
      return files.length > 0;
    },

    async addPhoto(eventId, photo) {
      const fid = await folderId(eventId);
      const boundary = `ek${crypto.randomBytes(12).toString('hex')}`;
      const meta = {
        name: photo.fileName,
        parents: [fid],
        mimeType: photo.mime,
        description: photo.guestName ? `Készítette: ${photo.guestName}` : '',
        appProperties: { ekDevice: photo.deviceId, ekClient: photo.clientId },
      };
      const body = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n` +
            `--${boundary}\r\nContent-Type: ${photo.mime}\r\n\r\n`
        ),
        photo.buffer,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      const f = await call(`${UPLOAD}/files`, {
        method: 'POST',
        query: { uploadType: 'multipart', fields: 'id' },
        headers: { 'content-type': `multipart/related; boundary=${boundary}` },
        body,
      });
      photoParent.set(f.id, fid);
      return { id: f.id };
    },

    async listPhotos(eventId) {
      const fid = await folderId(eventId);
      const files = await listAll(
        `'${q(fid)}' in parents and trashed=false and mimeType contains 'image/'`,
        'id, name, description, createdTime, appProperties',
        { orderBy: 'createdTime' }
      );
      for (const f of files) photoParent.set(f.id, fid);
      return files.map((f) => ({
        id: f.id,
        name: f.name,
        guestName: (f.description || '').replace(/^Készítette: /, ''),
        deviceId: (f.appProperties && f.appProperties.ekDevice) || '',
        createdAt: f.createdTime,
      }));
    },

    async deletePhoto(eventId, photoId) {
      const fid = await folderId(eventId);
      let meta;
      try {
        meta = await call(`${API}/files/${encodeURIComponent(photoId)}`, { query: { fields: 'id, parents, trashed' } });
      } catch (err) {
        if (err.status === 404) return false;
        throw err;
      }
      if (meta.trashed || !(meta.parents || []).includes(fid)) return false;
      // Nem végleges: a szervező Drive-kukájába kerül (30 napig visszaállítható)
      await call(`${API}/files/${encodeURIComponent(photoId)}`, { method: 'PATCH', query: { fields: 'id' }, json: { trashed: true } });
      photoParent.delete(photoId);
      return true;
    },

    async getPhoto(eventId, photoId) {
      const fid = await folderId(eventId);
      // Ellenőrizzük, hogy a kép tényleg ehhez az eseményhez tartozik
      if (photoParent.get(photoId) !== fid) {
        let meta;
        try {
          meta = await call(`${API}/files/${encodeURIComponent(photoId)}`, {
            query: { fields: 'id, parents, trashed' },
          });
        } catch (err) {
          if (err.status === 404) return null;
          throw err;
        }
        if (meta.trashed || !(meta.parents || []).includes(fid)) return null;
        photoParent.set(photoId, fid);
      }
      const res = await call(`${API}/files/${encodeURIComponent(photoId)}`, {
        query: { alt: 'media' },
        raw: true,
      });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`Drive letöltési hiba (${res.status})`);
      return {
        stream: Readable.fromWeb(res.body),
        mime: res.headers.get('content-type') || 'image/jpeg',
      };
    },
  };
}

module.exports = { create };
