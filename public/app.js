/* BEBE APP — front end */
(() => {
  'use strict';

  const KEY_STORE = 'bebe-writer-key';
  const app = document.getElementById('app');

  const S = {
    key: null,          // writer key (only on his phone)
    data: null,         // last /api/state response
    view: 'home',       // her: home | letter ; writer: write | letters | settings | letter | preview
    tab: 'write',
    letter: null,       // letter being viewed
    previewHer: false,  // writer is previewing her home screen
    draft: null,
    pushOn: false,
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
    if (m.photos && m.photos.length) return 'A little something 📷';
    return 'A letter for you';
  }

  function icons(m) {
    let s = '';
    if (m.verse) s += '✝️';
    if (m.photos && m.photos.length) s += '📷';
    if (m.link) s += '🎵';
    return s;
  }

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
      url.searchParams.delete('me');
      history.replaceState(null, '', url.pathname + (url.search || '') );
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
      app.innerHTML = `<div class="empty"><span class="big">💔</span>Couldn't load right now.<br>${esc(e.message)}<br><br><button class="btn" onclick="location.reload()">Try again</button></div>`;
      return;
    }

    if (S.key && S.data.role !== 'me') {
      // Saved key doesn't work anymore: fall back to her view.
      storeDel(KEY_STORE);
      S.key = null;
    }
    if (S.key) document.getElementById('manifest-link').href = '/api/manifest?me=' + encodeURIComponent(S.key);

    await refreshPushState();

    if (openId) {
      const m = S.data.messages.find((x) => x.id === openId);
      if (m) return openLetter(m, { animate: false });
    }
    render();

    document.addEventListener('visibilitychange', async () => {
      if (document.visibilityState === 'visible' && (S.view === 'home' || S.view === 'letters')) {
        try { await load(); render(); } catch {}
      }
    });
  }

  function handleOpenUrl(url) {
    const id = new URL(url, location.origin).searchParams.get('open');
    load().then(() => {
      const m = id && S.data.messages.find((x) => x.id === id);
      if (m) openLetter(m, { animate: false }); else render();
    }).catch(() => {});
  }

  async function load() {
    S.data = await api('/api/state');
    if (S.data.role === 'me' && !S.draft) S.draft = newDraft();
    updateBadge();
  }

  function updateBadge() {
    if (!S.data || S.data.role !== 'her') return;
    const unread = S.data.messages.filter((m) => !m.openedAt).length;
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
      toast(isIOS() ? 'Add BEBE APP to your Home Screen first 💗' : 'This browser can’t do notifications.');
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
      return `<div class="card notice"><div class="ico">📲</div><div>
        <p><b>${forHer ? 'Get a notification when a new letter arrives:' : 'To get notifications on this phone:'}</b></p>
        <p>Tap the <b>Share</b> button <span aria-hidden="true">⬆️</span> at the bottom of Safari, choose <b>Add to Home Screen</b>, then open <b>BEBE</b> from your home screen.</p>
      </div></div>`;
    }
    if (!pushSupported()) return '';
    if (Notification.permission === 'denied') {
      return `<div class="card notice"><div class="ico">🔕</div><div><p>Notifications are turned off for BEBE APP. You can turn them on in your phone’s Settings.</p></div></div>`;
    }
    return `<div class="card notice"><div class="ico">🔔</div><div>
      <p><b>${forHer ? 'Want to know the moment a new letter arrives?' : 'Get notified on this phone'}</b></p>
      <button class="btn small" data-act="enable-push">Turn on notifications</button>
    </div></div>`;
  }

  /* ---------------- rendering ---------------- */
  function render() {
    window.scrollTo(0, 0);
    if (!S.data) return;
    if (S.view === 'letter' && S.letter) return renderLetter();
    if (S.data.role === 'me' && !S.previewHer) return renderWriter();
    return renderHerHome();
  }

  function header(right = '') {
    return `<header class="top"><div class="logo" id="logo">♥</div><div class="brand">BEBE APP</div><div class="spacer"></div>${right}</header>`;
  }

  /* ----- her home ----- */
  let countdownTimer;
  function herMessages() {
    if (S.data.role === 'her') return S.data.messages;
    const now = Date.now();
    return S.data.messages.filter((m) => m.unlockAt <= now).sort((a, b) => b.unlockAt - a.unlockAt);
  }
  function herNextUnlock() {
    if (S.data.role === 'her') return S.data.nextUnlockAt;
    if (!S.data.showCountdown) return null;
    const future = S.data.messages.filter((m) => m.unlockAt > Date.now()).map((m) => m.unlockAt);
    return future.length ? Math.min(...future) : null;
  }

  function renderHerHome() {
    clearInterval(countdownTimer);
    const msgs = herMessages();
    const unread = msgs.filter((m) => !m.openedAt);
    const newest = unread[0];
    const next = herNextUnlock();
    const name = S.data.herName || 'Bebe';

    let html = '';
    if (S.previewHer) html += `<div class="preview-bar"><span>👀 Previewing what she sees</span><button data-act="end-preview">Done</button></div>`;
    html += header();
    html += `<section class="hello"><p class="hi">Hi ${esc(name)} 💕</p>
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
        <div class="tap-hint">Tap to open 💌</div>
      </div>`;
    }

    if (next) {
      html += `<div class="card countdown"><p class="label">Your next letter arrives in</p><p class="time" id="countdown">${countdownText(next)}</p></div>`;
    }

    if (S.data.role === 'her') html += notifyCardHTML(true);

    html += `<h2 class="section-title">Your letters</h2>`;
    if (!msgs.length) {
      html += `<div class="card empty"><span class="big">💌</span>No letters yet.<br>When one arrives, it will show up right here.</div>`;
    } else {
      html += `<div class="letter-list">` + msgs.map((m) => `
        <button class="letter-item ${m.openedAt ? '' : 'unread'}" data-act="open" data-id="${m.id}">
          <div class="mini-env"></div>
          <div class="meta"><div class="t">${esc(letterTitle(m))}</div><div class="d">${esc(fmtDay(m.unlockAt))}</div></div>
          <div class="icons">${icons(m)}</div>
        </button>`).join('') + `</div>`;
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
    S.letterBack = back || (S.data.role === 'me' && !S.previewHer ? S.tab : 'home');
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

  function renderLetter() {
    clearInterval(countdownTimer);
    const m = S.letter;
    const photos = m.photos || [];
    let html = '';
    if (S.previewHer || m._draft) html += `<div class="preview-bar"><span>👀 ${m._draft ? 'Preview of your letter' : 'Previewing what she sees'}</span><button data-act="letter-back">Done</button></div>`;
    else html += `<button class="back" data-act="letter-back">‹ Back</button>`;

    html += `<article class="paper">
      <p class="date">${esc(fmtDay(m.unlockAt || Date.now()))}</p>
      ${m.title ? `<h2>${esc(m.title)}</h2>` : ''}
      ${m.body && m.body.trim() ? `<div class="body">${esc(m.body.trim())}</div>` : ''}
      ${m.verse ? `<div class="scripture"><div class="verse">${esc(m.verse)}</div>${m.verseRef ? `<div class="ref">${esc(m.verseRef)}</div>` : ''}</div>` : ''}
      ${photos.length ? `<div class="photos ${photos.length === 1 ? 'one' : ''}">${photos.map((p) => `<img src="/api/photos/${p}" alt="" loading="lazy" data-act="zoom">`).join('')}</div>` : ''}
      ${m.link ? (embedFor(m.link) || '') + `<a class="link-btn" href="${esc(m.link)}" target="_blank" rel="noopener">🎵 <span>${esc(linkLabel(m.link))}</span></a>` : ''}
    </article>`;
    app.innerHTML = html;
  }

  function hearts() {
    const box = document.createElement('div');
    box.className = 'burst';
    const icons = ['💗', '💕', '💖', '🌸', '💞'];
    for (let i = 0; i < 18; i++) {
      const s = document.createElement('span');
      s.textContent = icons[i % icons.length];
      s.style.left = Math.random() * 100 + 'vw';
      s.style.animationDelay = Math.random() * 0.8 + 's';
      s.style.fontSize = 16 + Math.random() * 18 + 'px';
      box.appendChild(s);
    }
    document.body.appendChild(box);
    setTimeout(() => box.remove(), 3800);
  }

  /* ---------------- writer ---------------- */
  function newDraft() {
    return { id: null, title: '', body: '', verse: '', verseRef: '', photos: [], link: '',
      showVerse: false, showPhotos: false, showLink: false,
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
    clearInterval(countdownTimer);
    const tabs = `<nav class="tabs">
      <button class="${S.tab === 'write' ? 'on' : ''}" data-tab="write">${S.draft && S.draft.id ? 'Edit' : 'Write'}</button>
      <button class="${S.tab === 'letters' ? 'on' : ''}" data-tab="letters">Letters</button>
      <button class="${S.tab === 'settings' ? 'on' : ''}" data-tab="settings">Settings</button></nav>`;
    let body = '';
    if (S.tab === 'write') body = writeHTML();
    if (S.tab === 'letters') body = lettersHTML();
    if (S.tab === 'settings') body = settingsHTML();
    app.innerHTML = header('<span class="pill">Writer</span>') + tabs + body;
    if (S.tab === 'write') bindWrite();
  }

  function writeHTML() {
    const d = S.draft;
    const name = esc(S.data.herName || 'Bebe');
    return `
      ${d.id ? `<div class="card notice"><div class="ico">✏️</div><div><p><b>Editing a letter.</b></p><button class="btn small ghost" data-act="new-draft">Start a new one instead</button></div></div>` : ''}
      <div class="field"><label for="f-title">Title <span class="hint">(optional)</span></label>
        <input id="f-title" class="input" maxlength="200" placeholder="Good morning, beautiful" value="${esc(d.title)}"></div>
      <div class="field"><label for="f-body">Your message to ${name}</label>
        <textarea id="f-body" class="textarea" placeholder="Write from the heart…">${esc(d.body)}</textarea></div>

      <div class="addons">
        <button class="chip ${d.showVerse ? 'on' : ''}" data-act="toggle" data-k="showVerse">✝️ Scripture</button>
        <button class="chip ${d.showPhotos ? 'on' : ''}" data-act="toggle" data-k="showPhotos">📷 Photos</button>
        <button class="chip ${d.showLink ? 'on' : ''}" data-act="toggle" data-k="showLink">🎵 Song / video</button>
      </div>

      ${d.showVerse ? `<div class="addon-box"><div class="head">✝️ Scripture <button class="x" data-act="toggle" data-k="showVerse" aria-label="Remove scripture">×</button></div>
        <div class="field"><textarea id="f-verse" class="textarea short" placeholder="The Lord bless you and keep you; the Lord make his face shine on you…">${esc(d.verse)}</textarea></div>
        <input id="f-ref" class="input" placeholder="Numbers 6:24-25" value="${esc(d.verseRef)}"></div>` : ''}

      ${d.showPhotos ? `<div class="addon-box"><div class="head">📷 Photos <button class="x" data-act="toggle" data-k="showPhotos" aria-label="Hide photos">×</button></div>
        <div class="thumbs" id="thumbs">${thumbsHTML()}</div>
        <input id="f-photos" type="file" accept="image/*" multiple hidden></div>` : ''}

      ${d.showLink ? `<div class="addon-box"><div class="head">🎵 Song or video <button class="x" data-act="toggle" data-k="showLink" aria-label="Remove link">×</button></div>
        <input id="f-link" class="input" inputmode="url" placeholder="Paste a Spotify, Apple Music or YouTube link" value="${esc(d.link)}">
        <p class="muted" style="margin-top:8px">Spotify, Apple Music and YouTube links play right inside the letter.</p></div>` : ''}

      <div class="field"><span class="label">When should she get it?</span>
        <div class="when">
          <label class="when-opt ${d.when === 'tomorrow' ? 'on' : ''}"><input type="radio" name="when" value="tomorrow" ${d.when === 'tomorrow' ? 'checked' : ''}> Tomorrow at <input type="time" class="sm" id="f-ttime" value="${esc(d.tomorrowTime)}"></label>
          <label class="when-opt ${d.when === 'custom' ? 'on' : ''}"><input type="radio" name="when" value="custom" ${d.when === 'custom' ? 'checked' : ''}> Pick a day <input type="datetime-local" class="sm" id="f-custom" value="${esc(d.custom)}"></label>
          <label class="when-opt ${d.when === 'now' ? 'on' : ''}"><input type="radio" name="when" value="now" ${d.when === 'now' ? 'checked' : ''}> Right now</label>
        </div></div>

      <div class="row" style="margin-top:18px">
        <button class="btn ghost" data-act="preview-draft">Preview</button>
        <button class="btn" data-act="save" id="save-btn">${d.when === 'now' ? 'Send now 💌' : d.id ? 'Save changes 💌' : 'Schedule 💌'}</button>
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
    const v = (id) => { const el = document.getElementById(id); return el ? el.value : null; };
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

  async function shrinkImage(file) {
    const MAX = 1800;
    let bmp;
    try { bmp = await createImageBitmap(file); } catch {
      bmp = await new Promise((res, rej) => { const img = new Image(); img.onload = () => res(img); img.onerror = rej; img.src = URL.createObjectURL(file); });
    }
    const w = bmp.width, h = bmp.height;
    const scale = Math.min(1, MAX / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.round(w * scale); c.height = Math.round(h * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.86));
  }

  async function uploadPhotos(files) {
    syncDraft();
    S.uploading = (S.uploading || 0) + files.length;
    const refresh = () => { const t = $('#thumbs'); if (t) t.innerHTML = thumbsHTML(); };
    refresh();
    for (const f of files) {
      try {
        const blob = await shrinkImage(f);
        const res = await fetch('/api/photos', { method: 'POST', headers: { 'x-bebe-key': S.key, 'content-type': 'image/jpeg' }, body: blob });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);
        S.draft.photos.push(data.id);
      } catch (e) {
        toast('One photo didn’t upload. Try again?');
      }
      S.uploading--;
      refresh();
    }
  }

  async function saveDraft() {
    syncDraft();
    const d = S.draft;
    if (!d.title.trim() && !d.body.trim() && !d.verse.trim() && !d.photos.length && !d.link.trim()) {
      return toast('Write something first 💗');
    }
    if (S.uploading) return toast('Photos are still uploading…');
    const unlockAt = draftUnlockAt(d);
    if (d.when === 'custom' && unlockAt < Date.now() - 60000) {
      if (!confirm('That time has already passed, so she’ll get it right away. Send it now?')) return;
    }
    const payload = {
      title: d.title, body: d.body,
      verse: d.showVerse ? d.verse : '', verseRef: d.showVerse ? d.verseRef : '',
      photos: d.showPhotos ? d.photos : [], link: d.showLink ? d.link : '',
      unlockAt,
    };
    const btn = $('#save-btn'); if (btn) btn.disabled = true;
    try {
      if (d.id) await api(`/api/messages/${d.id}`, { method: 'PUT', json: payload });
      else await api('/api/messages', { method: 'POST', json: payload });
      toast(unlockAt <= Date.now() + 1000 ? 'Sent! She can open it now 💌' : `Scheduled for ${relDay(unlockAt)} 💌`);
      S.draft = newDraft();
      S.tab = 'letters';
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
      id: m.id, title: m.title, body: m.body, verse: m.verse, verseRef: m.verseRef, photos: [...m.photos], link: m.link,
      showVerse: !!(m.verse || m.verseRef), showPhotos: m.photos.length > 0, showLink: !!m.link,
      when: 'custom', tomorrowTime: '08:00', custom: toLocalInput(new Date(future ? m.unlockAt : m.unlockAt)),
    };
    S.tab = 'write';
    render();
    if (!future) toast('Already delivered. Changes show up for her right away.');
  }

  function lettersHTML() {
    const now = Date.now();
    const msgs = S.data.messages;
    const upcoming = msgs.filter((m) => m.unlockAt > now).sort((a, b) => a.unlockAt - b.unlockAt);
    const sent = msgs.filter((m) => m.unlockAt <= now).sort((a, b) => b.unlockAt - a.unlockAt);
    const item = (m) => {
      let status;
      if (m.unlockAt > now) status = `<span class="status sched">⏳ ${esc(relDay(m.unlockAt))}</span>`;
      else if (m.openedAt) status = `<span class="status open">✓ Opened ${esc(relDay(m.openedAt))}</span>`;
      else status = `<span class="status wait">Delivered · not opened yet</span>`;
      return `<div class="w-item">
        <div class="t">${esc(letterTitle(m))}</div>
        <div class="s">${status}<span>${icons(m)}</span></div>
        <div class="actions">
          <button class="btn small ghost" data-act="view" data-id="${m.id}">View</button>
          <button class="btn small ghost" data-act="edit" data-id="${m.id}">Edit</button>
          <button class="btn small danger" data-act="delete" data-id="${m.id}">Delete</button>
        </div></div>`;
    };
    let html = `<h2 class="section-title" style="margin-top:4px">Coming up</h2>`;
    html += upcoming.length ? upcoming.map(item).join('') : `<div class="card empty">Nothing scheduled.<br><button class="btn small" style="margin-top:12px" data-tab="write">Write one 💌</button></div>`;
    html += `<h2 class="section-title">Delivered</h2>`;
    html += sent.length ? sent.map(item).join('') : `<div class="card empty">No letters delivered yet.</div>`;
    return html;
  }

  function settingsHTML() {
    const d = S.data;
    const herLink = location.origin + '/';
    return `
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
        <p class="muted">Send her this. She opens it on her iPhone, then adds it to her Home Screen so she gets notifications.</p>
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
  document.addEventListener('click', async (e) => {
    const tabBtn = e.target.closest('[data-tab]');
    if (tabBtn) {
      if (S.tab === 'write' && S.view !== 'letter') syncDraft();
      S.tab = tabBtn.dataset.tab; S.view = S.tab; render(); return;
    }
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const act = el.dataset.act;
    const findMsg = () => S.data.messages.find((m) => m.id === el.dataset.id);

    switch (act) {
      case 'open-env': {
        const m = findMsg();
        el.classList.add('opening');
        setTimeout(() => openLetter(m), 1150);
        break;
      }
      case 'open': openLetter(findMsg()); break;
      case 'letter-back':
        S.view = S.letterBack || 'home';
        if (S.letter && S.letter._draft) { S.tab = 'write'; S.view = 'write'; }
        S.letter = null;
        if (S.data.role === 'her') load().catch(() => {}).finally(render); else render();
        break;
      case 'zoom': {
        const lb = document.getElementById('lightbox');
        $('img', lb).src = el.src; lb.hidden = false;
        break;
      }
      case 'enable-push':
        try { if (await enablePush()) { toast('Notifications are on 💗'); if (S.data.role === 'me') await load(); render(); } }
        catch { toast('Couldn’t turn on notifications. Try again?'); }
        break;
      // writer
      case 'toggle': syncDraft(); S.draft[el.dataset.k] = !S.draft[el.dataset.k]; renderWriterKeepScroll(); break;
      case 'add-photo': $('#f-photos').click(); break;
      case 'rm-photo': syncDraft(); S.draft.photos.splice(Number(el.dataset.i), 1); $('#thumbs').innerHTML = thumbsHTML(); break;
      case 'new-draft': S.draft = newDraft(); render(); break;
      case 'preview-draft': {
        syncDraft();
        const d = S.draft;
        openLetter({ _draft: true, title: d.title, body: d.body, verse: d.showVerse ? d.verse : '', verseRef: d.showVerse ? d.verseRef : '',
          photos: d.showPhotos ? d.photos : [], link: d.showLink ? d.link : '', unlockAt: draftUnlockAt(d) }, { back: 'write' });
        break;
      }
      case 'save': saveDraft(); break;
      case 'view': openLetter(findMsg(), { animate: false, back: 'letters' }); break;
      case 'edit': editLetter(findMsg()); break;
      case 'delete':
        if (!confirm('Delete this letter? This can’t be undone.')) return;
        try {
          await api(`/api/messages/${el.dataset.id}`, { method: 'DELETE' });
          if (S.draft && S.draft.id === el.dataset.id) S.draft = newDraft();
          await load(); render(); toast('Letter deleted');
        } catch (err) { toast(err.message); }
        break;
      case 'save-name':
        try { await api('/api/settings', { method: 'POST', json: { herName: $('#s-name').value } }); await load(); toast('Saved 💗'); render(); }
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
          toast(r.sent ? 'Test notification sent 💗' : 'It didn’t go through. She may need to turn notifications back on.');
          await load(); render();
        } catch (err) { toast(err.message); }
        break;
      case 'preview-her': S.previewHer = true; S.view = 'home'; render(); break;
      case 'end-preview': S.previewHer = false; S.view = S.tab; render(); break;
    }
  });

  document.addEventListener('change', async (e) => {
    if (e.target.id === 's-countdown') {
      try { await api('/api/settings', { method: 'POST', json: { showCountdown: e.target.checked } }); S.data.showCountdown = e.target.checked; toast('Saved 💗'); }
      catch (err) { toast(err.message); }
    }
  });

  document.getElementById('lightbox').addEventListener('click', (e) => { e.currentTarget.hidden = true; });

  // Hidden way to turn a phone into the writer: hold the heart logo for 3 seconds and paste your writer link.
  let holdTimer;
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('#logo')) return;
    holdTimer = setTimeout(() => {
      const v = prompt('Paste your writer link:');
      if (!v) return;
      const m = v.match(/[?#&]me=([^&#\s]+)/);
      const key = m ? decodeURIComponent(m[1]) : v.trim();
      storeSet(KEY_STORE, key);
      location.replace('/');
    }, 3000);
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((t) => document.addEventListener(t, () => clearTimeout(holdTimer)));

  init();
})();
