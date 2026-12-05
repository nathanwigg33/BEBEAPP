# BEBE APP 💗

Little letters, just for her. Write a letter (with scripture, photos or a song if you like), choose when it unlocks, and she gets a notification the moment it does.

## How it works
- **Login screen ("Who's here?")**: two choices, **Yo my BEBE** (her) and **IM YO BEBE** (you), each with a photo you set in Settings. The phone remembers the choice; the ⇄ button switches back.
- **IM YO BEBE** needs your 4-digit PIN (set it in Settings). After 8 wrong tries it locks for 15 minutes. Switching away with ⇄ logs you out on that phone. Your private writer link still works as a backup.
- **Her side**: her newest unopened letter waits in a sealed envelope she taps to open. Below it are a countdown to the next letter (she never sees what's in it early), the **Open When…** sections, and every letter she's received.
- **Open When…**: letters she can open any time, grouped into sections (starts with Your identity, When you're sad, Time to rejoice). Add, rename, reorder or delete sections and their letters under the **Open When** tab. These never send notifications.
- **Your side**: **Write / Letters / Open When / Settings**. Only you can write or see upcoming letters.
- **Unlocking**: a scheduled job runs every minute. When a letter's time comes, she gets a push notification.
- **Opened receipts**: when she opens a letter you'll see "Opened ✓". If notifications are on for your phone, you'll get a notification too.

## Notifications on iPhone
iPhones only allow web-app notifications once the app is on the Home Screen: open the link in Safari → Share → **Add to Home Screen** → open BEBE from the home screen → tap **Turn on notifications**.

## What's in here
- `worker.js`: the Cloudflare Worker: API, scheduling, and Web Push (keys are generated on first run and kept in the database).
- `public/`: the app (`index.html`, `app.js`, `styles.css`), the service worker for notifications (`sw.js`) and icons.
- `wrangler.jsonc`: Cloudflare settings. **D1 database** `bebe-app` (letters, notification sign-ups, settings) and **KV namespace** `bebe-app-photos` (photos).

Tables create themselves the first time the app runs.

## Publishing (Cloudflare + GitHub)
Same as Pickoff: Cloudflare Workers is connected to this repo, so every push to `main` publishes automatically. The Worker is named **bebeapp**, so the app lives at **https://bebeapp.nathanmwiggy.workers.dev**. The `name` in `wrangler.jsonc` must match the Worker's name in the dashboard.

## Testing locally
`npx wrangler dev` runs it at http://localhost:8787 with a local database. The first writer request prints a local writer key in the terminal; open `http://localhost:8787/?me=<key>`.
