// BEBE APP — Cloudflare Worker
// Stores letters in D1, photos in KV, and sends Web Push notifications
// when a letter unlocks (checked every minute by the cron trigger).

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS messages (
     id TEXT PRIMARY KEY,
     title TEXT NOT NULL DEFAULT '',
     body TEXT NOT NULL DEFAULT '',
     verse TEXT NOT NULL DEFAULT '',
     verse_ref TEXT NOT NULL DEFAULT '',
     photos TEXT NOT NULL DEFAULT '[]',
     link TEXT NOT NULL DEFAULT '',
     unlock_at INTEGER NOT NULL,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     opened_at INTEGER,
     notified_at INTEGER
   )`,
  `CREATE INDEX IF NOT EXISTS messages_unlock ON messages(unlock_at)`,
  `CREATE TABLE IF NOT EXISTS subscriptions (
     endpoint TEXT PRIMARY KEY,
     p256dh TEXT NOT NULL,
     auth TEXT NOT NULL,
     role TEXT NOT NULL,
     created_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS categories (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     emoji TEXT NOT NULL DEFAULT '💌',
     sort INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL
   )`,
];

// "Open When…" sections she starts with. Added once; after that they're yours to rename or delete.
const STARTER_CATEGORIES = [
  ['Your identity', '👑'],
  ['When you’re sad', '🌧️'],
  ['Time to rejoice', '🎉'],
];

const MAX_PHOTO_BYTES = 12 * 1024 * 1024;

export default {
  async fetch(request, env, ctx) {
    try {
      await setup(env);
      const url = new URL(request.url);
      if (url.protocol === 'https:') rememberOrigin(env, url.origin, ctx);
      if (url.pathname.startsWith('/api/')) return await api(request, env, ctx, url);
      return env.ASSETS.fetch(request);
    } catch (err) {
      console.error(err);
      return json({ error: 'Something went wrong. Please try again.' }, 500);
    }
  },

  async scheduled(_event, env, ctx) {
    await setup(env);
    ctx.waitUntil(deliverDue(env));
  },
};

/* ---------------- setup & helpers ---------------- */

let ready = null;
function setup(env) {
  if (!ready) {
    ready = (async () => {
      await env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s)));
      // Letters in an "Open When…" section carry their section's id.
      const cols = await env.DB.prepare('PRAGMA table_info(messages)').all();
      if (!cols.results.some((c) => c.name === 'category_id')) {
        await env.DB.prepare('ALTER TABLE messages ADD COLUMN category_id TEXT').run().catch(() => {});
      }
      const seeded = await env.DB.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('categories_seeded', '1')").run();
      if (seeded.meta.changes > 0) {
        const now = Date.now();
        await env.DB.batch(STARTER_CATEGORIES.map(([name, emoji], i) =>
          env.DB.prepare('INSERT INTO categories (id, name, emoji, sort, created_at) VALUES (?, ?, ?, ?, ?)')
            .bind(crypto.randomUUID(), name, emoji, i, now)));
      }
    })().catch((e) => {
      ready = null;
      throw e;
    });
  }
  return ready;
}

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });
}

async function getSetting(env, key) {
  const row = await env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first();
  return row ? row.value : null;
}

async function setSetting(env, key, value) {
  await env.DB.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).bind(key, String(value)).run();
}

let originSaved = false;
function rememberOrigin(env, origin, ctx) {
  if (originSaved) return;
  originSaved = true;
  ctx.waitUntil(setSetting(env, 'origin', origin).catch(() => (originSaved = false)));
}

function randomToken(bytes = 24) {
  return b64u(crypto.getRandomValues(new Uint8Array(bytes)));
}

async function writerKey(env) {
  let key = await getSetting(env, 'writer_key');
  if (!key) {
    await env.DB.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)')
      .bind('writer_key', randomToken()).run();
    key = await getSetting(env, 'writer_key');
    console.log('Writer link key created:', key);
  }
  return key;
}

async function isWriter(request, env) {
  const given = request.headers.get('x-bebe-key') || new URL(request.url).searchParams.get('me') || '';
  if (!given) return false;
  const key = await writerKey(env);
  if (given.length !== key.length) return false;
  let diff = 0;
  for (let i = 0; i < key.length; i++) diff |= given.charCodeAt(i) ^ key.charCodeAt(i);
  return diff === 0;
}

function rowToMessage(r) {
  return {
    id: r.id,
    title: r.title,
    body: r.body,
    verse: r.verse,
    verseRef: r.verse_ref,
    photos: safeJson(r.photos, []),
    link: r.link,
    unlockAt: r.unlock_at,
    createdAt: r.created_at,
    openedAt: r.opened_at,
    notifiedAt: r.notified_at,
    categoryId: r.category_id || null,
  };
}

async function categoryExists(env, id) {
  return !!(await env.DB.prepare('SELECT 1 AS x FROM categories WHERE id = ?').bind(id).first());
}

function rowToCategory(r) {
  return { id: r.id, name: r.name, emoji: r.emoji, sort: r.sort };
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', enc.encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function safeJson(text, fallback) {
  try { return JSON.parse(text); } catch { return fallback; }
}

function cleanText(v, max) {
  return typeof v === 'string' ? v.slice(0, max) : '';
}

function cleanMessageInput(input) {
  const photos = Array.isArray(input.photos)
    ? input.photos.filter((p) => typeof p === 'string' && /^[a-f0-9-]{36}$/.test(p)).slice(0, 30)
    : [];
  let link = cleanText(input.link, 1000).trim();
  if (link && !/^https?:\/\//i.test(link)) link = 'https://' + link;
  const unlockAt = Number(input.unlockAt);
  return {
    title: cleanText(input.title, 200).trim(),
    body: cleanText(input.body, 50000),
    verse: cleanText(input.verse, 5000).trim(),
    verseRef: cleanText(input.verseRef, 200).trim(),
    photos,
    link,
    unlockAt: Number.isFinite(unlockAt) && unlockAt > 0 ? Math.round(unlockAt) : Date.now(),
    categoryId: typeof input.categoryId === 'string' && /^[a-f0-9-]{36}$/.test(input.categoryId) ? input.categoryId : null,
  };
}

function isEmptyMessage(m) {
  return !m.title && !m.body.trim() && !m.verse && !m.photos.length && !m.link;
}

/* ---------------- API ---------------- */

async function api(request, env, ctx, url) {
  const path = url.pathname.replace(/\/+$/, '');
  const method = request.method;
  const writer = await isWriter(request, env);
  const now = Date.now();

  // Home-screen settings. The writer's copy opens straight into writer mode.
  if (path === '/api/manifest' && method === 'GET') {
    const me = writer ? url.searchParams.get('me') : null;
    return new Response(JSON.stringify(manifest(me)), {
      headers: { 'content-type': 'application/manifest+json', 'cache-control': 'no-store' },
    });
  }

  if (path === '/api/state' && method === 'GET') {
    const herName = (await getSetting(env, 'her_name')) || 'Bebe';
    const showCountdown = (await getSetting(env, 'show_countdown')) !== '0';
    const herPhoto = (await getSetting(env, 'her_photo')) || null;
    const myPhoto = (await getSetting(env, 'my_photo')) || null;
    const splashPhoto = (await getSetting(env, 'splash_photo')) || null;
    const vapidPublicKey = (await vapidKeys(env)).publicKey;
    const cats = await env.DB.prepare('SELECT * FROM categories ORDER BY sort, created_at').all();
    const categories = cats.results.map(rowToCategory);
    const common = { now, herName, herPhoto, myPhoto, splashPhoto, vapidPublicKey, categories };
    if (writer) {
      const { results } = await env.DB.prepare('SELECT * FROM messages ORDER BY unlock_at DESC').all();
      const subs = await env.DB.prepare('SELECT role, COUNT(*) AS n FROM subscriptions GROUP BY role').all();
      const counts = Object.fromEntries(subs.results.map((r) => [r.role, r.n]));
      return json({
        ...common, role: 'me', showCountdown,
        hasPin: !!(await getSetting(env, 'pin_hash')),
        herDevices: counts.her || 0, myDevices: counts.me || 0,
        messages: results.map(rowToMessage),
      });
    }
    // Her copy: daily letters that have unlocked, plus every "Open When…" letter.
    const { results } = await env.DB.prepare(
      'SELECT * FROM messages WHERE category_id IS NOT NULL OR unlock_at <= ? ORDER BY unlock_at DESC'
    ).bind(now).all();
    let nextUnlockAt = null;
    if (showCountdown) {
      const next = await env.DB.prepare('SELECT MIN(unlock_at) AS t FROM messages WHERE category_id IS NULL AND unlock_at > ?').bind(now).first();
      nextUnlockAt = next ? next.t : null;
    }
    return json({
      ...common, role: 'her', nextUnlockAt,
      hasPin: !!(await getSetting(env, 'pin_hash')),
      messages: results.map((r) => {
        const m = rowToMessage(r);
        delete m.notifiedAt;
        return m;
      }),
    });
  }

  // Logging into "IM YO BEBE" with the PIN hands back the writer key for this phone.
  if (path === '/api/login' && method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const pinHash = await getSetting(env, 'pin_hash');
    if (!pinHash) return json({ error: 'No PIN has been set yet.' }, 409);
    const lock = safeJson((await getSetting(env, 'pin_fail')) || '{}', {});
    if (lock.until && lock.until > now) {
      const mins = Math.ceil((lock.until - now) / 60000);
      return json({ error: `Too many tries. Try again in ${mins} minute${mins === 1 ? '' : 's'}.` }, 429);
    }
    const salt = (await getSetting(env, 'pin_salt')) || '';
    const pin = typeof body.pin === 'string' ? body.pin : '';
    if (pin && (await sha256Hex(salt + pin)) === pinHash) {
      await setSetting(env, 'pin_fail', '{}');
      return json({ ok: true, key: await writerKey(env) });
    }
    const count = (lock.count || 0) + 1;
    await setSetting(env, 'pin_fail', JSON.stringify(count >= 8 ? { count: 0, until: now + 15 * 60000 } : { count }));
    return json({ error: 'That’s not the PIN.' }, 401);
  }

  // The opening-screen picture, at a fixed address so the page can show it right away.
  if (path === '/api/splash-photo' && method === 'GET') {
    const id = await getSetting(env, 'splash_photo');
    const found = id ? await env.PHOTOS.getWithMetadata(id, 'arrayBuffer') : null;
    if (!found || !found.value) return new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } });
    return new Response(found.value, {
      headers: { 'content-type': (found.metadata && found.metadata.type) || 'image/jpeg', 'cache-control': 'public, max-age=300' },
    });
  }

  // Photos are served to anyone with the link; ids are random and unguessable.
  const photoMatch = path.match(/^\/api\/photos\/([a-f0-9-]{36})$/);
  if (photoMatch && method === 'GET') {
    const { value, metadata } = await env.PHOTOS.getWithMetadata(photoMatch[1], 'arrayBuffer');
    if (!value) return json({ error: 'Photo not found' }, 404);
    return new Response(value, {
      headers: {
        'content-type': (metadata && metadata.type) || 'image/jpeg',
        'cache-control': 'public, max-age=31536000, immutable',
      },
    });
  }

  const openMatch = path.match(/^\/api\/messages\/([a-f0-9-]{36})\/open$/);
  if (openMatch && method === 'POST') {
    if (writer) return json({ ok: true, preview: true });
    const res = await env.DB.prepare(
      'UPDATE messages SET opened_at = ? WHERE id = ? AND opened_at IS NULL AND unlock_at <= ?'
    ).bind(now, openMatch[1], now).run();
    if (res.meta.changes > 0) {
      const row = await env.DB.prepare('SELECT title FROM messages WHERE id = ?').bind(openMatch[1]).first();
      const herName = (await getSetting(env, 'her_name')) || 'Bebe';
      ctx.waitUntil(notifyRole(env, 'me', {
        title: `${herName} opened your letter 💕`,
        body: row && row.title ? `“${row.title}”` : 'She just read it.',
        url: '/',
      }));
    }
    return json({ ok: true });
  }

  if (path === '/api/subscribe' && method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const sub = body.subscription || {};
    const keys = sub.keys || {};
    if (typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || !keys.p256dh || !keys.auth) {
      return json({ error: 'That notification sign-up looks incomplete.' }, 400);
    }
    await env.DB.prepare(
      `INSERT INTO subscriptions (endpoint, p256dh, auth, role, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, role = excluded.role`
    ).bind(sub.endpoint, keys.p256dh, keys.auth, writer ? 'me' : 'her', now).run();
    return json({ ok: true });
  }

  if (path === '/api/unsubscribe' && method === 'POST') {
    const body = await request.json().catch(() => ({}));
    if (typeof body.endpoint === 'string') {
      await env.DB.prepare('DELETE FROM subscriptions WHERE endpoint = ?').bind(body.endpoint).run();
    }
    return json({ ok: true });
  }

  /* ----- everything below is writer-only ----- */
  if (!writer) return json({ error: 'Only the writer can do that.' }, 403);

  if (path === '/api/photos' && method === 'POST') {
    const type = (request.headers.get('content-type') || 'image/jpeg').split(';')[0];
    if (!type.startsWith('image/')) return json({ error: 'Please choose a photo.' }, 400);
    const buf = await request.arrayBuffer();
    if (!buf.byteLength) return json({ error: 'That photo was empty.' }, 400);
    if (buf.byteLength > MAX_PHOTO_BYTES) return json({ error: 'That photo is too large.' }, 413);
    const id = crypto.randomUUID();
    await env.PHOTOS.put(id, buf, { metadata: { type } });
    return json({ id });
  }

  if (path === '/api/messages' && method === 'POST') {
    const m = cleanMessageInput(await request.json().catch(() => ({})));
    if (isEmptyMessage(m)) return json({ error: 'Write something (or add a photo, verse or song) first.' }, 400);
    if (m.categoryId && !(await categoryExists(env, m.categoryId))) return json({ error: 'That section no longer exists.' }, 400);
    const id = crypto.randomUUID();
    // "Open When…" letters are always available and never send a notification.
    if (m.categoryId) m.unlockAt = now;
    const deliverNow = m.unlockAt <= now;
    await env.DB.prepare(
      `INSERT INTO messages (id, title, body, verse, verse_ref, photos, link, unlock_at, created_at, updated_at, notified_at, category_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(id, m.title, m.body, m.verse, m.verseRef, JSON.stringify(m.photos), m.link,
      m.unlockAt, now, now, deliverNow ? now : null, m.categoryId).run();
    if (deliverNow && !m.categoryId) ctx.waitUntil(notifyHerAbout(env, { id, title: m.title }));
    return json({ ok: true, id });
  }

  const msgMatch = path.match(/^\/api\/messages\/([a-f0-9-]{36})$/);
  if (msgMatch && method === 'PUT') {
    const id = msgMatch[1];
    const old = await env.DB.prepare('SELECT * FROM messages WHERE id = ?').bind(id).first();
    if (!old) return json({ error: 'That letter no longer exists.' }, 404);
    const m = cleanMessageInput(await request.json().catch(() => ({})));
    if (isEmptyMessage(m)) return json({ error: 'Write something (or add a photo, verse or song) first.' }, 400);
    if (m.categoryId && !(await categoryExists(env, m.categoryId))) return json({ error: 'That section no longer exists.' }, 400);
    if (m.categoryId) m.unlockAt = old.category_id ? old.unlock_at : now;
    const future = m.unlockAt > now;
    // Moving a letter into the future makes it unread again; otherwise keep what happened.
    const notifiedAt = future ? null : (old.notified_at || now);
    const openedAt = future ? null : old.opened_at;
    await env.DB.prepare(
      `UPDATE messages SET title = ?, body = ?, verse = ?, verse_ref = ?, photos = ?, link = ?,
         unlock_at = ?, updated_at = ?, notified_at = ?, opened_at = ?, category_id = ? WHERE id = ?`
    ).bind(m.title, m.body, m.verse, m.verseRef, JSON.stringify(m.photos), m.link,
      m.unlockAt, now, notifiedAt, openedAt, m.categoryId, id).run();
    const removed = safeJson(old.photos, []).filter((p) => !m.photos.includes(p));
    ctx.waitUntil(Promise.all(removed.map((p) => env.PHOTOS.delete(p))));
    if (!future && !old.notified_at && !m.categoryId) ctx.waitUntil(notifyHerAbout(env, { id, title: m.title }));
    return json({ ok: true, id });
  }

  if (msgMatch && method === 'DELETE') {
    const old = await env.DB.prepare('SELECT photos FROM messages WHERE id = ?').bind(msgMatch[1]).first();
    await env.DB.prepare('DELETE FROM messages WHERE id = ?').bind(msgMatch[1]).run();
    if (old) ctx.waitUntil(Promise.all(safeJson(old.photos, []).map((p) => env.PHOTOS.delete(p))));
    return json({ ok: true });
  }

  if (path === '/api/settings' && method === 'POST') {
    const body = await request.json().catch(() => ({}));
    if (typeof body.herName === 'string' && body.herName.trim()) await setSetting(env, 'her_name', body.herName.trim().slice(0, 60));
    if (typeof body.showCountdown === 'boolean') await setSetting(env, 'show_countdown', body.showCountdown ? '1' : '0');
    // Login-screen pictures: a photo id, or null to remove.
    for (const [field, key] of [['herPhoto', 'her_photo'], ['myPhoto', 'my_photo'], ['splashPhoto', 'splash_photo']]) {
      if (!(field in body)) continue;
      const v = body[field];
      if (v !== null && !(typeof v === 'string' && /^[a-f0-9-]{36}$/.test(v))) continue;
      const old = await getSetting(env, key);
      if (v) await setSetting(env, key, v);
      else await env.DB.prepare('DELETE FROM settings WHERE key = ?').bind(key).run();
      if (old && old !== v) ctx.waitUntil(env.PHOTOS.delete(old));
    }
    return json({ ok: true });
  }

  if (path === '/api/pin' && method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const pin = typeof body.pin === 'string' ? body.pin : '';
    if (!/^\d{4}$/.test(pin)) return json({ error: 'Your PIN needs to be 4 numbers.' }, 400);
    const salt = randomToken(16);
    await setSetting(env, 'pin_salt', salt);
    await setSetting(env, 'pin_hash', await sha256Hex(salt + pin));
    await setSetting(env, 'pin_fail', '{}');
    return json({ ok: true });
  }

  if (path === '/api/categories' && method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const name = cleanText(body.name, 80).trim();
    if (!name) return json({ error: 'Give the section a name.' }, 400);
    const emoji = cleanText(body.emoji, 16).trim() || '💌';
    const max = await env.DB.prepare('SELECT MAX(sort) AS s FROM categories').first();
    const id = crypto.randomUUID();
    await env.DB.prepare('INSERT INTO categories (id, name, emoji, sort, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(id, name, emoji, ((max && max.s) ?? -1) + 1, now).run();
    return json({ ok: true, id });
  }

  const catMatch = path.match(/^\/api\/categories\/([a-f0-9-]{36})$/);
  if (catMatch && method === 'PUT') {
    const body = await request.json().catch(() => ({}));
    const name = cleanText(body.name, 80).trim();
    if (!name) return json({ error: 'Give the section a name.' }, 400);
    const emoji = cleanText(body.emoji, 16).trim() || '💌';
    await env.DB.prepare('UPDATE categories SET name = ?, emoji = ? WHERE id = ?').bind(name, emoji, catMatch[1]).run();
    if (typeof body.move === 'number') {
      // Swap places with the neighbour above (-1) or below (+1).
      const { results } = await env.DB.prepare('SELECT id FROM categories ORDER BY sort, created_at').all();
      const ids = results.map((r) => r.id);
      const i = ids.indexOf(catMatch[1]);
      const j = i + (body.move < 0 ? -1 : 1);
      if (i >= 0 && j >= 0 && j < ids.length) [ids[i], ids[j]] = [ids[j], ids[i]];
      await env.DB.batch(ids.map((cid, n) => env.DB.prepare('UPDATE categories SET sort = ? WHERE id = ?').bind(n, cid)));
    }
    return json({ ok: true });
  }

  if (catMatch && method === 'DELETE') {
    const { results } = await env.DB.prepare('SELECT photos FROM messages WHERE category_id = ?').bind(catMatch[1]).all();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM messages WHERE category_id = ?').bind(catMatch[1]),
      env.DB.prepare('DELETE FROM categories WHERE id = ?').bind(catMatch[1]),
    ]);
    ctx.waitUntil(Promise.all(results.flatMap((r) => safeJson(r.photos, [])).map((p) => env.PHOTOS.delete(p))));
    return json({ ok: true });
  }

  if (path === '/api/test-push' && method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const role = body.to === 'me' ? 'me' : 'her';
    const result = await notifyRole(env, role, role === 'her'
      ? { title: 'BEBE APP 💗', body: 'Just checking that notifications work. Love you!', url: '/' }
      : { title: 'BEBE APP 💗', body: 'Notifications are working on this phone.', url: '/' });
    return json({ ok: true, ...result });
  }

  return json({ error: 'Not found' }, 404);
}

