'use strict';

const path = require('node:path');

// Minden fájl a projekt mappáján belül marad, akárhonnan indítják az appot.
const ROOT = path.resolve(__dirname, '..');

// .env betöltése a projekt mappájából, ha van (Node >= 20.12 beépített funkció)
try {
  process.loadEnvFile(path.join(ROOT, '.env'));
} catch {
  /* nincs .env fájl – környezeti változókból dolgozunk */
}

function adminPath(raw) {
  const p = '/' + String(raw || 'admin').trim().replace(/^\/+|\/+$/g, '');
  if (!/^\/[A-Za-z0-9_-]{3,64}$/.test(p) || ['/api', '/static', '/e'].includes(p)) {
    throw new Error(`Érvénytelen ADMIN_PATH: "${raw}" (3–64 betű, szám, kötőjel vagy aláhúzás, pl. szervezo-k7m2)`);
  }
  return p;
}

const config = {
  appName: process.env.APP_NAME || 'Eseménykamera',
  port: Number(process.env.PORT) || 3000,
  contactEmail: process.env.CONTACT_EMAIL || '',
  // EK_TUNNEL_URL: az indító (scripts/start-all.js) állítja be a tunnel címére
  publicUrl: (process.env.EK_TUNNEL_URL || process.env.PUBLIC_URL || '').replace(/\/+$/, ''),
  // A szervezői felület címe (pl. /szervezo-k7m2). Csak betű, szám, kötőjel, aláhúzás.
  adminPath: adminPath(process.env.ADMIN_PATH),
  adminPassword: process.env.ADMIN_PASSWORD || '',
  sessionSecret: process.env.SESSION_SECRET || process.env.ADMIN_PASSWORD || '',
  storage: process.env.STORAGE || 'local',
  dataDir: path.resolve(ROOT, process.env.DATA_DIR || 'data'),
  maxUploadBytes: 15 * 1024 * 1024,
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID || '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
    refreshToken: process.env.GOOGLE_REFRESH_TOKEN || '',
    rootFolderName: process.env.GOOGLE_ROOT_FOLDER_NAME || 'Eseménykamera',
  },
};

module.exports = config;
