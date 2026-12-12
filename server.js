'use strict';

const config = require('./src/config');
const { createStorage } = require('./src/storage');
const { createApp } = require('./src/app');

if (!config.adminPassword) {
  console.warn('FIGYELEM: nincs ADMIN_PASSWORD beállítva – a szervezői felület nem lesz elérhető.');
}

const storage = createStorage();
const app = createApp(storage);

app.listen(config.port, () => {
  const base = config.publicUrl || `http://localhost:${config.port}`;
  console.log(`${config.appName} fut: ${base}  (tárhely: ${storage.kind})`);
  console.log(`Szervezői felület: ${base}${config.adminPath}`);
});
