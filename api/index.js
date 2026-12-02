'use strict';

// Belépési pont a Vercel szerver nélküli futtatásához (lásd vercel.json és README).
// A helyi futtatás továbbra is a server.js-en keresztül történik.
const { createStorage } = require('../src/storage');
const { createApp } = require('../src/app');

module.exports = createApp(createStorage());
