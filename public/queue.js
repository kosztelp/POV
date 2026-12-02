'use strict';

// Feltöltési sor: a képek IndexedDB-be kerülnek, így rossz térerőnél vagy
// újratöltés után sem vesznek el. Ha az IndexedDB nem érhető el, memóriában tárol.
window.UploadQueue = (() => {
  const DB = 'ek-queue';
  const STORE = 'photos';
  let dbPromise = null;
  const memory = new Map();

  function open() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve) => {
        try {
          const req = indexedDB.open(DB, 1);
          req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'clientId' });
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      });
    }
    return dbPromise;
  }

  function run(db, mode, fn) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const result = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(result && 'result' in result ? result.result : undefined);
      tx.onerror = () => reject(tx.error);
    });
  }

  return {
    async add(item) {
      const db = await open();
      if (!db) return void memory.set(item.clientId, item);
      try {
        await run(db, 'readwrite', (s) => s.put(item));
      } catch {
        memory.set(item.clientId, item);
      }
    },
    async list(eventId) {
      const db = await open();
      let items = [...memory.values()];
      if (db) {
        try {
          items = items.concat((await run(db, 'readonly', (s) => s.getAll())) || []);
        } catch {
          /* marad a memória */
        }
      }
      return items.filter((i) => i.eventId === eventId).sort((a, b) => a.takenAt - b.takenAt);
    },
    async remove(clientId) {
      memory.delete(clientId);
      const db = await open();
      if (db) {
        try {
          await run(db, 'readwrite', (s) => s.delete(clientId));
        } catch {
          /* nem kritikus */
        }
      }
    },
  };
})();
