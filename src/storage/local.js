'use strict';

// Helyi lemezes tárhely – fejlesztéshez és teszteléshez.

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

function create(dataDir) {
  const root = path.resolve(dataDir, 'events');

  const eventDir = (id) => path.join(root, id);
  const eventFile = (id) => path.join(eventDir(id), 'event.json');
  const indexFile = (id) => path.join(eventDir(id), 'photos.json');
  const guestsFile = (id) => path.join(eventDir(id), 'guests.json');

  async function readJson(file, fallback) {
    try {
      return JSON.parse(await fsp.readFile(file, 'utf8'));
    } catch (err) {
      if (err.code === 'ENOENT') return fallback;
      throw err;
    }
  }

  async function writeJson(file, data) {
    const tmp = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(data, null, 2));
    await fsp.rename(tmp, file);
  }

  return {
    kind: 'local',

    async listEvents() {
      let ids;
      try {
        ids = await fsp.readdir(root);
      } catch (err) {
        if (err.code === 'ENOENT') return [];
        throw err;
      }
      const events = [];
      for (const id of ids) {
        const ev = await readJson(eventFile(id), null);
        if (ev) events.push(ev);
      }
      return events.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    async getEvent(id) {
      return readJson(eventFile(id), null);
    },

    async createEvent(event) {
      await fsp.mkdir(path.join(eventDir(event.id), 'photos'), { recursive: true });
      await writeJson(eventFile(event.id), event);
      await writeJson(indexFile(event.id), []);
      return event;
    },

    async updateEvent(id, patch) {
      const ev = await readJson(eventFile(id), null);
      if (!ev) throw new Error('not found');
      const next = { ...ev, ...patch, id: ev.id };
      await writeJson(eventFile(id), next);
      return next;
    },

    async getGuests(eventId) {
      return readJson(guestsFile(eventId), []);
    },

    async saveGuests(eventId, guests) {
      await writeJson(guestsFile(eventId), guests);
    },

    async findEventByCode(code) {
      const events = await this.listEvents();
      return events.find((e) => e.code === code) || null;
    },

    async deleteEvent(id) {
      await fsp.rm(eventDir(id), { recursive: true, force: true });
    },

    async countPhotosByDevice(eventId, deviceId) {
      const list = await readJson(indexFile(eventId), []);
      return list.filter((p) => p.deviceId === deviceId).length;
    },

    async hasPhoto(eventId, clientId) {
      const list = await readJson(indexFile(eventId), []);
      return list.some((p) => p.clientId === clientId);
    },

    async addPhoto(eventId, photo) {
      const id = crypto.randomBytes(8).toString('hex');
      const file = path.join(eventDir(eventId), 'photos', `${id}.${photo.ext}`);
      await fsp.writeFile(file, photo.buffer);
      const list = await readJson(indexFile(eventId), []);
      list.push({
        id,
        name: photo.fileName,
        file: path.basename(file),
        mime: photo.mime,
        deviceId: photo.deviceId,
        clientId: photo.clientId,
        guestName: photo.guestName || '',
        createdAt: new Date().toISOString(),
      });
      await writeJson(indexFile(eventId), list);
      return { id };
    },

    async listPhotos(eventId) {
      const list = await readJson(indexFile(eventId), []);
      return list.map(({ id, name, guestName, deviceId, createdAt }) => ({ id, name, guestName, deviceId, createdAt }));
    },

    async deletePhoto(eventId, photoId) {
      const list = await readJson(indexFile(eventId), []);
      const p = list.find((x) => x.id === photoId);
      if (!p) return false;
      await writeJson(indexFile(eventId), list.filter((x) => x.id !== photoId));
      await fsp.rm(path.join(eventDir(eventId), 'photos', p.file), { force: true });
      return true;
    },

    async getPhoto(eventId, photoId) {
      const list = await readJson(indexFile(eventId), []);
      const p = list.find((x) => x.id === photoId);
      if (!p) return null;
      return {
        stream: fs.createReadStream(path.join(eventDir(eventId), 'photos', p.file)),
        mime: p.mime,
      };
    },
  };
}

module.exports = { create };
