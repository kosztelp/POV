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
  console.log(`${config.appName} fut: http://localhost:${config.port}  (tárhely: ${storage.kind})`);
  console.log(`Szervezői felület: http://localhost:${config.port}/admin`);
});
