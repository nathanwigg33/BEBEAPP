# BEBE APP 💗

Little letters, just for her. Write a letter (with scripture, photos or a song if you like), choose when it unlocks, and she gets a notification the moment it does.

## How it works
- **Her side** (`/`): her newest unopened letter waits in a sealed envelope she taps to open. Below it are a countdown to the next letter (she never sees what's in it early) and every letter she's received.
- **Your side (writer mode)**: open your private writer link once on your phone. That phone then shows **Write / Letters / Settings**. Nobody else can write or see upcoming letters.
  - Lost writer mode (new phone, cleared Safari)? Open the writer link again, or press and hold the heart logo for 3 seconds and paste the link.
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