function manifest(writerKeyParam) {
  return {
    name: 'BEBE APP',
    short_name: 'BEBE',
    description: 'Little letters, just for you.',
    id: writerKeyParam ? '/?writer' : '/',
    start_url: writerKeyParam ? `/?me=${encodeURIComponent(writerKeyParam)}` : '/',
    scope: '/',
    display: 'standalone',
    background_color: '#f8f3ee',
    theme_color: '#f6eee8',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}

/* ---------------- delivering letters ---------------- */

async function deliverDue(env) {
  const now = Date.now();
  const { results } = await env.DB.prepare(
    'SELECT id, title FROM messages WHERE notified_at IS NULL AND unlock_at <= ? ORDER BY unlock_at'
  ).bind(now).all();
  for (const msg of results) {
    // Claim it first so two runs never notify twice.
    const claim = await env.DB.prepare('UPDATE messages SET notified_at = ? WHERE id = ? AND notified_at IS NULL')
      .bind(now, msg.id).run();
    if (claim.meta.changes > 0) await notifyHerAbout(env, msg);
  }
}

function notifyHerAbout(env, msg) {
  return notifyRole(env, 'her', {
    title: 'A new letter for you 💌',
    body: msg.title ? `“${msg.title}” is waiting for you.` : 'Something sweet is waiting for you. Tap to open.',
    url: `/?open=${msg.id}`,
    tag: msg.id,
  });
}

async function notifyRole(env, role, payload) {
  const { results } = await env.DB.prepare('SELECT * FROM subscriptions WHERE role = ?').bind(role).all();
  let sent = 0, failed = 0;
  await Promise.all(results.map(async (sub) => {
    try {
      const status = await sendPush(env, sub, payload);
      if (status === 404 || status === 410) {
        await env.DB.prepare('DELETE FROM subscriptions WHERE endpoint = ?').bind(sub.endpoint).run();
        failed++;
      } else if (status >= 200 && status < 300) {
        sent++;
      } else {
        console.warn('Push failed', status, sub.endpoint.slice(0, 60));
        failed++;
      }
    } catch (e) {
      console.error('Push error', e);
      failed++;
    }
  }));
  return { devices: results.length, sent, failed };
}

/* ---------------- Web Push (VAPID + aes128gcm, RFC 8291/8292) ---------------- */

const enc = new TextEncoder();

function b64u(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function unb64u(str) {
  let s = str.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concat(...parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

let vapidCache = null;
async function vapidKeys(env) {
  if (vapidCache) return vapidCache;
  let pub = await getSetting(env, 'vapid_public');
  let priv = await getSetting(env, 'vapid_private');
  if (!pub || !priv) {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const newPub = b64u(await crypto.subtle.exportKey('raw', kp.publicKey));
    const newPriv = JSON.stringify(await crypto.subtle.exportKey('jwk', kp.privateKey));
    // Keep whichever pair was saved first if two requests race.
    await env.DB.batch([
      env.DB.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').bind('vapid_public', newPub),
      env.DB.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').bind('vapid_private', newPriv),
    ]);
    pub = await getSetting(env, 'vapid_public');
    priv = await getSetting(env, 'vapid_private');
  }
  const privateKey = await crypto.subtle.importKey('jwk', JSON.parse(priv), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  vapidCache = { publicKey: pub, privateKey };
  return vapidCache;
}

async function vapidAuthHeader(env, endpoint) {
  const { publicKey, privateKey } = await vapidKeys(env);
  const origin = (await getSetting(env, 'origin')) || '';
  const sub = origin.startsWith('https://') ? origin : 'mailto:bebe-app@example.com';
  const header = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(enc.encode(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
    sub,
  })));
  const unsigned = `${header}.${claims}`;
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, enc.encode(unsigned));
  return `vapid t=${unsigned}.${b64u(sig)}, k=${publicKey}`;
}

async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

export async function encryptPayload(p256dhB64, authB64, plaintext) {
  const uaPublic = unb64u(p256dhB64);
  const authSecret = unb64u(authB64);
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const local = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, local.privateKey, 256));

  const keyInfo = concat(enc.encode('WebPush: info\0'), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, shared, keyInfo, 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  const record = concat(plaintext, new Uint8Array([2])); // 0x02 = last record
  const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, record));

  const rs = new Uint8Array([0, 0, 16, 0]); // record size 4096
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
}

async function sendPush(env, sub, payload) {
  const body = await encryptPayload(sub.p256dh, sub.auth, enc.encode(JSON.stringify(payload)));
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidAuthHeader(env, sub.endpoint),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '86400',
      Urgency: 'high',
    },
    body,
  });
  return res.status;
}
