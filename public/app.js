/* BEBE APP — front end */
(() => {
  'use strict';

  const KEY_STORE = 'bebe-writer-key';
  const ROLE_STORE = 'bebe-role';
  const app = document.getElementById('app');

  const S = {
    key: null,          // writer key (only while he's logged in on this phone)
    data: null,         // last /api/state response
    view: 'home',       // login | pin | home | category | letter | (writer tabs)
    tab: 'write',       // writer: write | letters | openwhen | settings
    letter: null,
    cat: null,          // open "Open When…" section id
    previewHer: false,
    draft: null,
    pushOn: false,
    pin: '',
    editingCat: null,
  };

  /* ---------------- utilities ---------------- */
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  function storeGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
  function storeSet(k, v) { try { localStorage.setItem(k, v); } catch {} }
  function storeDel(k) { try { localStorage.removeItem(k); } catch {} }

  let toastTimer;
  function toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
  }

  async function api(path, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (S.key) headers['x-bebe-key'] = S.key;
    if (opts.json !== undefined) {
      headers['content-type'] = 'application/json';
      opts.body = JSON.stringify(opts.json);
    }
    const res = await fetch(path, { method: opts.method || 'GET', headers, body: opts.body });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
    return data;
  }

  const fmtDay = (t) => new Date(t).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const fmtShort = (t) => new Date(t).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const fmtTime = (t) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

  function relDay(t) {
    const d = new Date(t); const today = new Date();
    const start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diff = Math.round((start(d) - start(today)) / 86400000);
    if (diff === 0) return `Today, ${fmtTime(t)}`;
    if (diff === 1) return `Tomorrow, ${fmtTime(t)}`;
    if (diff === -1) return `Yesterday, ${fmtTime(t)}`;
    return fmtShort(t);
  }

  function letterTitle(m) {
    if (m.title) return m.title;
    const first = (m.body || '').trim().split('\n')[0];
    if (first) return first.length > 48 ? first.slice(0, 46) + '…' : first;
    if (m.verseRef) return m.verseRef;
    if (m.photos && m.photos.length) return 'A little something';
    return 'A letter for you';
  }

  function icons(m) {
    const t = [];
    if (m.verse) t.push('Scripture');
    if (m.photos && m.photos.length) t.push('Photos');
    if (m.link) t.push('Song');
    return t.length ? `<span class="tags">${t.join(' · ')}</span>` : '';
  }

  const catById = (id) => (S.data.categories || []).find((c) => c.id === id);
  const dailyLetters = () => S.data.messages.filter((m) => !m.categoryId);
  const catLetters = (id) => S.data.messages.filter((m) => m.categoryId === id).sort((a, b) => a.unlockAt - b.unlockAt);
  const isWriter = () => S.data && S.data.role === 'me';

  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

  function b64uToBytes(s) {
    s = s.replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  }

  /* ---------------- start up ---------------- */
  function readWriterKeyFromUrl() {
    const url = new URL(location.href);
    let key = url.searchParams.get('me');
    const hash = new URLSearchParams(location.hash.slice(1));
    if (!key && hash.get('me')) key = hash.get('me');
    if (key) {
      storeSet(KEY_STORE, key);
      storeSet(ROLE_STORE, 'me');
      url.searchParams.delete('me');
      history.replaceState(null, '', url.pathname + (url.search || ''));
    }
    return key || storeGet(KEY_STORE);
  }

  async function init() {
    S.key = readWriterKeyFromUrl();
    const openId = new URL(location.href).searchParams.get('open');
    if (openId) history.replaceState(null, '', '/');

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
      navigator.serviceWorker.addEventListener('message', (e) => {
        if (e.data && e.data.type === 'open' && e.data.url) handleOpenUrl(e.data.url);
      });
    }

    try {
      await load();
    } catch (e) {
      app.innerHTML = `<div class="empty"><span class="big">♥</span>Couldn't load right now.<br>${esc(e.message)}<br><br><button class="btn" onclick="location.reload()">Try again</button></div>`;
      return;
    }

    if (S.key && S.data.role !== 'me') {
      // The saved key doesn't work anymore.
      storeDel(KEY_STORE);
      S.key = null;
      if (storeGet(ROLE_STORE) === 'me') storeDel(ROLE_STORE);
    }
    setManifest();

    const role = storeGet(ROLE_STORE);
    if (role === 'me' && S.key) S.view = S.tab;
    else if (role === 'her') S.view = 'home';
    else S.view = 'login';

    await refreshPushState();

    if (openId && S.view === 'home') {
      const m = S.data.messages.find((x) => x.id === openId);
      if (m) return openLetter(m, { animate: false });
    }
    render();

    document.addEventListener('visibilitychange', async () => {
      if (document.visibilityState === 'visible' && ['home', 'letters', 'login', 'category'].includes(S.view)) {
        try { await load(); render(); } catch {}
      }
    });
  }

  function setManifest() {
    document.getElementById('manifest-link').href = S.key ? '/api/manifest?me=' + encodeURIComponent(S.key) : '/api/manifest';
  }

  function handleOpenUrl(url) {
    const id = new URL(url, location.origin).searchParams.get('open');
    load().then(() => {
      const m = id && S.data.messages.find((x) => x.id === id);
      if (m && !isWriter()) { storeSet(ROLE_STORE, 'her'); openLetter(m, { animate: false }); } else render();
    }).catch(() => {});
  }

  async function load() {
    S.data = await api('/api/state');
    if (isWriter() && !S.draft) S.draft = newDraft();
    updateBadge();
  }

  function updateBadge() {
    if (!S.data || S.data.role !== 'her') return;
    const unread = dailyLetters().filter((m) => !m.openedAt).length;
    try {
      if (unread && navigator.setAppBadge) navigator.setAppBadge(unread);
      else if (navigator.clearAppBadge) navigator.clearAppBadge();
    } catch {}
  }

  /* ---------------- notifications ---------------- */
  async function refreshPushState() {
    S.pushOn = false;
    if (!pushSupported() || Notification.permission !== 'granted') return;
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        S.pushOn = true;
        api('/api/subscribe', { method: 'POST', json: { subscription: sub.toJSON() } }).catch(() => {});
      }
    } catch {}
  }

  async function enablePush() {
    if (!pushSupported()) {
      toast(isIOS() ? 'Add BEBE APP to your Home Screen first' : 'This browser can’t do notifications.');
      return false;
    }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { toast('Notifications are turned off in Settings.'); return false; }
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(S.data.vapidPublicKey) });
    }
    await api('/api/subscribe', { method: 'POST', json: { subscription: sub.toJSON() } });
    S.pushOn = true;
    return true;
  }

  function notifyCardHTML(forHer) {
    if (S.pushOn) return '';
    if (isIOS() && !isStandalone()) {
      if (forHer) return '';
      return `<div class="card notice"><div class="ico">📲</div><div>
        <p><b>To get notifications on this phone:</b></p>
        <p>Tap the <b>Share</b> button <span aria-hidden="true">⬆️</span> at the bottom of Safari, choose <b>Add to Home Screen</b>, then open <b>BEBE</b> from your home screen.</p>
      </div></div>`;
    }
    if (!pushSupported()) return '';
    if (Notification.permission === 'denied') {
      return forHer ? '' : `<div class="card notice"><div class="ico">🔕</div><div><p>Notifications are turned off for BEBE APP. You can turn them on in your phone’s Settings.</p></div></div>`;
    }
    return `<div class="card notice"><div class="ico">🔔</div><div>
      <p><b>${forHer ? 'Want to know the moment a new letter arrives?' : 'Get notified on this phone'}</b></p>
      <button class="btn small" data-act="enable-push">Turn on notifications</button>
    </div></div>`;
  }

  /* ---------------- rendering ---------------- */
  function render() {
    window.scrollTo(0, 0);
    clearInterval(countdownTimer);
    if (!S.data) return;
    if (S.view === 'login') return renderLogin();
    if (S.view === 'pin') return renderPin();
    if (S.view === 'letter' && S.letter) return renderLetter();
    if (S.view === 'category' && S.cat) return renderCategory();
    if (isWriter() && !S.previewHer) return renderWriter();
    return renderHerHome();
  }

  function header(right = '') {
    return `<header class="top"><div class="logo" id="logo">♥</div><div class="brand">BEBE APP</div><div class="spacer"></div>${right}</header>`;
  }
  const switchBtn = () => `<button class="icon-btn" data-act="switch" aria-label="Switch who’s using the app" title="Switch">⇄</button>`;

  function faceHTML(photo, fallback) {
    return photo
      ? `<div class="face"><img src="/api/photos/${esc(photo)}" alt=""></div>`
      : `<div class="face empty-face">${fallback}</div>`;
  }

  /* ----- login ----- */
  function renderLogin() {
    const d = S.data;
    app.innerHTML = `<section class="login">
      <div class="login-logo">♥</div>
      <div class="brand big">BEBE APP</div>
      <p class="login-sub">Who’s here?</p>
      <button class="who" data-act="pick-her">
        ${faceHTML(d.herPhoto, '♥')}
        <span class="who-name">YO MY BEBE</span>
      </button>
      <button class="who" data-act="pick-me">
        ${faceHTML(d.myPhoto, '♥')}
        <span class="who-name">IM YO BEBE</span>
      </button>
    </section>`;
  }

  function renderPin(error = '') {
    const d = S.data;
    const dots = [0, 1, 2, 3].map((i) => `<span class="dot ${i < S.pin.length ? 'on' : ''}"></span>`).join('');
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'];
    app.innerHTML = `<button class="back" data-act="to-login">‹ Back</button>
      <section class="login pin-screen">
        ${faceHTML(d.myPhoto, '♥')}
        <div class="brand big">IM YO BEBE</div>
        ${d.hasPin ? `<p class="login-sub">Enter your PIN</p>
          <div class="dots ${error ? 'shake' : ''}">${dots}</div>
          <p class="pin-error">${esc(error)}</p>
          <div class="keypad">${keys.map((k) => k === '' ? '<span></span>' : `<button class="key" data-act="pin-key" data-k="${k}" aria-label="${k === '⌫' ? 'Delete' : k}">${k}</button>`).join('')}</div>`
        : `<div class="card" style="text-align:left;margin-top:16px"><p class="h3">No PIN yet</p><p class="muted">Open your private writer link on your phone, then set your PIN under <b>Settings</b>.</p></div>`}
      </section>`;
  }

  async function pinKey(k) {
    if (k === '⌫') S.pin = S.pin.slice(0, -1);
    else if (S.pin.length < 4) S.pin += k;
    renderPin();
    if (S.pin.length !== 4) return;
    const pin = S.pin;
    S.pin = '';
    try {
      const r = await api('/api/login', { method: 'POST', json: { pin } });
      S.key = r.key;
      storeSet(KEY_STORE, r.key);
      storeSet(ROLE_STORE, 'me');
      setManifest();
      await load();
      S.draft = newDraft();
      S.tab = 'write'; S.view = 'write';
      render();
      toast('Welcome back');
    } catch (e) {
      renderPin(e.message);
    }
  }

  async function switchUser() {
    if (isWriter() && !S.data.hasPin) {
      S.tab = 'settings'; S.view = 'settings'; render();
      return toast('Set your PIN first so you can log back in');
    }
    if (S.key) {
      // Log out of the writer side on this phone.
      S.key = null;
      storeDel(KEY_STORE);
      setManifest();
    }
    storeDel(ROLE_STORE);
    S.previewHer = false; S.letter = null; S.cat = null; S.draft = null;
    try { await load(); } catch {}
    S.view = 'login';
    render();
  }

  /* ----- her home ----- */
  let countdownTimer;
  function herMessages() {
    const now = Date.now();
    return dailyLetters().filter((m) => m.unlockAt <= now).sort((a, b) => b.unlockAt - a.unlockAt);
  }
  function herNextUnlock() {
    if (S.data.role === 'her') return S.data.nextUnlockAt;
    if (!S.data.showCountdown) return null;
    const future = dailyLetters().filter((m) => m.unlockAt > Date.now()).map((m) => m.unlockAt);
    return future.length ? Math.min(...future) : null;
  }

  function letterItem(m, back) {
    return `<button class="letter-item ${m.openedAt ? '' : 'unread'}" data-act="open" data-id="${m.id}" data-back="${back}">
      <div class="mini-env"></div>
      <div class="meta"><div class="t">${esc(letterTitle(m))}</div>${back === 'home' ? `<div class="d">${esc(fmtDay(m.unlockAt))}</div>` : ''}</div>
      
    </button>`;
  }

  function openWhenHTML() {
    const cats = S.data.categories || [];
    if (!cats.length) return '';
    return `<h2 class="section-title">Open When…</h2>
      <div class="ow-grid">${cats.map((c) => {
        const n = catLetters(c.id).length;
        return `<button class="ow-tile" data-act="open-cat" data-id="${c.id}">
          <span class="em">${esc(c.emoji)}</span><span class="nm">${esc(c.name)}</span>
          <span class="ct">${n ? `${n} letter${n === 1 ? '' : 's'}` : 'Coming soon'}</span></button>`;
      }).join('')}</div>`;
  }

  function renderHerHome() {
    const msgs = herMessages();
    const unread = msgs.filter((m) => !m.openedAt);
    const newest = unread[0];
    const next = herNextUnlock();
    const name = S.data.herName || 'Bebe';

    let html = '';
    if (S.previewHer) html += `<div class="preview-bar"><span>👀 Previewing what she sees</span><button data-act="end-preview">Done</button></div>`;
    html += header(S.previewHer ? '' : switchBtn());
    html += `<section class="hello">${S.data.herPhoto ? `<div class="hello-face">${faceHTML(S.data.herPhoto, '')}</div>` : ''}<p class="hi">Hi ${esc(name)}</p>
      <p class="sub">${newest ? (unread.length > 1 ? `You have ${unread.length} new letters` : 'You have a new letter') : msgs.length ? 'Every letter is yours to keep.' : 'Something sweet is on its way.'}</p></section>`;

    if (newest) {
      html += `<div class="envelope-wrap">
        <button class="envelope" data-act="open-env" data-id="${newest.id}" aria-label="Open your new letter">
          <div class="env-back"></div>
          <div class="env-letter">For you ♥</div>
          <div class="env-front"></div>
          <div class="env-flap"></div>
          <div class="seal">♥</div>
        </button>
        <div class="tap-hint">Tap the seal</div>
        <div class="slide-open" id="slider" hidden>
          <div class="slide-fill"></div>
          <span class="slide-label">Slide to open</span>
          <div class="slide-knob" aria-label="Slide to open">♥</div>
        </div>
      </div>`;
    }

    if (next) {
      html += `<div class="card countdown"><p class="label">Your next letter arrives in</p><p class="time" id="countdown">${countdownText(next)}</p></div>`;
    }

    if (S.data.role === 'her') html += notifyCardHTML(true);

    html += openWhenHTML();

    html += `<h2 class="section-title">Your letters</h2>`;
    if (!msgs.length) {
      html += `<div class="card empty"><span class="big">♥</span>No letters yet.<br>When one arrives, it will show up right here.</div>`;
    } else {
      html += `<div class="letter-list">` + msgs.map((m) => letterItem(m, 'home')).join('') + `</div>`;
    }
    app.innerHTML = html;

    if (next) {
      countdownTimer = setInterval(() => {
        const el = document.getElementById('countdown');
        if (!el) return clearInterval(countdownTimer);
        if (next <= Date.now()) {
          clearInterval(countdownTimer);
          load().then(render).catch(() => {});
          return;
        }
        el.textContent = countdownText(next);
      }, 1000);
    }
  }

  function renderCategory() {
    const c = catById(S.cat);
    if (!c) { S.view = 'home'; return render(); }
    const letters = catLetters(c.id);
    let html = '';
    if (S.previewHer) html += `<div class="preview-bar"><span>👀 Previewing what she sees</span><button data-act="end-preview">Done</button></div>`;
    html += `<button class="back" data-act="cat-back">‹ Back</button>
      <section class="cat-head"><div class="cat-em">${esc(c.emoji)}</div><p class="cat-kicker">Open When…</p><h1 class="cat-name">${esc(c.name)}</h1></section>`;
    html += letters.length
      ? `<p class="note-hint">Tap a note to unfold it</p><div class="note-grid">${letters.map((m, i) => {
          const look = noteLook(i);
          const tilt = [-4, 3, -2, 5, -3, 2][i % 6];
          return `<button class="note-tile ${m.openedAt ? '' : 'unread'}" data-act="open-note" data-id="${m.id}" data-i="${i}" style="--tilt:${tilt}deg">
            <div class="note-mini" data-style="${look.style}" data-color="${look.color}" data-label="${esc(letterTitle(m))}"></div></button>`;
        }).join('')}</div>`
      : `<div class="card empty"><span class="big">♥</span>Notes are coming soon.</div>`;
    app.innerHTML = html;
    $$('.note-mini').forEach((el) => {
      const size = el.clientWidth || 120;
      el.appendChild(BebeFX.buildFold({ w: size, h: size, style: el.dataset.style, color: el.dataset.color, label: el.dataset.label }).el);
    });
  }

  /* ---------------- sticky notes (Open When) ---------------- */
  const NOTE_COLORS = ['#fbe9a6', '#f9d3d6', '#e4d7f1', '#d5ecd9', '#fcdcc6'];
  function noteLook(i) {
    const n = BebeFX.ENTRANCE_NAMES;
    return {
      style: BebeFX.STYLES[i % BebeFX.STYLES.length],
      color: NOTE_COLORS[(i * 2 + Math.floor(i / 5)) % NOTE_COLORS.length],
      entrance: n[(i * 3 + 1) % n.length],
    };
  }
  function hashOf(str) {
    let h = 0;
    for (const ch of String(str || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return h;
  }

  function stickyHTML(m) {
    const cat = m.categoryId && catById(m.categoryId);
    const photos = m.photos || [];
    return `<div class="tape"></div>
      <div class="sticky-scroll">
        ${cat ? `<p class="sticky-kicker">Open when… ${esc(cat.name)}</p>` : ''}
        ${m.title ? `<h3 class="sticky-title">${esc(m.title)}</h3>` : ''}
        ${m.body && m.body.trim() ? `<div class="sticky-body">${esc(m.body.trim())}</div>` : ''}
        ${m.verse ? `<div class="sticky-verse"><div class="v">${esc(m.verse)}</div>${m.verseRef ? `<div class="r">${esc(m.verseRef)}</div>` : ''}</div>` : ''}
        ${photos.length ? `<div class="sticky-photos">${photos.map((p, i) => `<img src="/api/photos/${p}" alt="" data-act="zoom" style="--r:${[-3, 2, -1, 3][i % 4]}deg">`).join('')}</div>` : ''}
        ${m.link ? (embedFor(m.link) || '') + `<a class="link-btn" href="${esc(m.link)}" target="_blank" rel="noopener">♪ <span>${esc(linkLabel(m.link))}</span></a>` : ''}
        <div class="sticky-heart">♥</div>
      </div>`;
  }

  function makeOverlay() {
    const ov = document.createElement('div');
    ov.className = 'fold-overlay';
    ov.innerHTML = '<div class="fold-holder"></div><button class="fold-close" aria-label="Close" hidden>×</button>';
    document.body.appendChild(ov);
    requestAnimationFrame(() => ov.classList.add('show'));
    return ov;
  }

  function closeOverlay(ov, after) {
    ov.classList.remove('show');
    ov.classList.add('hide');
    setTimeout(() => { ov.remove(); if (after) after(); }, 380);
  }

  let noteBusy = false;
  async function openNote(m, i) {
    if (noteBusy || !m) return;
    noteBusy = true;
    const look = noteLook(Math.max(0, i));
    const ov = makeOverlay();
    const holder = ov.querySelector('.fold-holder');
    const W = Math.round(Math.min(window.innerWidth * 0.86, 380));

    // Measure the finished note so the folded paper is exactly its size.
    const note = document.createElement('div');
    note.className = 'sticky';
    note.style.setProperty('--note', look.color);
    note.style.width = W + 'px';
    note.innerHTML = stickyHTML(m);
    note.style.visibility = 'hidden';
    holder.appendChild(note);
    const H = BebeFX.SQUARE_STYLES.includes(look.style)
      ? W
      : Math.round(Math.max(W * 0.9, Math.min(note.scrollHeight + 4, window.innerHeight * 0.74)));
    note.style.height = H + 'px';

    const fold = BebeFX.buildFold({ w: W, h: H, style: look.style, color: look.color, label: letterTitle(m) });
    holder.appendChild(fold.el);
    await BebeFX.enter(holder, look.entrance);
    await BebeFX.wait(250);
    await fold.unfold();

    note.style.visibility = 'visible';
    note.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 380, easing: 'ease', fill: 'forwards' });
    note.querySelector('.sticky-scroll').animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 650, delay: 150, easing: 'ease', fill: 'both' });
    setTimeout(() => fold.el.remove(), 400);
    BebeFX.confetti({ count: 36, heartsOnly: true, duration: 2600 });

    if (!m._draft && !m.openedAt && m.id && S.data.role === 'her') {
      m.openedAt = Date.now();
      api(`/api/messages/${m.id}/open`, { method: 'POST' }).catch(() => {});
    }

    const close = ov.querySelector('.fold-close');
    close.hidden = false;
    const done = () => closeOverlay(ov, () => { noteBusy = false; if (S.view === 'category') renderCategory(); });
    close.addEventListener('click', done);
    ov.addEventListener('click', (e) => { if (e.target === ov) done(); });
  }

  /* ---------------- daily letter: tap the seal, slide to open, unfold ---------------- */
  function unseal(envelope, m) {
    envelope.classList.add('unsealed');
    const wrap = envelope.closest('.envelope-wrap');
    const hint = wrap.querySelector('.tap-hint');
    const track = wrap.querySelector('#slider');
    const flap = envelope.querySelector('.env-flap');
    const letter = envelope.querySelector('.env-letter');
    hint.classList.add('gone');
    setTimeout(() => { track.hidden = false; requestAnimationFrame(() => track.classList.add('show')); }, 450);
    BebeFX.slider(track, {
      onProgress(p) {
        flap.style.transition = 'none';
        letter.style.transition = 'none';
        flap.style.transform = `rotateX(${p * 180}deg)`;
        flap.style.zIndex = p > 0.5 ? 0 : 3;
        letter.style.zIndex = p > 0.5 ? 2 : '';
        letter.style.transform = `translateY(${-p * 22}%)`;
      },
      onDone() {
        flap.style.transition = '';
        letter.style.transition = '';
        flap.style.transform = '';
        letter.style.transform = '';
        envelope.classList.add('opening');
        setTimeout(() => ceremonyOpen(m), 1000);
      },
    });
  }

  let ceremonyBusy = false;
  async function ceremonyOpen(m) {
    if (ceremonyBusy) return;
    ceremonyBusy = true;
    const ov = makeOverlay();
    ov.classList.add('letter-mode');
    const holder = ov.querySelector('.fold-holder');
    const W = Math.round(Math.min(window.innerWidth * 0.84, 400));
    const H = Math.round(Math.min(window.innerHeight * 0.66, W * 1.32));
    // Each daily letter is folded its own way.
    const LETTER_FOLDS = ['tri', 'petal', 'quarter', 'accordion'];
    const style = LETTER_FOLDS[hashOf(m.id || m.title) % LETTER_FOLDS.length];
    const fold = BebeFX.buildFold({ w: W, h: H, style, color: '#fffdf9', lines: true, label: m.title || 'For you ♥', labelFont: 'serif' });
    fold.el.classList.add('letter-paper');
    holder.appendChild(fold.el);
    holder.animate([{ transform: 'translateY(40vh) scale(.6)', opacity: 0 }, { transform: 'none', opacity: 1 }],
      { duration: 650, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards' });
    await BebeFX.wait(700);
    await fold.unfold({ speed: 1.05 });
    BebeFX.confetti({ count: 170 });
    await BebeFX.wait(250);
    openLetter(m, { animate: false, back: 'home' });
    closeOverlay(ov, () => { ceremonyBusy = false; });
  }

  function countdownText(t) {
    let s = Math.max(0, Math.floor((t - Date.now()) / 1000));
    const d = Math.floor(s / 86400); s -= d * 86400;
    const h = Math.floor(s / 3600); s -= h * 3600;
    const m = Math.floor(s / 60); s -= m * 60;
    if (d) return `${d}d ${h}h ${m}m`;
    if (h) return `${h}h ${m}m ${s}s`;
    return `${m}m ${s}s`;
  }

  /* ----- a letter ----- */
  function openLetter(m, { animate = true, back } = {}) {
    S.letter = m;
    S.letterBack = back || (isWriter() && !S.previewHer ? S.tab : 'home');
    S.view = 'letter';
    render();
    if (animate) hearts();
    if (!m.openedAt && m.id && S.data.role === 'her') {
      m.openedAt = Date.now();
      updateBadge();
      api(`/api/messages/${m.id}/open`, { method: 'POST' }).catch(() => {});
    }
  }

  function embedFor(link) {
    let u;
    try { u = new URL(link); } catch { return null; }
    const host = u.hostname.replace(/^www\.|^m\./, '');
    let yt = null;
    if (host === 'youtu.be') yt = u.pathname.slice(1);
    else if (host.endsWith('youtube.com')) {
      if (u.searchParams.get('v')) yt = u.searchParams.get('v');
      else { const p = u.pathname.match(/^\/(shorts|embed|live)\/([\w-]+)/); if (p) yt = p[2]; }
    }
    if (yt && /^[\w-]{6,}$/.test(yt)) return `<div class="media"><iframe class="yt" src="https://www.youtube.com/embed/${yt}?rel=0&playsinline=1" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe></div>`;
    if (host === 'open.spotify.com') {
      const p = u.pathname.match(/(track|album|playlist|episode|show)\/(\w+)/);
      if (p) return `<div class="media"><iframe src="https://open.spotify.com/embed/${p[1]}/${p[2]}" height="${p[1] === 'track' ? 152 : 352}" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" loading="lazy"></iframe></div>`;
    }
    if (host === 'music.apple.com') {
      return `<div class="media"><iframe src="https://embed.music.apple.com${u.pathname}${u.search}" height="${u.searchParams.get('i') ? 175 : 450}" allow="autoplay *; encrypted-media *; fullscreen *" sandbox="allow-forms allow-popups allow-same-origin allow-scripts allow-top-navigation-by-user-activation"></iframe></div>`;
    }
    return null;
  }

  function linkLabel(link) {
    if (/spotify\.com/i.test(link)) return 'Open in Spotify';
    if (/music\.apple\.com/i.test(link)) return 'Open in Apple Music';
    if (/youtu\.?be/i.test(link)) return 'Open in YouTube';
    return 'Play the song I picked for you';
  }

  // Split a letter into greeting, paragraphs and sign-off so each can be styled.
  function letterParts(text) {
    const paras = String(text || '').replace(/\r/g, '').trim().split(/\n\s*\n+/).map((p) => p.trim()).filter(Boolean);
    let greeting = '', signoff = '';
    if (paras.length > 1 && paras[0].length <= 60 && !paras[0].includes('\n') && /[,!:—-]$/.test(paras[0])) greeting = paras.shift();
    if (paras.length > 1) {
      const last = paras[paras.length - 1];
      if (last.length <= 48 && last.split('\n').length <= 2) signoff = paras.pop();
    }
    return { greeting, paras, signoff };
  }

  function renderLetter() {
    const m = S.letter;
    const photos = m.photos || [];
    const cat = m.categoryId && catById(m.categoryId);
    let html = '';
    if (S.previewHer || m._draft) html += `<div class="preview-bar"><span>👀 ${m._draft ? 'Preview of your letter' : 'Previewing what she sees'}</span><button data-act="letter-back">Done</button></div>`;
    else html += `<button class="back" data-act="letter-back">‹ Back</button>`;

    const { greeting, paras, signoff } = letterParts(m.body);
    const embed = m.link ? embedFor(m.link) : null;
    const flourish = `<div class="flourish" aria-hidden="true"><span></span><i>♥</i><span></span></div>`;

    html += `<article class="letter">
      <div class="letter-seal" aria-hidden="true">♥</div>
      <header class="letter-head">
        <p class="letter-date">${cat ? `${esc(cat.emoji)} Open When… ${esc(cat.name)}` : esc(fmtDay(m.unlockAt || Date.now()))}</p>
        ${m.title ? `<h2 class="letter-title">${esc(m.title)}</h2>` : ''}
        ${flourish}
      </header>
      ${greeting ? `<p class="letter-greeting">${esc(greeting)}</p>` : ''}
      ${paras.length ? `<div class="letter-body">${paras.map((p) => `<p>${esc(p)}</p>`).join('')}</div>` : ''}
      ${m.verse ? `<figure class="letter-verse">
          <div class="verse-rule" aria-hidden="true"><span></span><i>✦</i><span></span></div>
          <blockquote>${esc(m.verse)}</blockquote>
          ${m.verseRef ? `<figcaption>${esc(m.verseRef)}</figcaption>` : ''}
          <div class="verse-rule" aria-hidden="true"><span></span><i>✦</i><span></span></div>
        </figure>` : ''}
      ${photos.length ? `<div class="letter-photos ${photos.length === 1 ? 'one' : ''}">${photos.map((p, i) => `<figure style="--r:${photos.length === 1 ? 0 : [-2.5, 2, -1.5, 3][i % 4]}deg"><img src="/api/photos/${p}" alt="" loading="lazy" data-act="zoom"></figure>`).join('')}</div>` : ''}
      ${m.link ? `<div class="letter-song">
          <p class="song-label">♪ A song for you</p>
          ${embed || ''}
          <a class="song-open" href="${esc(m.link)}" target="_blank" rel="noopener">${esc(linkLabel(m.link))} ›</a>
        </div>` : ''}
      ${signoff ? `<p class="letter-signoff">${esc(signoff)}</p>` : ''}
      <div class="letter-end" aria-hidden="true">♥</div>
    </article>`;
    app.innerHTML = html;
  }

  function hearts() {
    const box = document.createElement('div');
    box.className = 'burst';
    const colors = ['#6e1f33', '#b97a80', '#b8935a', '#8c2f45'];
    for (let i = 0; i < 16; i++) {
      const s = document.createElement('span');
      s.textContent = '♥';
      s.style.color = colors[i % colors.length];
      s.style.left = Math.random() * 100 + 'vw';
      s.style.animationDelay = Math.random() * 0.8 + 's';
      s.style.fontSize = 12 + Math.random() * 14 + 'px';
      box.appendChild(s);
    }
    document.body.appendChild(box);
    setTimeout(() => box.remove(), 3800);
  }

  /* ---------------- writer ---------------- */
  function newDraft(categoryId = null) {
    return { id: null, categoryId, title: '', body: '', verse: '', verseRef: '', photos: [], link: '',
      showVerse: !!categoryId, showPhotos: false, showLink: false,
      when: 'tomorrow', tomorrowTime: '08:00', custom: defaultCustom() };
  }
  function defaultCustom() {
    const d = new Date(Date.now() + 86400000);
    d.setHours(8, 0, 0, 0);
    return toLocalInput(d);
  }
  function toLocalInput(d) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  function draftUnlockAt(d) {
    if (d.categoryId) return Date.now();
    if (d.when === 'now') return Date.now();
    if (d.when === 'tomorrow') {
      const [h, m] = (d.tomorrowTime || '08:00').split(':').map(Number);
      const t = new Date(); t.setDate(t.getDate() + 1); t.setHours(h || 0, m || 0, 0, 0);
      return t.getTime();
    }
    const t = new Date(d.custom).getTime();
    return Number.isFinite(t) ? t : Date.now();
  }

  function renderWriter() {
    const tabs = `<nav class="tabs four">
      <button class="${S.tab === 'write' ? 'on' : ''}" data-tab="write">${S.draft && S.draft.id ? 'Edit' : 'Write'}</button>
      <button class="${S.tab === 'letters' ? 'on' : ''}" data-tab="letters">Letters</button>
      <button class="${S.tab === 'openwhen' ? 'on' : ''}" data-tab="openwhen">Open When</button>
      <button class="${S.tab === 'settings' ? 'on' : ''}" data-tab="settings">Settings</button></nav>`;
    let body = '';
    if (S.tab === 'write') body = writeHTML();
    if (S.tab === 'letters') body = lettersHTML();
    if (S.tab === 'openwhen') body = openWhenAdminHTML();
    if (S.tab === 'settings') body = settingsHTML();
    const pinNote = !S.data.hasPin && S.tab !== 'settings'
      ? `<div class="card notice"><div class="ico">🔐</div><div><p><b>Set your 4-digit PIN</b> so you can get into “IM YO BEBE” from the login screen.</p><button class="btn small" data-tab="settings">Set PIN</button></div></div>` : '';
    app.innerHTML = header(`<span class="pill">Writer</span>${switchBtn()}`) + tabs + pinNote + body;
    if (S.tab === 'write') bindWrite();
  }

  function writeHTML() {
    const d = S.draft;
    const name = esc(S.data.herName || 'Bebe');
    const cats = S.data.categories || [];
    const dest = `<div class="field"><label for="f-dest">Where should this letter go?</label>
      <select id="f-dest" class="input">
        <option value="" ${!d.categoryId ? 'selected' : ''}>Daily letter (unlocks on a day you pick)</option>
        ${cats.length ? `<optgroup label="Open When…">${cats.map((c) => `<option value="${c.id}" ${d.categoryId === c.id ? 'selected' : ''}>${esc(c.emoji)} ${esc(c.name)}</option>`).join('')}</optgroup>` : ''}
      </select></div>`;
    const when = d.categoryId ? `<p class="muted" style="margin:4px 2px 0">Open When letters are always there for her to open. No notification is sent.</p>` : `
      <div class="field"><span class="label">When should she get it?</span>
        <div class="when">
          <label class="when-opt ${d.when === 'tomorrow' ? 'on' : ''}"><input type="radio" name="when" value="tomorrow" ${d.when === 'tomorrow' ? 'checked' : ''}> Tomorrow at <input type="time" class="sm" id="f-ttime" value="${esc(d.tomorrowTime)}"></label>
          <label class="when-opt ${d.when === 'custom' ? 'on' : ''}"><input type="radio" name="when" value="custom" ${d.when === 'custom' ? 'checked' : ''}> Pick a day <input type="datetime-local" class="sm" id="f-custom" value="${esc(d.custom)}"></label>
          <label class="when-opt ${d.when === 'now' ? 'on' : ''}"><input type="radio" name="when" value="now" ${d.when === 'now' ? 'checked' : ''}> Right now</label>
        </div></div>`;
    const saveLabel = d.categoryId ? (d.id ? 'Save changes' : 'Add to Open When') : d.when === 'now' ? 'Send now' : d.id ? 'Save changes' : 'Schedule';
    return `
      ${d.id ? `<div class="card notice"><div class="ico">✏️</div><div><p><b>Editing a letter.</b></p><button class="btn small ghost" data-act="new-draft">Start a new one instead</button></div></div>` : ''}
      ${dest}
      <div class="field"><label for="f-title">Title <span class="hint">(optional)</span></label>
        <input id="f-title" class="input" maxlength="200" placeholder="${d.categoryId ? 'You are chosen' : 'Good morning, beautiful'}" value="${esc(d.title)}"></div>
      <div class="field"><label for="f-body">Your message to ${name}</label>
        <textarea id="f-body" class="textarea" placeholder="Write from the heart…">${esc(d.body)}</textarea></div>

      <div class="addons">
        <button class="chip ${d.showVerse ? 'on' : ''}" data-act="toggle" data-k="showVerse">+ Scripture</button>
        <button class="chip ${d.showPhotos ? 'on' : ''}" data-act="toggle" data-k="showPhotos">+ Photos</button>
        <button class="chip ${d.showLink ? 'on' : ''}" data-act="toggle" data-k="showLink">+ Song or video</button>
      </div>

      ${d.showVerse ? `<div class="addon-box"><div class="head">Scripture <button class="x" data-act="toggle" data-k="showVerse" aria-label="Remove scripture">×</button></div>
        <div class="field"><textarea id="f-verse" class="textarea short" placeholder="The Lord bless you and keep you; the Lord make his face shine on you…">${esc(d.verse)}</textarea></div>
        <input id="f-ref" class="input" placeholder="Numbers 6:24-25" value="${esc(d.verseRef)}"></div>` : ''}

      ${d.showPhotos ? `<div class="addon-box"><div class="head">Photos <button class="x" data-act="toggle" data-k="showPhotos" aria-label="Hide photos">×</button></div>
        <div class="thumbs" id="thumbs">${thumbsHTML()}</div>
        <input id="f-photos" type="file" accept="image/*" multiple hidden></div>` : ''}

      ${d.showLink ? `<div class="addon-box"><div class="head">Song or video <button class="x" data-act="toggle" data-k="showLink" aria-label="Remove link">×</button></div>
        <input id="f-link" class="input" inputmode="url" placeholder="Paste a Spotify, Apple Music or YouTube link" value="${esc(d.link)}">
        <p class="muted" style="margin-top:8px">Spotify, Apple Music and YouTube links play right inside the letter.</p></div>` : ''}

      ${when}

      <div class="row" style="margin-top:18px">
        <button class="btn ghost" data-act="preview-draft">Preview</button>
        <button class="btn" data-act="save" id="save-btn">${saveLabel}</button>
      </div>`;
  }

  function thumbsHTML() {
    const d = S.draft;
    return d.photos.map((p, i) => `<div class="thumb"><img src="/api/photos/${p}" alt=""><button class="rm" data-act="rm-photo" data-i="${i}" aria-label="Remove photo">×</button></div>`).join('')
      + (S.uploading ? Array.from({ length: S.uploading }, () => '<div class="thumb busy"></div>').join('') : '')
      + `<button class="thumb add" data-act="add-photo" aria-label="Add photos">+</button>`;
  }

  function syncDraft() {
    const d = S.draft;
    if (!d) return;
    const v = (id) => { const el = document.getElementById(id); return el ? el.value : null; };
    if (v('f-dest') !== null) d.categoryId = v('f-dest') || null;
    if (v('f-title') !== null) d.title = v('f-title');
    if (v('f-body') !== null) d.body = v('f-body');
    if (v('f-verse') !== null) d.verse = v('f-verse');
    if (v('f-ref') !== null) d.verseRef = v('f-ref');
    if (v('f-link') !== null) d.link = v('f-link');
    if (v('f-ttime') !== null) d.tomorrowTime = v('f-ttime');
    if (v('f-custom') !== null) d.custom = v('f-custom');
    const w = $('input[name=when]:checked');
    if (w) d.when = w.value;
  }

  function bindWrite() {
    $$('input[name=when]').forEach((r) => r.addEventListener('change', () => { syncDraft(); renderWriterKeepScroll(); }));
    const dest = $('#f-dest'); if (dest) dest.addEventListener('change', () => { syncDraft(); renderWriterKeepScroll(); });
    const tt = $('#f-ttime'); if (tt) tt.addEventListener('focus', () => { const r = $('input[value=tomorrow]'); if (!r.checked) { r.checked = true; syncDraft(); } });
    const cu = $('#f-custom'); if (cu) cu.addEventListener('focus', () => { const r = $('input[value=custom]'); if (!r.checked) { r.checked = true; syncDraft(); } });
    const fp = $('#f-photos');
    if (fp) fp.addEventListener('change', () => uploadPhotos([...fp.files]));
  }

  function renderWriterKeepScroll() {
    const y = window.scrollY;
    renderWriter();
    window.scrollTo(0, y);
  }

  async function shrinkImage(file, MAX = 1800) {
    let bmp;
    try { bmp = await createImageBitmap(file); } catch {
      bmp = await new Promise((res, rej) => { const img = new Image(); img.onload = () => res(img); img.onerror = rej; img.src = URL.createObjectURL(file); });
    }
    const w = bmp.width, h = bmp.height;
    const scale = Math.min(1, MAX / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.round(w * scale); c.height = Math.round(h * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const png = file.type === 'image/png';
    return await new Promise((res) => c.toBlob(res, png ? 'image/png' : 'image/jpeg', 0.86));
  }

  async function uploadOne(file, max) {
    const blob = await shrinkImage(file, max);
    const res = await fetch('/api/photos', { method: 'POST', headers: { 'x-bebe-key': S.key, 'content-type': blob.type || 'image/jpeg' }, body: blob });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    return data.id;
  }

  async function uploadPhotos(files) {
    syncDraft();
    S.uploading = (S.uploading || 0) + files.length;
    const refresh = () => { const t = $('#thumbs'); if (t) t.innerHTML = thumbsHTML(); };
    refresh();
    for (const f of files) {
      try { S.draft.photos.push(await uploadOne(f)); }
      catch { toast('One photo didn’t upload. Try again?'); }
      S.uploading--;
      refresh();
    }
  }

  async function saveDraft() {
    syncDraft();
    const d = S.draft;
    if (!d.title.trim() && !d.body.trim() && !d.verse.trim() && !d.photos.length && !d.link.trim()) {
      return toast('Write something first');
    }
    if (S.uploading) return toast('Photos are still uploading…');
    const unlockAt = draftUnlockAt(d);
    if (!d.categoryId && d.when === 'custom' && unlockAt < Date.now() - 60000) {
      if (!confirm('That time has already passed, so she’ll get it right away. Send it now?')) return;
    }
    const payload = {
      title: d.title, body: d.body,
      verse: d.showVerse ? d.verse : '', verseRef: d.showVerse ? d.verseRef : '',
      photos: d.showPhotos ? d.photos : [], link: d.showLink ? d.link : '',
      unlockAt, categoryId: d.categoryId,
    };
    const btn = $('#save-btn'); if (btn) btn.disabled = true;
    try {
      if (d.id) await api(`/api/messages/${d.id}`, { method: 'PUT', json: payload });
      else await api('/api/messages', { method: 'POST', json: payload });
      const cat = d.categoryId && catById(d.categoryId);
      toast(cat ? `Saved to ${cat.emoji} ${cat.name}` : unlockAt <= Date.now() + 1000 ? 'Sent. She can open it now.' : `Scheduled for ${relDay(unlockAt)}`);
      S.draft = newDraft();
      S.tab = cat ? 'openwhen' : 'letters';
      S.view = S.tab;
      await load();
      render();
    } catch (e) {
      toast(e.message);
      if (btn) btn.disabled = false;
    }
  }

  function editLetter(m) {
    const future = m.unlockAt > Date.now();
    S.draft = {
      id: m.id, categoryId: m.categoryId || null, title: m.title, body: m.body, verse: m.verse, verseRef: m.verseRef, photos: [...m.photos], link: m.link,
      showVerse: !!(m.verse || m.verseRef), showPhotos: m.photos.length > 0, showLink: !!m.link,
      when: 'custom', tomorrowTime: '08:00', custom: toLocalInput(new Date(m.unlockAt)),
    };
    S.tab = 'write'; S.view = 'write';
    render();
    if (!future && !m.categoryId) toast('Already delivered. Changes show up for her right away.');
  }

  function writerItem(m, { showStatus = true } = {}) {
    const now = Date.now();
    let status = '';
    if (showStatus) {
      if (m.unlockAt > now) status = `<span class="status sched">⏳ ${esc(relDay(m.unlockAt))}</span>`;
      else if (m.openedAt) status = `<span class="status open">✓ Opened ${esc(relDay(m.openedAt))}</span>`;
      else status = `<span class="status wait">Delivered · not opened yet</span>`;
    } else if (m.openedAt) status = `<span class="status open">✓ She’s read it</span>`;
    return `<div class="w-item">
      <div class="t">${esc(letterTitle(m))}</div>
      <div class="s">${status}<span>${icons(m)}</span></div>
      <div class="actions">
        <button class="btn small ghost" data-act="view" data-id="${m.id}">View</button>
        <button class="btn small ghost" data-act="edit" data-id="${m.id}">Edit</button>
        <button class="btn small danger" data-act="delete" data-id="${m.id}">Delete</button>
      </div></div>`;
  }

  function lettersHTML() {
    const now = Date.now();
    const msgs = dailyLetters();
    const upcoming = msgs.filter((m) => m.unlockAt > now).sort((a, b) => a.unlockAt - b.unlockAt);
    const sent = msgs.filter((m) => m.unlockAt <= now).sort((a, b) => b.unlockAt - a.unlockAt);
    let html = `<h2 class="section-title" style="margin-top:4px">Coming up</h2>`;
    html += upcoming.length ? upcoming.map((m) => writerItem(m)).join('') : `<div class="card empty">Nothing scheduled.<br><button class="btn small" style="margin-top:12px" data-tab="write">Write one</button></div>`;
    html += `<h2 class="section-title">Delivered</h2>`;
    html += sent.length ? sent.map((m) => writerItem(m)).join('') : `<div class="card empty">No letters delivered yet.</div>`;
    return html;
  }

  function openWhenAdminHTML() {
    const cats = S.data.categories || [];
    let html = `<p class="muted" style="margin:0 4px 14px">Letters she can open any time, grouped into sections. She sees these under <b>Open When…</b></p>`;
    html += cats.map((c, i) => {
      const letters = catLetters(c.id);
      const editing = S.editingCat === c.id;
      return `<div class="card ow-admin">
        ${editing ? `<div class="cat-edit">
            <input class="input emoji-in" id="ce-emoji" maxlength="8" value="${esc(c.emoji)}" aria-label="Emoji">
            <input class="input" id="ce-name" maxlength="80" value="${esc(c.name)}" aria-label="Section name">
          </div>
          <div class="actions" style="margin-top:10px">
            <button class="btn small" data-act="cat-save" data-id="${c.id}">Save</button>
            <button class="btn small ghost" data-act="cat-cancel">Cancel</button>
            <button class="btn small danger" data-act="cat-delete" data-id="${c.id}">Delete section</button>
          </div>`
        : `<div class="ow-admin-head">
            <span class="em">${esc(c.emoji)}</span><span class="nm">${esc(c.name)}</span>
            <span class="ow-ctrl">
              <button class="icon-btn sm" data-act="cat-move" data-id="${c.id}" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="Move up">↑</button>
              <button class="icon-btn sm" data-act="cat-move" data-id="${c.id}" data-dir="1" ${i === cats.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button>
              <button class="icon-btn sm" data-act="cat-edit" data-id="${c.id}" aria-label="Rename">✏️</button>
            </span></div>`}
        <div class="ow-letters">${letters.length ? letters.map((m) => writerItem(m, { showStatus: false })).join('') : '<p class="muted" style="margin:6px 2px 10px">No letters here yet.</p>'}</div>
        <button class="btn small" data-act="cat-add-letter" data-id="${c.id}">＋ Add a letter</button>
      </div>`;
    }).join('');
    html += `<div class="card">
      <div class="h3">New section</div>
      <div class="cat-edit" style="margin-top:8px">
        <input class="input emoji-in" id="nc-emoji" maxlength="8" placeholder="💌" aria-label="Emoji">
        <input class="input" id="nc-name" maxlength="80" placeholder="When you miss me" aria-label="Section name">
      </div>
      <button class="btn small" style="margin-top:10px" data-act="cat-new">Add section</button>
    </div>`;
    return html;
  }

  function settingsHTML() {
    const d = S.data;
    const herLink = location.origin + '/';
    return `
      <div class="card">
        <div class="h3">${d.hasPin ? 'Your PIN' : '🔐 Set your PIN'}</div>
        <p class="muted">${d.hasPin ? 'You use this to get into “IM YO BEBE” from the login screen. Change it any time.' : 'Pick 4 numbers. You’ll use them to get into “IM YO BEBE” from the login screen.'}</p>
        <div class="copy-line"><input id="s-pin" class="input" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4" placeholder="••••" autocomplete="off"><button class="btn small" data-act="save-pin">${d.hasPin ? 'Change' : 'Save'}</button></div>
      </div>
      <div class="card">
        <div class="h3">Opening screen picture</div>
        <p class="muted">Shown large above “Brought to you by MISTO STUDIOUS” when the app opens. A PNG keeps a see-through background.</p>
        <div class="splash-set">
          ${d.splashPhoto ? `<img src="/api/photos/${esc(d.splashPhoto)}" alt="">` : '<div class="splash-empty">No picture yet</div>'}
          <div class="actions">
            <button class="btn small ghost" data-act="pick-face" data-which="splashPhoto">${d.splashPhoto ? 'Change' : 'Add picture'}</button>
            ${d.splashPhoto ? `<button class="link-x" data-act="rm-face" data-which="splashPhoto">Remove</button>` : ''}
          </div>
        </div>
      </div>
      <div class="card">
        <div class="h3">Login screen pictures</div>
        <p class="muted">Shown on the “Who’s here?” screen.</p>
        <div class="faces-row">
          <div class="face-set">${faceHTML(d.herPhoto, '♥')}<span class="who-name sm">YO MY BEBE</span>
            <button class="btn small ghost" data-act="pick-face" data-which="herPhoto">${d.herPhoto ? 'Change' : 'Add photo'}</button>
            ${d.herPhoto ? `<button class="link-x" data-act="rm-face" data-which="herPhoto">Remove</button>` : ''}</div>
          <div class="face-set">${faceHTML(d.myPhoto, '♥')}<span class="who-name sm">IM YO BEBE</span>
            <button class="btn small ghost" data-act="pick-face" data-which="myPhoto">${d.myPhoto ? 'Change' : 'Add photo'}</button>
            ${d.myPhoto ? `<button class="link-x" data-act="rm-face" data-which="myPhoto">Remove</button>` : ''}</div>
        </div>
        <input id="face-file" type="file" accept="image/*" hidden>
      </div>
      <div class="card">
        <div class="field" style="margin:0"><label for="s-name">What should the app call her?</label>
          <div class="copy-line" style="margin:0"><input id="s-name" class="input" maxlength="60" value="${esc(d.herName)}"><button class="btn small" data-act="save-name">Save</button></div></div>
      </div>
      <div class="card setting">
        <div><div class="h3">Show her a countdown</div><p>She sees how long until the next letter, but never what’s in it.</p></div>
        <label class="switch"><input type="checkbox" id="s-countdown" ${d.showCountdown ? 'checked' : ''}><span></span></label>
      </div>
      <div class="card">
        <div class="h3">Her link</div>
        <p class="muted">Send her this, and she taps <b>YO MY BEBE</b>.</p>
        <div class="copy-line"><input class="input" readonly value="${esc(herLink)}"><button class="btn small" data-act="copy" data-text="${esc(herLink)}">Copy</button></div>
        <p class="muted" style="margin-top:10px">${d.herDevices ? `🔔 Notifications are on for ${d.herDevices === 1 ? 'her phone' : d.herDevices + ' of her devices'}.` : '🔕 She hasn’t turned on notifications yet.'}</p>
        ${d.herDevices ? `<button class="btn small ghost" style="margin-top:10px" data-act="test-her">Send her a test notification</button>` : ''}
      </div>
      <div class="card">
        <div class="h3">Know when she opens a letter</div>
        <p class="muted">${S.pushOn ? '🔔 This phone gets a notification when she opens one.' : 'Turn on notifications here and you’ll hear the moment she reads it.'}</p>
        ${S.pushOn ? `<button class="btn small ghost" style="margin-top:10px" data-act="test-me">Test it</button>` : ''}
      </div>
      ${notifyCardHTML(false)}
      <div class="card">
        <div class="h3">See it like she does</div>
        <p class="muted">Preview her home screen. Nothing gets marked as opened.</p>
        <button class="btn small ghost" style="margin-top:10px" data-act="preview-her">Preview her view</button>
      </div>`;
  }

  /* ---------------- events ---------------- */
  let faceTarget = null;

  document.addEventListener('click', async (e) => {
    const tabBtn = e.target.closest('[data-tab]');
    if (tabBtn) {
      if (S.tab === 'write' && S.view === 'write') syncDraft();
      S.tab = tabBtn.dataset.tab; S.view = S.tab; S.editingCat = null; render(); return;
    }
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    const act = el.dataset.act;
    const findMsg = () => S.data.messages.find((m) => m.id === el.dataset.id);

    switch (act) {
      // login
      case 'pick-her':
        if (S.key && isWriter() && !S.data.hasPin) {
          S.tab = 'settings'; S.view = 'settings'; render();
          toast('Set your PIN first so you can log back in');
          break;
        }
        if (S.key) { S.key = null; storeDel(KEY_STORE); setManifest(); try { await load(); } catch {} }
        storeSet(ROLE_STORE, 'her');
        S.view = 'home';
        await refreshPushState();
        render();
        break;
      case 'pick-me':
        if (S.key && isWriter()) { storeSet(ROLE_STORE, 'me'); S.tab = 'write'; S.view = 'write'; render(); }
        else { S.pin = ''; S.view = 'pin'; render(); }
        break;
      case 'pin-key': pinKey(el.dataset.k); break;
      case 'to-login': S.pin = ''; S.view = 'login'; render(); break;
      case 'switch': switchUser(); break;

      // her side
      case 'open-env': {
        if (el.classList.contains('unsealed')) break;
        unseal(el, findMsg());
        break;
      }
      case 'open': {
        const m = findMsg();
        if (!m.openedAt && !m.categoryId && (!isWriter() || S.previewHer)) ceremonyOpen(m);
        else openLetter(m, { back: el.dataset.back || 'home' });
        break;
      }
      case 'open-note': {
        const m = findMsg();
        openNote(m, Number(el.dataset.i) || 0);
        break;
      }
      case 'open-cat': S.cat = el.dataset.id; S.view = 'category'; render(); break;
      case 'cat-back': S.cat = null; S.view = isWriter() && !S.previewHer ? S.tab : 'home'; render(); break;
      case 'letter-back': {
        const wasDraft = S.letter && S.letter._draft;
        S.view = S.letterBack || 'home';
        if (wasDraft) { S.tab = 'write'; S.view = 'write'; }
        S.letter = null;
        if (S.data.role === 'her') load().catch(() => {}).finally(render); else render();
        break;
      }
      case 'zoom': {
        const lb = document.getElementById('lightbox');
        $('img', lb).src = el.src; lb.hidden = false;
        break;
      }
      case 'enable-push':
        try { if (await enablePush()) { toast('Notifications are on'); if (isWriter()) await load(); render(); } }
        catch { toast('Couldn’t turn on notifications. Try again?'); }
        break;

      // writer: composing
      case 'toggle': syncDraft(); S.draft[el.dataset.k] = !S.draft[el.dataset.k]; renderWriterKeepScroll(); break;
      case 'add-photo': $('#f-photos').click(); break;
      case 'rm-photo': syncDraft(); S.draft.photos.splice(Number(el.dataset.i), 1); $('#thumbs').innerHTML = thumbsHTML(); break;
      case 'new-draft': S.draft = newDraft(); render(); break;
      case 'preview-draft': {
        syncDraft();
        const d = S.draft;
        const draftMsg = { _draft: true, categoryId: d.categoryId, title: d.title, body: d.body, verse: d.showVerse ? d.verse : '', verseRef: d.showVerse ? d.verseRef : '',
          photos: d.showPhotos ? d.photos : [], link: d.showLink ? d.link : '', unlockAt: draftUnlockAt(d) };
        if (d.categoryId) openNote(draftMsg, d.id ? catLetters(d.categoryId).findIndex((x) => x.id === d.id) : catLetters(d.categoryId).length);
        else openLetter(draftMsg, { back: 'write' });
        break;
      }
      case 'save': saveDraft(); break;
      case 'view': {
        const m = findMsg();
        if (m.categoryId) openNote(m, catLetters(m.categoryId).findIndex((x) => x.id === m.id));
        else openLetter(m, { animate: false, back: S.tab });
        break;
      }
      case 'edit': editLetter(findMsg()); break;
      case 'delete':
        if (!confirm('Delete this letter? This can’t be undone.')) return;
        try {
          await api(`/api/messages/${el.dataset.id}`, { method: 'DELETE' });
          if (S.draft && S.draft.id === el.dataset.id) S.draft = newDraft();
          await load(); render(); toast('Letter deleted');
        } catch (err) { toast(err.message); }
        break;

      // writer: Open When sections
      case 'cat-add-letter': S.draft = newDraft(el.dataset.id); S.tab = 'write'; S.view = 'write'; render(); break;
      case 'cat-edit': S.editingCat = el.dataset.id; renderWriterKeepScroll(); break;
      case 'cat-cancel': S.editingCat = null; renderWriterKeepScroll(); break;
      case 'cat-save':
        try {
          await api(`/api/categories/${el.dataset.id}`, { method: 'PUT', json: { name: $('#ce-name').value, emoji: $('#ce-emoji').value } });
          S.editingCat = null; await load(); renderWriterKeepScroll(); toast('Saved');
        } catch (err) { toast(err.message); }
        break;
      case 'cat-move': {
        const c = catById(el.dataset.id);
        try { await api(`/api/categories/${c.id}`, { method: 'PUT', json: { name: c.name, emoji: c.emoji, move: Number(el.dataset.dir) } }); await load(); renderWriterKeepScroll(); }
        catch (err) { toast(err.message); }
        break;
      }
      case 'cat-delete': {
        const n = catLetters(el.dataset.id).length;
        if (!confirm(n ? `Delete this section and its ${n} letter${n === 1 ? '' : 's'}? This can’t be undone.` : 'Delete this section?')) return;
        try { await api(`/api/categories/${el.dataset.id}`, { method: 'DELETE' }); S.editingCat = null; await load(); render(); toast('Section deleted'); }
        catch (err) { toast(err.message); }
        break;
      }
      case 'cat-new':
        try {
          await api('/api/categories', { method: 'POST', json: { name: $('#nc-name').value, emoji: $('#nc-emoji').value } });
          await load(); renderWriterKeepScroll(); toast('Section added');
        } catch (err) { toast(err.message); }
        break;

      // writer: settings
      case 'save-pin': {
        const pin = $('#s-pin').value.trim();
        if (!/^\d{4}$/.test(pin)) return toast('Your PIN needs to be 4 numbers');
        try { await api('/api/pin', { method: 'POST', json: { pin } }); await load(); render(); toast('PIN saved'); }
        catch (err) { toast(err.message); }
        break;
      }
      case 'pick-face': faceTarget = el.dataset.which; $('#face-file').click(); break;
      case 'rm-face':
        try { await api('/api/settings', { method: 'POST', json: { [el.dataset.which]: null } }); await load(); renderWriterKeepScroll(); }
        catch (err) { toast(err.message); }
        break;
      case 'save-name':
        try { await api('/api/settings', { method: 'POST', json: { herName: $('#s-name').value } }); await load(); toast('Saved'); render(); }
        catch (err) { toast(err.message); }
        break;
      case 'copy':
        try { await navigator.clipboard.writeText(el.dataset.text); toast('Copied'); }
        catch { toast('Press and hold the link to copy it'); }
        break;
      case 'test-her':
      case 'test-me':
        try {
          const r = await api('/api/test-push', { method: 'POST', json: { to: act === 'test-me' ? 'me' : 'her' } });
          toast(r.sent ? 'Test notification sent' : 'It didn’t go through. She may need to turn notifications back on.');
          await load(); render();
        } catch (err) { toast(err.message); }
        break;
      case 'preview-her': S.previewHer = true; S.view = 'home'; render(); break;
      case 'end-preview': S.previewHer = false; S.cat = null; S.view = S.tab; render(); break;
    }
  });

  document.addEventListener('change', async (e) => {
    if (e.target.id === 's-countdown') {
      try { await api('/api/settings', { method: 'POST', json: { showCountdown: e.target.checked } }); S.data.showCountdown = e.target.checked; toast('Saved'); }
      catch (err) { toast(err.message); }
    }
    if (e.target.id === 'face-file' && e.target.files[0] && faceTarget) {
      const which = faceTarget;
      toast('Uploading…');
      try {
        const id = await uploadOne(e.target.files[0], which === 'splashPhoto' ? 1600 : 900);
        await api('/api/settings', { method: 'POST', json: { [which]: id } });
        await load(); renderWriterKeepScroll(); toast('Picture saved');
      } catch { toast('That picture didn’t upload. Try again?'); }
      e.target.value = '';
    }
  });

  document.getElementById('lightbox').addEventListener('click', (e) => { e.currentTarget.hidden = true; });

  /* ---------------- opening screen ---------------- */
  const SPLASH_MIN_MS = 4800;
  const splashStart = Date.now();
  function hideSplash() {
    const el = document.getElementById('splash');
    if (!el) return;
    const wait = Math.max(0, SPLASH_MIN_MS - (Date.now() - splashStart));
    setTimeout(() => {
      el.classList.add('leaving');
      app.classList.add('reveal');
      setTimeout(() => { el.remove(); app.classList.remove('reveal'); }, 1300);
    }, wait);
  }

  init().finally(hideSplash);
})();
