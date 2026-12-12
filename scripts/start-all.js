'use strict';

/*
 * Egy kattintásos indító: cloudflared tunnel + app + böngésző.
 * Windowson az Inditas.bat futtatja. Minden fájl a projekt mappáján belül marad.
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
process.chdir(ROOT);
const config = require('../src/config');
const PORT = config.port;
const isWin = process.platform === 'win32';

const CF_FILE = path.join(ROOT, isWin ? 'cloudflared.exe' : 'cloudflared');
const CF_URL = {
  win32: 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe',
  linux: 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64',
}[process.platform];

const children = [];
let stopping = false;

function log(msg) {
  console.log(`[indító] ${msg}`);
}

function stopAll(code = 0) {
  if (stopping) return;
  stopping = true;
  log('Leállítás…');
  for (const c of children) {
    try {
      c.kill();
    } catch {
      /* már leállt */
    }
  }
  setTimeout(() => process.exit(code), 500);
}
process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));
process.on('SIGHUP', () => stopAll(0));

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: 'inherit', shell: isWin });
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} kilépési kód: ${code}`))));
  });
}

async function ensureDeps() {
  if (fs.existsSync(path.join(ROOT, 'node_modules', 'express'))) return;
  log('Függőségek telepítése (npm install)…');
  await run(isWin ? 'npm.cmd' : 'npm', ['install']);
}

async function ensureCloudflared() {
  if (fs.existsSync(CF_FILE)) return;
  if (!CF_URL) {
    throw new Error(`Ezen a rendszeren (${process.platform}) a cloudflared-et kézzel kell a projekt mappájába tenni: ${CF_FILE}`);
  }
  log('cloudflared letöltése a projekt mappájába…');
  const res = await fetch(CF_URL);
  if (!res.ok) throw new Error(`Letöltési hiba: ${res.status}`);
  fs.writeFileSync(CF_FILE, Buffer.from(await res.arrayBuffer()));
  if (!isWin) fs.chmodSync(CF_FILE, 0o755);
}

function startTunnel() {
  return new Promise((resolve, reject) => {
    log('Tunnel indítása (ez 5-15 másodperc)…');
    const cf = spawn(CF_FILE, ['tunnel', '--no-autoupdate', '--url', `http://localhost:${PORT}`], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    children.push(cf);
    let url = null;
    let buf = '';
    const timer = setTimeout(() => reject(new Error('A tunnel 60 másodperc alatt sem indult el.')), 60_000);
    const onData = (chunk) => {
      buf += chunk.toString();
      const lines = buf.split(/\r?\n/);
      buf = lines.pop();
      for (const line of lines) {
        if (/\bERR\b/.test(line)) console.log(`[cloudflared] ${line}`);
        if (!url) {
          const m = line.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
          if (m) url = m[0];
        }
        if (url && /Registered tunnel connection/.test(line)) {
          clearTimeout(timer);
          resolve(url);
        }
      }
    };
    cf.stdout.on('data', onData);
    cf.stderr.on('data', onData);
    cf.on('exit', (code) => {
      clearTimeout(timer);
      if (!stopping) {
        log(`A tunnel leállt (kód: ${code}).`);
        if (url) stopAll(1);
        else reject(new Error('A cloudflared nem indult el.'));
      }
    });
  });
}

function startApp(url) {
  const app = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    stdio: 'inherit',
    env: { ...process.env, EK_TUNNEL_URL: url },
  });
  children.push(app);
  app.on('exit', (code) => {
    if (!stopping) {
      log(`Az app leállt (kód: ${code}).`);
      stopAll(1);
    }
  });
}

// A quick tunnel címe a regisztráció után még néhány másodpercig nem feloldható (DNS).
// Ha a böngésző túl korán nyitja meg, a hibát megjegyzi – ezért megvárjuk, amíg tényleg elérhető.
async function waitUntilReachable(url, timeoutMs = 90_000) {
  const until = Date.now() + timeoutMs;
  let tries = 0;
  while (Date.now() < until && !stopping) {
    tries++;
    try {
      const res = await fetch(`${url}/api/app`, { signal: AbortSignal.timeout(5000) });
      if (res.ok) return true;
    } catch {
      /* még nem érhető el */
    }
    if (tries === 3) log('A cím még nem érhető el, várakozás (ez akár egy percig is tarthat)…');
    await new Promise((r) => setTimeout(r, 2000));
  }
  return false;
}

function openBrowser(url) {
  const [cmd, args] = isWin
    ? ['cmd', ['/c', 'start', '""', url]]
    : process.platform === 'darwin'
      ? ['open', [url]]
      : ['xdg-open', [url]];
  try {
    spawn(cmd, args, { stdio: 'ignore', detached: true }).unref();
  } catch {
    /* nincs böngésző – a cím ki van írva */
  }
}

(async () => {
  try {
    await ensureDeps();
    await ensureCloudflared();
    const url = await startTunnel();
    startApp(url);
    const line = '='.repeat(64);
    console.log(`\n${line}\n  Az app címe:       ${url}\n  Szervezői felület: ${url}${config.adminPath}\n\n  Leállítás: zárd be ezt az ablakot, vagy nyomj Ctrl+C-t.\n${line}\n`);
    if (await waitUntilReachable(url)) {
      log('A cím elérhető.');
      if (!process.env.EK_NO_BROWSER) openBrowser(`${url}${config.adminPath}`);
    } else if (!stopping) {
      log('A cím 90 másodperc alatt sem lett elérhető. Próbáld megnyitni kézzel a fenti címet, vagy indítsd újra.');
    }
  } catch (err) {
    console.error(`\n[indító] HIBA: ${err.message}\n`);
    stopAll(1);
  }
})();
