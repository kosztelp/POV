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

  // Egyszerű vonalas ikonok (saját rajz), és a Drive háromszög-jele
  const ICONS = {
    camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.5-4 3-6 6.5-6s6 2 6.5 6"/><circle cx="17" cy="9" r="2.5"/><path d="M17 14c2.5 0 4 1.6 4.5 4.5"/>',
    lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    eye: '<path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4.5 4-7 8-7s7 2.5 8 7"/>',
    images: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    print: '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>',
    download: '<path d="M12 3v12m-5-5 5 5 5-5M4 21h16"/>',
    copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    gear: '<path d="M19.0 10.3 L21.5 10.6 L21.5 13.4 L19.0 13.7 L18.2 15.7 L19.7 17.7 L17.7 19.7 L15.7 18.2 L13.7 19.0 L13.4 21.5 L10.6 21.5 L10.3 19.0 L8.3 18.2 L6.3 19.7 L4.3 17.7 L5.8 15.7 L5.0 13.7 L2.5 13.4 L2.5 10.6 L5.0 10.3 L5.8 8.3 L4.3 6.3 L6.3 4.3 L8.3 5.8 L10.3 5.0 L10.6 2.5 L13.4 2.5 L13.7 5.0 L15.7 5.8 L17.7 4.3 L19.7 6.3 L18.2 8.3Z"/><circle cx="12" cy="12" r="3.2"/>',
    drive: '<path fill="#00ac47" stroke="none" d="M8 0l4 7-8 14-4-7z"/><path fill="#ffba00" stroke="none" d="M8 0h8l8 14h-8z"/><path fill="#2684fc" stroke="none" d="M4 21l4-7h16l-4 7z"/>',
  };
  function icon(name) {
    const span = document.createElement('span');
    span.className = 'ico';
    const vb = name === 'drive' ? '0 0 24 21' : '0 0 24 24';
    // statikus, saját ikonkészlet – nincs benne felhasználói adat
    span.innerHTML = `<svg viewBox="${vb}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
    return span;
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

  fetch('/api/app').then((r) => r.json()).then((d) => {
    const when = new Date(d.startedAt).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest' });
    $('version').textContent = `Verzió: ${d.version} · a szerver indult: ${when}`;
  }).catch(() => {});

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

    const photoNum = h('b', { class: 'big-num' }, '–');
    api(`/api/admin/events/${ev.id}`).then((d) => { photoNum.textContent = d.photoCount; }).catch(() => {});

    const form = h('form', { class: 'form-grid' },
      h('div', {}, h('label', {}, 'Név'), h('input', { name: 'title', value: ev.title, maxlength: 80, required: true })),
      codeField(ev),
      h('div', {}, h('label', {}, 'Képek / vendég'), h('input', { name: 'maxShots', type: 'number', min: 1, max: 100, value: ev.maxShots })),
      h('div', {}, h('label', {}, 'Láthatóság'),
        h('select', { name: 'visibility' },
          h('option', { value: 'organizer', selected: ev.visibility === 'organizer' }, 'Csak a szervező'),
          h('option', { value: 'guests', selected: ev.visibility === 'guests' }, 'A vendégek is'))),
      h('div', {},
        h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'askName', checked: ev.askName }), 'Név bekérése'),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'preview', checked: ev.preview !== false }), 'Előnézet, újrafotózás')),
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
            askName: f.get('askName') === 'on',
            preview: f.get('preview') === 'on',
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

    // Fotózás nyitva / szünetel – egy kattintással a kártya tetején
    const toggleMsg = h('span', { class: 'muted small' });
    const toggle = h('button', {
      type: 'button', role: 'switch', 'aria-checked': String(!!ev.active),
      class: ev.active ? 'live-toggle on' : 'live-toggle',
      title: ev.active ? 'Kattints a szüneteltetéshez' : 'Kattints a fotózás indításához',
    },
    h('span', { class: 'live-track' }, h('span', { class: 'live-knob' })),
    h('span', { class: 'live-text' },
      h('b', {}, ev.active ? 'Fotózás folyamatban' : 'Fotózás szünetel'),
      h('small', {}, ev.active ? 'A vendégek most tudnak fotózni' : 'A vendégek most nem tudnak fotózni')));
    toggle.addEventListener('click', async () => {
      if (ev.active && !confirm(`Szünetelteted a fotózást („${ev.title}”)?\nA vendégek addig nem tudnak képet feltölteni, amíg újra el nem indítod.`)) return;
      toggle.disabled = true;
      toggleMsg.textContent = 'Mentés…';
      try {
        await api(`/api/admin/events/${ev.id}`, { method: 'PATCH', body: { active: !ev.active } });
        loadEvents();
      } catch (err) {
        toggle.disabled = false;
        toggleMsg.textContent = `Hiba: ${err.message}`;
      }
    });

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
    const guestNum = h('b', { class: 'big-num' }, '–');
    const emailNum = h('b', { class: 'big-num' }, '–');
    const copyBtn = h('button', { type: 'button', class: 'secondary', disabled: true }, icon('copy'), 'E-mail címek másolása');
    let emails = [];
    const guestList = h('div', { class: 'guest-list' });
    const guestEditor = h('details', { class: 'guest-editor' },
      h('summary', {}, 'Vendéglista megtekintése és javítása'),
      h('p', { class: 'muted small' }, 'Ha valaki elírta a nevét vagy az e-mail címét, itt kijavíthatod. ' +
        'Olyan vendéget is felvehetsz, aki nem adta meg az adatait (pl. utólag elkérted).'),
      guestList);
    const loadGuests = () => api(`/api/admin/events/${ev.id}/guests`).then((d) => {
      emails = d.emails;
      guestNum.textContent = d.guests.length;
      emailNum.textContent = emails.length;
      guestInfo.textContent = '';
      copyBtn.disabled = emails.length === 0;
      renderGuests(d.guests);
    }).catch(() => { guestInfo.textContent = 'A vendéglistát nem sikerült betölteni.'; });
    guestInfo.className = 'muted small';

    function guestLine(g) {
      const isNew = !g;
      g = g || { name: '', email: '', photos: 0 };
      const name = h('input', { value: g.name, maxlength: 40, placeholder: 'Név', 'aria-label': 'Név' });
      const email = h('input', { value: g.email, type: 'email', maxlength: 254, placeholder: 'E-mail cím', 'aria-label': 'E-mail cím' });
      const msg = h('span', { class: 'muted small guest-msg' });
      const saveBtn = h('button', { type: 'button', class: isNew ? '' : 'secondary', disabled: !isNew }, isNew ? 'Hozzáadás' : 'Mentés');
      const changed = () => { saveBtn.disabled = !isNew && name.value.trim() === g.name && email.value.trim() === g.email; msg.textContent = ''; };
      name.addEventListener('input', changed);
      email.addEventListener('input', changed);
      saveBtn.addEventListener('click', async () => {
        msg.textContent = 'Mentés…';
        try {
          const body = { name: name.value, email: email.value };
          if (isNew) await api(`/api/admin/events/${ev.id}/guests`, { method: 'POST', body });
          else await api(`/api/admin/events/${ev.id}/guests/${encodeURIComponent(g.id)}`, { method: 'PATCH', body });
          await loadGuests();
        } catch (err) {
          msg.textContent = `Hiba: ${err.message}`;
        }
      });
      const actions = [saveBtn];
      if (!isNew) {
        actions.push(h('button', {
          type: 'button', class: 'danger', onclick: async () => {
            if (!confirm(`Törlöd a vendéglistáról: ${g.name || g.email}?\n(A képei megmaradnak.)`)) return;
            try {
              await api(`/api/admin/events/${ev.id}/guests/${encodeURIComponent(g.id)}`, { method: 'DELETE' });
              await loadGuests();
            } catch (err) { msg.textContent = `Hiba: ${err.message}`; }
          },
        }, 'Törlés'));
      }
      const info = isNew ? 'Új vendég' : `${g.photos} kép${g.manual ? ' · kézzel felvéve' : ''}`;
      return h('div', { class: isNew ? 'guest-line new' : 'guest-line' },
        name, email, h('span', { class: 'muted small guest-info' }, info), h('div', { class: 'guest-actions' }, actions), msg);
    }

    function renderGuests(guests) {
      guestList.replaceChildren(
        ...(guests.length ? guests.map((g) => guestLine(g)) : [h('p', { class: 'muted' }, 'Még senki nem adott meg adatot.')]),
        guestLine(null));
    }
    loadGuests();
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(emails.join(', '));
        guestInfo.textContent = `${emails.length} cím a vágólapon – illeszd be a levél „Titkos másolat” (BCC) mezőjébe.`;
      } catch {
        prompt('Másold ki a címeket:', emails.join(', '));
      }
    });
    const chip = (ico, text, off) => h('span', { class: off ? 'chip off' : 'chip' }, icon(ico), text);
    const chips = h('div', { class: 'chips' },
      chip('camera', `${ev.maxShots} kép / vendég`),
      ev.visibility === 'guests' ? chip('users', 'A vendégek is látják') : chip('lock', 'Csak te látod'),
      ev.preview === false ? chip('bolt', 'Előnézet nélkül') : chip('eye', 'Előnézettel'),
      chip('user', ev.askName ? 'Nevet kér' : 'Nevet nem kér', !ev.askName),
      chip('mail', { off: 'E-mailt nem kér', optional: 'E-mail: nem kötelező', required: 'E-mail: kötelező' }[ev.askEmail || 'off'],
        (ev.askEmail || 'off') === 'off'));
    const copied = h('span', { class: 'copied', 'aria-live': 'polite' });
    const copyBtnLink = h('button', { type: 'button', class: 'copy-icon', title: 'Link másolása', 'aria-label': 'Link másolása' }, icon('copy'));
    copyBtnLink.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(ev.url);
      } catch {
        return prompt('Másold ki a linket:', ev.url);
      }
      copyBtnLink.replaceChildren(icon('check'));
      copyBtnLink.classList.add('done');
      copied.textContent = 'Kimásolva';
      setTimeout(() => {
        copyBtnLink.replaceChildren(icon('copy'));
        copyBtnLink.classList.remove('done');
        copied.textContent = '';
      }, 1800);
    });

    const gearBtn = h('button', {
      type: 'button', class: 'gear-btn', title: 'Beállítások', 'aria-label': 'Beállítások', 'aria-expanded': 'false',
      'aria-controls': `settings-${ev.id}`, onclick: () => toggleSettings(),
    }, icon('gear'));
    function toggleSettings(open) {
      const box = document.getElementById(`settings-${ev.id}`);
      const show = open ?? box.classList.contains('hidden');
      box.classList.toggle('hidden', !show);
      gearBtn.classList.toggle('active', show);
      gearBtn.setAttribute('aria-expanded', String(show));
    }

    return h('div', { class: 'card event-card' },
      gearBtn,
      h('div', { class: 'event-top' }, h('h2', {}, ev.title), h('div', { class: 'live-row' }, toggle, toggleMsg)),
      h('div', { class: 'settings hidden', id: `settings-${ev.id}` },
        h('div', { class: 'settings-head' }, h('h3', {}, 'Beállítások'),
          h('button', { type: 'button', class: 'secondary', onclick: () => toggleSettings(false) }, 'Bezárás')),
        form,
        h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { type: 'button', onclick: save }, 'Mentés'), saveMsg),
        h('div', { class: 'row', style: 'margin-top:18px;padding-top:14px;border-top:1px solid var(--line)' },
          h('button', { type: 'button', class: 'danger', onclick: remove }, 'Esemény törlése'),
          h('span', { class: 'muted' }, ev.storageUrl
            ? 'A Drive-mappa a képekkel együtt a Drive kukájába kerül (30 napig visszaállítható).'
            : 'Az esemény és a képei véglegesen törlődnek a gépről.')),
      ),
      chips,
      urlWarning(ev.url),
      h('div', { class: 'panels' },
        h('section', { class: 'panel share' },
          h('h3', {}, 'Megosztás'),
          h('div', { class: 'share-body' },
            qr,
            h('div', { class: 'share-info' },
              h('div', { class: 'link-box' }, h('code', { class: 'link' }, ev.url), copyBtnLink, copied),
              h('p', { class: 'code-line' }, 'Csatlakozási kód: ',
                ev.code ? h('b', { class: 'join-code' }, ev.code) : h('span', { class: 'muted' }, 'nincs')),
              ev.code ? h('p', { class: 'muted small' }, `A vendég a ${new URL(ev.url).host} oldalon beírva is csatlakozhat.`) : null,
              h('div', { class: 'row' },
                h('a', { class: 'btn', href: `${ADMIN_BASE}/nyomtatas/${ev.id}`, target: '_blank' }, icon('print'), 'Nyomtatható kártya'),
                h('a', { class: 'btn secondary', href: `/api/admin/events/${ev.id}/qr.png` }, icon('download'), 'QR (PNG)'))))),
        h('section', { class: 'panel' },
          h('h3', {}, 'Képek'),
          h('div', { class: 'stats' },
            h('div', { class: 'stat-tile' }, photoNum, h('span', { class: 'stat-label' }, 'feltöltött kép'))),
          h('div', { class: 'row' },
            h('a', { class: 'btn secondary', href: `/e/${ev.id}` }, icon('camera'), 'Kamera'),
            h('a', { class: 'btn secondary', href: `/e/${ev.id}/galeria` }, icon('images'), 'Galéria'),
            ev.storageUrl ? h('a', { class: 'btn secondary drive-btn', href: ev.storageUrl, target: '_blank', rel: 'noopener' }, icon('drive'), 'Google Drive') : null)),
        h('section', { class: 'panel' },
          h('h3', {}, 'Vendégek'),
          h('div', { class: 'stats' },
            h('div', { class: 'stat-tile' }, guestNum, h('span', { class: 'stat-label' }, 'vendég adott meg adatot')),
            h('div', { class: 'stat-tile' }, emailNum, h('span', { class: 'stat-label' }, 'e-mail cím'))),
          h('div', { class: 'row' },
            copyBtn,
            h('a', { class: 'btn secondary', href: `/api/admin/events/${ev.id}/guests.csv` }, icon('download'), 'Vendéglista (CSV)')),
          guestInfo,
          guestEditor)),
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
          preview: f.get('preview') === 'on',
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
