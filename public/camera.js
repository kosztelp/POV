'use strict';

(() => {
  const $ = (id) => document.getElementById(id);
  const eventId = location.pathname.split('/')[2];
  const MAX_EDGE = 2048; // a feltöltött kép hosszabb oldala (px)
  const JPEG_QUALITY = 0.88;

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* privát mód */ } },
  };

  function randomId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const a = new Uint8Array(16);
    crypto.getRandomValues(a);
    return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  let deviceId = store.get(`ek-device-${eventId}`);
  if (!deviceId) {
    deviceId = randomId();
    store.set(`ek-device-${eventId}`, deviceId);
  }

  let ev = null;
  let serverRemaining = 0;
  let pending = 0;
  let stream = null;
  let facing = 'environment';
  let started = false;
  let closed = false;
  let guestName = store.get('ek-name') || '';
  let guestEmail = store.get('ek-email') || '';
  let preview = null; // { blob, url } – elkészült, de még el nem döntött kép

  const video = $('video');

  function remaining() {
    return Math.max(0, serverRemaining - pending);
  }

  function render() {
    $('remaining').textContent = remaining();
    $('shutter').disabled = !stream || remaining() <= 0 || closed || !!preview;
    const st = $('status');
    if (pending > 0) {
      st.textContent = navigator.onLine === false
        ? `Nincs internet – ${pending} kép később töltődik fel`
        : `Feltöltés… (${pending})`;
      st.classList.remove('hidden');
    } else {
      st.classList.add('hidden');
    }
    if (ev && remaining() <= 0 && pending === 0 && !closed && !preview) showDone();
  }

  function show(id) {
    for (const x of ['nameBox', 'startBox', 'msgBox']) $(x).classList.toggle('hidden', x !== id);
  }

  function message(title, text, actions = []) {
    $('msgTitle').textContent = title;
    $('msgText').textContent = text;
    const box = $('msgActions');
    box.replaceChildren();
    for (const a of actions) {
      const el = document.createElement(a.href ? 'a' : 'button');
      el.textContent = a.label;
      if (a.href) { el.href = a.href; el.className = 'btn'; }
      if (a.secondary) el.classList.add('secondary');
      if (a.subtle) el.classList.add('subtle');
      if (a.onClick) el.addEventListener('click', a.onClick);
      box.append(el);
    }
    show('msgBox');
  }

  function galleryAction() {
    const actions = [];
    // Privát eseménynél is látja (és törölheti) a saját képeit
    if (ev) actions.push({ label: ev.isAdmin ? 'Galéria' : ev.canViewGallery ? 'Galéria (saját képeid törölhetők)' : 'Saját képeim', href: `/e/${eventId}/galeria`, secondary: true });
    return actions;
  }

  // Szervezői nézet (mindig a lista végén): bejelentkezve egyből az admin felület, különben a jelszavas belépés
  function organizerAction() {
    return ev ? [{ label: 'Szervezői nézet', href: ev.isAdmin ? (ev.adminPath || '/belepes') : '/belepes', secondary: true, subtle: true }] : [];
  }

  // A vendég bármikor javíthatja a saját nevét / e-mail címét
  const hasDetails = () => !!ev;
  const detailsLabel = () => 'Adataim (név, e-mail)';
  function detailsAction(back) {
    return hasDetails() ? [{ label: detailsLabel(), secondary: true, onClick: () => showDetails(back) }] : [];
  }

  // Kilépés a kamerából: leállítjuk, és megmutatjuk, mennyi kép maradt
  function pause() {
    discardPreview();
    stopCamera();
    started = false;
    message(
      'Menü',
      `A kamera szünetel. Még ${remaining()} képet készíthetsz. Bármikor folytathatod – a QR-kódot újra beolvasva is, a megmaradt képeid megmaradnak.` +
        (pending > 0 ? ' A képeid feltöltése még folyamatban van, ezt az oldalt ne zárd be, amíg be nem fejeződik.' : ''),
      [{ label: 'Fotózás folytatása', onClick: startCamera }, ...galleryAction(), ...detailsAction(pause), ...organizerAction()]
    );
  }

  function showDone() {
    stopCamera();
    message(
      'Elfogytak a képeid! 🎉',
      (ev.visibility === 'guests'
        ? 'Köszönjük! Minden képed feltöltődött. A közös galériában megnézheted a többiek fotóit is.'
        : 'Köszönjük! Minden képed feltöltődött, és a szervezőkhöz került.') +
        ' Ha valamelyik nem tetszik, a galériában törölheted, és a helyére újat készíthetsz.',
      [...galleryAction(), ...detailsAction(showDone), ...organizerAction()]
    );
  }

  // ---------- Kamera ----------
  async function startCamera() {
    stopCamera();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return cameraError(new Error('unsupported'));
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1920 } },
      });
      video.srcObject = stream;
      video.classList.toggle('mirror', facing === 'user');
      await video.play().catch(() => {});
      started = true;
      show(null);
    } catch (err) {
      cameraError(err);
    }
    render();
  }

  function stopCamera() {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
  }

  function cameraError(err) {
    console.warn(err);
    const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
    message(
      'Nem sikerült megnyitni a kamerát',
      denied
        ? 'A böngésző nem kapott engedélyt a kamerához. Engedélyezd a böngésző beállításaiban, vagy fotózz a telefon saját kamerájával az alábbi gombbal.'
        : 'Ez a böngésző nem engedi a kamerát közvetlenül használni. Próbáld meg Safariban vagy Chrome-ban megnyitni, vagy fotózz a telefon kamerájával.',
      [
        { label: 'Fotó a telefon kamerájával', onClick: () => $('fileInput').click() },
        { label: 'Újrapróbálás', secondary: true, onClick: startCamera },
      ]
    );
  }

  function canvasToBlob(canvas) {
    return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
  }

  function drawScaled(source, w, h) {
    const scale = Math.min(1, MAX_EDGE / Math.max(w, h));
    const canvas = $('canvas');
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvasToBlob(canvas);
  }

  async function shoot() {
    if (!stream || remaining() <= 0 || closed || preview) return;
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!w || !h) return;
    const flash = $('flash');
    flash.classList.remove('go');
    void flash.offsetWidth;
    flash.classList.add('go');
    if (navigator.vibrate) navigator.vibrate(30);
    const blob = await drawScaled(video, w, h);
    if (blob) await take(blob);
  }

  // Előnézet bekapcsolva: a vendég dönt; kikapcsolva: azonnal feltöltjük
  async function take(blob) {
    if (ev && ev.preview === false) {
      await enqueue(blob);
      if (!started && !closed && remaining() > 0) fileSent();
    } else {
      showPreview(blob);
    }
  }

  function fileSent() {
    message('Kép elküldve', `Még ${remaining()} képet készíthetsz.`, [
      { label: 'Újabb fotó', onClick: () => $('fileInput').click() },
    ]);
  }

  // ---------- Előnézet ----------
  function showPreview(blob) {
    discardPreview();
    preview = { blob, url: URL.createObjectURL(blob) };
    $('previewImg').src = preview.url;
    const left = remaining() - 1;
    $('previewText').textContent = left > 0
      ? `Tetszik? Ha nem, fotózz újat – az nem számít bele. (Megtartva még ${left} képed marad.)`
      : 'Ez az utolsó képed. Tetszik? Ha nem, fotózz újat – az nem számít bele.';
    $('previewBox').classList.remove('hidden');
    // a kép pontosan a gombsor fölött végződjön (a szöveg hossza / safe-area miatt változhat)
    $('previewBox').style.setProperty('--preview-bar', `${document.querySelector('.preview-bar').offsetHeight}px`);
    render();
    $('keep').focus();
  }

  function discardPreview() {
    if (preview) URL.revokeObjectURL(preview.url);
    preview = null;
    $('previewImg').removeAttribute('src');
    $('previewBox').classList.add('hidden');
  }

  async function keepPreview() {
    if (!preview) return;
    const { blob } = preview;
    discardPreview();
    await enqueue(blob);
    if (!started && !closed && remaining() > 0) fileSent();
  }

  function retake() {
    discardPreview();
    render();
    if (!started) $('fileInput').click(); // telefon saját kamerájával fotózott
  }

  async function fromFile(file) {
    if (!file || remaining() <= 0) return;
    let blob = file;
    try {
      const bmp = await createImageBitmap(file);
      blob = (await drawScaled(bmp, bmp.width, bmp.height)) || file;
    } catch {
      /* nem tudtuk dekódolni (pl. HEIC) – eredeti fájl megy fel */
    }
    $('fileInput').value = '';
    await take(blob);
  }

  // ---------- Feltöltés ----------
  async function enqueue(blob) {
    await UploadQueue.add({ clientId: randomId(), eventId, blob, takenAt: Date.now(), name: guestName });
    pending++;
    render();
    pump();
  }

  let pumping = false;
  let backoff = 2000;

  async function pump() {
    if (pumping) return;
    pumping = true;
    try {
      for (;;) {
        const items = await UploadQueue.list(eventId);
        pending = items.length;
        render();
        if (!items.length || closed) break;
        const item = items[0];
        const ok = await uploadOne(item);
        if (!ok) {
          await new Promise((r) => setTimeout(r, backoff));
          backoff = Math.min(backoff * 2, 30000);
        } else {
          backoff = 2000;
        }
      }
    } finally {
      pumping = false;
    }
  }

  // true: kész (sikeres vagy végleg elutasított) – false: később újrapróbáljuk
  async function uploadOne(item) {
    const form = new FormData();
    form.append('device', deviceId);
    form.append('clientId', item.clientId);
    form.append('name', item.name || '');
    form.append('takenAt', String(item.takenAt));
    form.append('photo', item.blob, 'photo.jpg');
    let res;
    try {
      res = await fetch(`/api/events/${eventId}/photos`, { method: 'POST', body: form });
    } catch {
      return false; // hálózati hiba
    }
    if (res.status >= 500 || res.status === 429) return false;
    const data = await res.json().catch(() => ({}));
    if (typeof data.remaining === 'number') serverRemaining = data.remaining + 0;
    if (res.status === 403) {
      // Szünetel: a még fel nem töltött képek a telefonon maradnak, és újraindításkor feltöltődnek
      closed = true;
      stopCamera();
      discardPreview();
      message('A fotózás most szünetel',
        'A szervező szüneteltette vagy lezárta a fotózást, ezért most nem tölthető fel kép. ' +
        'A már elkészült képeid megmaradnak ezen a telefonon: ha a fotózás újraindul, nyisd meg újra ezt az oldalt, és feltöltődnek.',
        [{ label: 'Újratöltés', onClick: () => location.reload() }, ...galleryAction(), ...organizerAction()]);
      return true;
    }
    await UploadQueue.remove(item.clientId);
    // a szerver által visszaadott "remaining" már tartalmazza ezt a képet
    return true;
  }

  // ---------- Indulás ----------
  async function init() {
    let res;
    try {
      res = await fetch(`/api/events/${eventId}?device=${encodeURIComponent(deviceId)}`);
    } catch {
      return message('Nincs internet', 'Kapcsolódj a wifihez vagy mobilnethez, majd töltsd újra az oldalt.', [
        { label: 'Újratöltés', onClick: () => location.reload() },
      ]);
    }
    if (res.status === 404) {
      return message('Nincs ilyen esemény', 'Ellenőrizd, hogy jó QR-kódot olvastál-e be.');
    }
    if (!res.ok) {
      return message('Hiba történt', 'Próbáld újra egy kicsit később.', [
        { label: 'Újratöltés', onClick: () => location.reload() },
      ]);
    }
    ev = await res.json();
    document.title = ev.title;
    $('title').textContent = ev.title;
    serverRemaining = ev.remaining;
    pending = (await UploadQueue.list(eventId)).length;
    adoptServerGuest();

    if (!ev.active) {
      closed = true;
      return message('A fotózás most szünetel', 'Ennél az eseménynél most nem lehet képeket feltölteni. Ha a szervező újraindítja, töltsd újra az oldalt.', [
        { label: 'Újratöltés', onClick: () => location.reload() }, ...galleryAction(), ...organizerAction()]);
    }
    if (pending) pump();
    if (remaining() <= 0) return render();

    syncGuest();
    if (needsDetails()) return showDetails();
    showStart();
  }

  // ---------- Vendég adatai (név, e-mail) ----------
  const askEmail = () => (ev && ev.askEmail) || 'off';
  const emailDoneKey = () => `ek-email-done-${eventId}`;
  const guestSentKey = () => `ek-guest-sent-${eventId}`;
  const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/;

  // Ha a szerveren már van adatunk (pl. a szervező kijavította), azt használjuk
  function adoptServerGuest() {
    // Amit az esemény nem kér, azt nem visszük át automatikusan egy korábbi eseményről
    if (!ev.askName) guestName = '';
    if (askEmail() === 'off') guestEmail = '';
    if (!ev.guest) return;
    if (ev.guest.name) guestName = ev.guest.name;
    guestEmail = ev.guest.email;
    store.set(guestSentKey(), sentData());
    if (guestEmail || askEmail() === 'optional') store.set(emailDoneKey(), '1');
  }

  function sentData() {
    return JSON.stringify({ name: guestName, email: guestEmail });
  }

  function needsDetails() {
    if (ev.askName && !guestName) return true;
    if (askEmail() === 'required' && !guestEmail) return true;
    if (askEmail() === 'optional' && !store.get(emailDoneKey())) return true;
    return false;
  }

  let detailsBack = null; // módosításnál ide térünk vissza
  function showDetails(back = null) {
    detailsBack = typeof back === 'function' ? back : null;
    const editing = !!detailsBack;
    $('nameTitle').textContent = editing ? 'Adataid' : ev.title;
    $('detailsSubmit').textContent = editing ? 'Mentés' : 'Indulhat a fotózás';
    $('cancelDetails').classList.toggle('hidden', !editing);
    // Módosításkor mindig mindkét mező látszik; első belépéskor csak az, amit az esemény kér
    $('nameRow').classList.toggle('hidden', !editing && !ev.askName);
    $('emailRow').classList.toggle('hidden', !editing && askEmail() === 'off');
    $('emailOptional').classList.toggle('hidden', askEmail() === 'required');
    $('emailNote').classList.toggle('hidden', askEmail() === 'off');
    $('emailEmptyNote').classList.toggle('hidden', askEmail() !== 'optional');
    $('nameInput').value = guestName;
    $('emailInput').value = guestEmail;
    $('skipEmail').classList.add('hidden');
    $('detailsError').textContent = '';
    show('nameBox');
    ((ev.askName || editing) && !guestName ? $('nameInput') : $('emailInput')).focus();
  }

  // A vendég adatait elküldjük a szervezőnek (újrapróbálja a következő megnyitáskor, ha nem sikerült)
  async function syncGuest() {
    const data = sentData();
    if (store.get(guestSentKey()) === data) return true;
    if (!guestName && !guestEmail && !store.get(guestSentKey())) return true;
    try {
      const res = await fetch(`/api/events/${eventId}/guest`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ device: deviceId, ...JSON.parse(data) }),
      });
      if (res.ok) store.set(guestSentKey(), data);
      return res.ok;
    } catch {
      return false; // később újrapróbáljuk
    }
  }

  async function submitDetails(skipEmail = false) {
    const name = $('nameInput').value.trim().slice(0, 40);
    const email = $('emailInput').value.trim().toLowerCase();
    const err = $('detailsError');
    err.textContent = '';
    if (ev.askName && !name) {
      err.textContent = 'Kérjük, írd be a neved.';
      return $('nameInput').focus();
    }
    if (email && !EMAIL_RE.test(email)) {
      err.textContent = 'Ez nem tűnik érvényes e-mail címnek.';
      return $('emailInput').focus();
    }
    if (askEmail() !== 'off') {
      if (!email && askEmail() === 'required') {
        err.textContent = 'Az e-mail cím megadása kötelező, erre küldjük el a képeket.';
        return $('emailInput').focus();
      }
      if (!email && !skipEmail) {
        // Üres e-mail: még egyszer felhívjuk rá a figyelmet
        err.textContent = 'Biztosan e-mail nélkül folytatod? Így az esemény után nem kapod meg a képeket.';
        $('skipEmail').classList.remove('hidden');
        return;
      }
    }
    if (name || detailsBack) guestName = name;
    if (askEmail() !== 'off' || detailsBack) guestEmail = email;
    if (askEmail() !== 'off') store.set('ek-email', email);
    if (guestName) store.set('ek-name', guestName);
    store.set(emailDoneKey(), '1');
    if (!detailsBack) {
      syncGuest();
      return showStart();
    }
    $('detailsSubmit').disabled = true;
    const ok = await syncGuest();
    $('detailsSubmit').disabled = false;
    if (!ok) {
      err.textContent = 'Most nem sikerült elküldeni (nincs internet?). Elmentettük, és később automatikusan elküldjük.';
      $('skipEmail').classList.add('hidden');
      setTimeout(detailsBack, 2500);
      return;
    }
    detailsBack();
  }

  function showStart() {
    $('startTitle').textContent = ev.title;
    $('startText').textContent =
      `${remaining()} képet készíthetsz – gondold át, mit örökítesz meg! ` +
      (ev.visibility === 'guests'
        ? 'A képek a közös galériába kerülnek.'
        : 'A képeket csak a szervezők látják.');
    const edit = $('editDetails');
    edit.classList.toggle('hidden', !hasDetails());
    if (hasDetails()) edit.textContent = detailsLabel();
    show('startBox');
  }

  $('nameForm').addEventListener('submit', (e) => {
    e.preventDefault();
    submitDetails(false);
  });
  $('skipEmail').addEventListener('click', () => submitDetails(true));
  $('cancelDetails').addEventListener('click', () => detailsBack && detailsBack());
  $('editDetails').addEventListener('click', () => showDetails(showStart));
  $('startBtn').addEventListener('click', startCamera);
  $('close').addEventListener('click', pause);
  $('shutter').addEventListener('click', shoot);
  $('keep').addEventListener('click', keepPreview);
  $('retake').addEventListener('click', retake);
  $('switch').addEventListener('click', () => {
    facing = facing === 'environment' ? 'user' : 'environment';
    startCamera();
  });
  $('fileInput').addEventListener('change', (e) => fromFile(e.target.files[0]));

  window.addEventListener('online', pump);
  window.addEventListener('beforeunload', (e) => {
    if (pending > 0 && !closed) e.preventDefault();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopCamera();
    else if (started && !closed && remaining() > 0) startCamera();
  });

  init();
})();
