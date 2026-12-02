'use strict';

/*
 * Egyszeri Google bejelentkezés: a végén kiírja a GOOGLE_REFRESH_TOKEN értékét,
 * amit a .env fájlba (vagy a tárhely környezeti változói közé) kell beírni.
 *
 * Előfeltétel: GOOGLE_CLIENT_ID és GOOGLE_CLIENT_SECRET a .env-ben,
 * egy "Desktop app" (Asztali alkalmazás) típusú OAuth klienshez.
 *
 * Futtatás a saját gépeden:  npm run google-auth
 */

const http = require('node:http');
const config = require('../src/config');

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const { clientId, clientSecret } = config.google;

if (!clientId || !clientSecret) {
  console.error('Hiányzik a GOOGLE_CLIENT_ID vagy a GOOGLE_CLIENT_SECRET a .env fájlból.');
  process.exit(1);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, redirectUri);
  const code = url.searchParams.get('code');
  const error = url.searchParams.get('error');
  if (!code && !error) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  if (error) {
    res.end(`<h2>Hiba: ${error.replace(/[<>&]/g, '')}</h2>`);
    console.error('Google hiba:', error);
    server.close();
    return;
  }
  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });
    const data = await tokenRes.json();
    if (!tokenRes.ok || !data.refresh_token) {
      throw new Error(JSON.stringify(data));
    }
    res.end('<h2>Kész! Visszamehetsz a terminálba.</h2>');
    console.log('\nSikeres bejelentkezés. Írd be ezt a .env fájlba:\n');
    console.log(`GOOGLE_REFRESH_TOKEN=${data.refresh_token}\n`);
  } catch (err) {
    res.end('<h2>Nem sikerült a token lekérése, nézd meg a terminált.</h2>');
    console.error('Token hiba:', err.message);
  } finally {
    server.close();
  }
});

let redirectUri;
server.listen(0, '127.0.0.1', () => {
  redirectUri = `http://127.0.0.1:${server.address().port}`;
  const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  auth.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPE,
    access_type: 'offline',
    prompt: 'consent',
  }).toString();
  console.log('Nyisd meg ezt a linket a böngészőben, és lépj be azzal a Google-fiókkal,');
  console.log('amelyiknek a Drive-jára a képeket menteni szeretnéd:\n');
  console.log(auth.toString(), '\n');
});
