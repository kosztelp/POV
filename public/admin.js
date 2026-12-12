'use strict';

(() => {
  const $ = (id) => document.getElementById(id);
  // A szervezői felület saját címe (ADMIN_PATH), erről nyílik a nyomtatási oldal is
  const ADMIN_BASE = location.pathname.replace(/\/+$/, '');

  function h(tag, attrs = {}, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === false || v == null) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
    for (const c of children.flat()) if (c != null) el.append(c);
    return el;
  }

  async function api(path, opts = {}) {
    const res = await fetch(path, {
      ...opts,
      headers: opts.body ? { 'content-type': 'application/json' } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && path !== '/api/admin/login') showLogin();
    if (!res.ok) throw Object.assign(new Error(data.error || res.statusText), { status: res.status, data });
    return data;
  }

  function errorText(err, prefix) {
    if (err.message === 'google_auth_expired') {
      return `${prefix}: lejárt a Google-bejelentkezés (Testing módban 7 naponta lejár). ` +
        'Állítsd le az appot, futtasd a pov mappában: npm run google-auth, az új GOOGLE_REFRESH_TOKEN sort ' +
        'írd be a .env-be a régi helyére, majd indítsd újra az appot.';
    }
    return `${prefix}: ${err.message}`;
  }

  function showLogin() {
    $('loginForm').classList.remove('hidden');
    $('dash').classList.add('hidden');
    $('logout').classList.add('hidden');
  }

  async function showDash() {
    $('loginForm').classList.add('hidden');
    $('dash').classList.remove('hidden');
    $('logout').classList.remove('hidden');
    await loadEvents();
  }

  const STORAGE_LABEL = {
    gdrive: 'A képek a Google Drive-odra mentődnek („Eseménykamera” mappa).',
    local: 'A képek a szerver saját lemezére mentődnek (helyi/teszt mód).',
  };

  async function loadEvents() {
    const box = $('events');
    box.replaceChildren(h('p', { class: 'muted' }, 'Események betöltése…'));
    try {
      const { events } = await api('/api/admin/events');
      box.replaceChildren(
        ...(events.length ? events.map(eventCard) : [h('p', { class: 'muted' }, 'Még nincs esemény.')])
      );
    } catch (err) {
      box.replaceChildren(h('p', { class: 'error' }, errorText(err, 'Nem sikerült betölteni az eseményeket')));
    }
  }

  // A telefon csak nyilvános HTTPS címen tudja megnyitni a kamerát
  function urlWarning(url) {
    let u;
    try { u = new URL(url); } catch { return null; }
    const local = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u.hostname);
    if (local) {
      return h('p', { class: 'error' },
        '⚠ Ez a cím csak ezen a gépen működik, a telefon nem tudja megnyitni, így a QR-kód sem. ' +
        'Nyisd meg az admin oldalt a nyilvános (https://…) címen, vagy állítsd be a PUBLIC_URL-t a .env-ben.');
    }
    if (u.protocol !== 'https:') {
      return h('p', { class: 'error' },
        '⚠ A cím nem https://-sel kezdődik, ezért a telefon nem engedi a kamerát. Állítsd be a PUBLIC_URL-t a .env-ben a https:// címre.');
    }
    return null;
  }

  function codeField(ev) {
    return h('div', {},
      h('label', {}, 'Csatlakozási kód'),
      h('input', { name: 'code', value: ev.code || '', maxlength: 12, placeholder: 'nem kötelező, pl. ANNA26', class: 'code-field' }));
  }

  function eventCard(ev) {
    const qr = h('div', { class: 'qr' });
    fetch(`/api/admin/events/${ev.id}/qr.svg`).then((r) => r.text()).then((svg) => {
      // a QR-kódot a saját szerverünk generálja, csak <svg>-t tartalmaz
      qr.innerHTML = svg;
    });

    const count = h('span', { class: 'muted' }, '');
    api(`/api/admin/events/${ev.id}`).then((d) => { count.textContent = `${d.photoCount} kép feltöltve`; }).catch(() => {});

    const form = h('form', { class: 'form-grid' },
      h('div', {}, h('label', {}, 'Név'), h('input', { name: 'title', value: ev.title, maxlength: 80, required: true })),
      codeField(ev),
      h('div', {}, h('label', {}, 'Képek / vendég'), h('input', { name: 'maxShots', type: 'number', min: 1, max: 100, value: ev.maxShots })),
      h('div', {}, h('label', {}, 'Láthatóság'),
        h('select', { name: 'visibility' },
          h('option', { value: 'organizer', selected: ev.visibility === 'organizer' }, 'Csak a szervező'),
          h('option', { value: 'guests', selected: ev.visibility === 'guests' }, 'A vendégek is'))),
      h('div', {},
        h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'active', checked: ev.active }), 'Fotózás nyitva'),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'askName', checked: ev.askName }), 'Név bekérése')),
      h('div', {}, h('label', {}, 'E-mail cím bekérése'),
        h('select', { name: 'askEmail' },
          h('option', { value: 'off', selected: (ev.askEmail || 'off') === 'off' }, 'Ne kérje'),
          h('option', { value: 'optional', selected: ev.askEmail === 'optional' }, 'Kérje, üresen hagyható'),
          h('option', { value: 'required', selected: ev.askEmail === 'required' }, 'Kötelező'))),
    );
    const saveMsg = h('span', { class: 'muted' });
    const save = async () => {
      const f = new FormData(form);
      saveMsg.textContent = 'Mentés…';
      try {
        await api(`/api/admin/events/${ev.id}`, {
          method: 'PATCH',
          body: {
            title: f.get('title'),
            maxShots: Number(f.get('maxShots')),
            visibility: f.get('visibility'),
            active: f.get('active') === 'on',
            askName: f.get('askName') === 'on',
            askEmail: f.get('askEmail'),
            code: f.get('code'),
          },
        });
        saveMsg.textContent = 'Mentve ✓';
        loadEvents();
      } catch (err) {
        saveMsg.textContent = `Hiba: ${(err.data && err.data.error) || err.message}`;
      }
    };

    const remove = async () => {
      const typed = prompt(
        `Biztosan törlöd ezt az eseményt: „${ev.title}”?\n\n` +
        'A QR-kódja ezután nem fog működni. A megerősítéshez írd be: TÖRLÉS'
      );
      if (typed === null) return;
      if (typed.trim().toUpperCase() !== 'TÖRLÉS') {
        alert('Nem történt törlés (a megerősítő szó nem egyezett).');
        return;
      }
      try {
        await api(`/api/admin/events/${ev.id}`, { method: 'DELETE' });
        loadEvents();
      } catch (err) {
        alert(`Nem sikerült törölni: ${err.message}`);
      }
    };

    // Vendégek (név, e-mail): darabszám, másolás, CSV-export
    const guestInfo = h('span', { class: 'muted' }, 'Vendéglista betöltése…');
    const copyBtn = h('button', { type: 'button', class: 'secondary', disabled: true }, 'E-mail címek másolása');
    const guestRow = h('div', { class: 'row', style: 'margin-top:10px' },
      copyBtn,
      h('a', { class: 'btn secondary', href: `/api/admin/events/${ev.id}/guests.csv` }, 'Vendéglista letöltése (CSV)'),
      guestInfo);
    let emails = [];
    api(`/api/admin/events/${ev.id}/guests`).then((d) => {
      emails = d.emails;
      guestInfo.textContent = `${d.guests.length} vendég adott meg adatot · ${emails.length} e-mail cím`;
      copyBtn.disabled = emails.length === 0;
    }).catch(() => { guestInfo.textContent = 'A vendéglistát nem sikerült betölteni.'; });
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(emails.join(', '));
        guestInfo.textContent = `${emails.length} cím a vágólapon – illeszd be a levél „Titkos másolat” (BCC) mezőjébe.`;
      } catch {
        prompt('Másold ki a címeket:', emails.join(', '));
      }
    });
    const emailLabel = { off: '', optional: ' · e-mailt kér (nem kötelező)', required: ' · e-mailt kér (kötelező)' }[ev.askEmail || 'off'];

    return h('div', { class: 'card' },
      h('div', { class: 'event-head' },
        h('div', {},
          h('h2', {}, ev.title, ' ', h('span', { class: ev.active ? 'badge' : 'badge off' }, ev.active ? 'nyitva' : 'lezárva')),
          h('p', { class: 'muted' },
            `${ev.maxShots} kép / vendég · `,
            ev.visibility === 'guests' ? 'a vendégek is látják' : 'csak te látod', emailLabel, ' · ', count),
          h('p', {}, h('code', { class: 'link' }, ev.url)),
          h('p', {}, 'Csatlakozási kód: ',
            ev.code ? h('b', { class: 'join-code' }, ev.code) : h('span', { class: 'muted' }, 'nincs (a Beállításoknál adhatsz meg)'),
            ev.code ? h('span', { class: 'muted' }, ` · a kezdőlapon (${new URL(ev.url).host}) beírva is működik`) : null),
          urlWarning(ev.url),
          h('div', { class: 'row' },
            h('button', { type: 'button', class: 'secondary', onclick: () => navigator.clipboard.writeText(ev.url) }, 'Link másolása'),
            h('a', { class: 'btn secondary', href: `/e/${ev.id}` }, 'Kamera'),
            h('a', { class: 'btn secondary', href: `/e/${ev.id}/galeria` }, 'Galéria'),
            ev.storageUrl ? h('a', { class: 'btn secondary', href: ev.storageUrl, target: '_blank', rel: 'noopener' }, 'Drive mappa') : null,
          ),
          h('div', { class: 'row', style: 'margin-top:10px' },
            h('a', { class: 'btn', href: `${ADMIN_BASE}/nyomtatas/${ev.id}`, target: '_blank' }, 'Nyomtatható kártya'),
            h('a', { class: 'btn secondary', href: `/api/admin/events/${ev.id}/qr.png` }, 'QR letöltése (PNG)'),
          ),
          guestRow,
        ),
        qr,
      ),
      h('details', { style: 'margin-top:12px' },
        h('summary', {}, 'Beállítások módosítása'),
        form,
        h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { type: 'button', onclick: save }, 'Mentés'), saveMsg),
        h('div', { class: 'row', style: 'margin-top:18px;padding-top:14px;border-top:1px solid var(--line)' },
          h('button', { type: 'button', class: 'danger', onclick: remove }, 'Esemény törlése'),
          h('span', { class: 'muted' }, ev.storageUrl
            ? 'A Drive-mappa a képekkel együtt a Drive kukájába kerül (30 napig visszaállítható).'
            : 'Az esemény és a képei véglegesen törlődnek a gépről.')),
      ),
    );
  }

  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('loginError').textContent = '';
    try {
      await api('/api/admin/login', { method: 'POST', body: { password: $('password').value } });
      $('password').value = '';
      init();
    } catch (err) {
      $('loginError').textContent =
        err.message === 'no_admin_password' ? 'A szerveren nincs beállítva ADMIN_PASSWORD.' : 'Hibás jelszó.';
    }
  });

  $('logout').addEventListener('click', async () => {
    await api('/api/admin/logout', { method: 'POST' });
    showLogin();
  });

  $('createForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    $('createError').textContent = '';
    try {
      await api('/api/admin/events', {
        method: 'POST',
        body: {
          title: f.get('title'),
          maxShots: Number(f.get('maxShots')),
          visibility: f.get('visibility'),
          askName: f.get('askName') === 'on',
          askEmail: f.get('askEmail'),
          ...(f.get('code') ? { code: f.get('code') } : {}),
        },
      });
      e.target.reset();
      loadEvents();
    } catch (err) {
      $('createError').textContent = err.message === 'google_auth_expired'
        ? errorText(err, 'Nem sikerült létrehozni')
        : err.data && err.data.error ? err.data.error : `Hiba: ${err.message}`;
    }
  });

  async function init() {
    const me = await api('/api/admin/me');
    $('storageInfo').textContent = STORAGE_LABEL[me.storage] || '';
    if (me.admin) showDash();
    else showLogin();
  }

  init();
})();
