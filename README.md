# FitCheck SG

FitCheck SG combines Singapore haze readings and ActiveSG gym crowd snapshots in a responsive dashboard and Telegram bot. It is a personal utility and portfolio project focused on reliable external-data handling, useful status information, and a small shared backend.

## Features

### Air quality

- Regional **24-hour PSI** and **1-hour PM2.5** readings, shown as separate measurements.
- Highest regional values with their region names, source timestamps, stale indicators, and loading/error states.
- PSI and PM2.5 are shown in separate labeled regional columns with category ranges and a legend for each measurement.
- The dashboard checks haze every five minutes and saved gym capacity every ten minutes. The official haze datasets update every 15 minutes, so repeated readings between source updates are expected.
- A light/dark mode toggle remembers the choice in the browser. The dashboard layout adapts to mobile screens.
- A link to official haze and health guidance at [haze.gov.sg](https://www.haze.gov.sg/).

### ActiveSG gyms

- Latest reported capacity and closure status for supported ActiveSG gyms.
- Browser Run collector reads ActiveSG's public capacity endpoint and publishes a normalized snapshot to Cloudflare KV.
- Automatic collection every 15 minutes during gym hours: 7:00 a.m.–9:45 p.m. SGT, plus a final 10:00 p.m. SGT snapshot.
- The dashboard supports gym-name search and filters for open/closed status and reported crowd level.
- `/gym` reads the latest saved snapshot. It does not launch another Browser Run fetch, so it remains available outside collection hours; the snapshot may be marked stale.
- `/gymprefs` lets each Telegram user choose any number of gyms to display with `/gym`. If no gyms are selected, `/gym` shows all gyms. Preferences are stored per Telegram user in KV; gym alerts require at least one selected gym and include only those selected locations.
- `/gymalerts` sends scheduled updates for selected gyms every hour or every three hours, or can be turned off. It uses the existing snapshot and does not add Browser Run calls. The alert check runs at minute 10 each hour (the same check as haze alerts); updates are sent only when a fresh gym snapshot is available. Automated snapshots are collected from 7:00 a.m. to 10:00 p.m. SGT.
- If a refresh fails, the dashboard and bot keep the last saved snapshot and explain the issue. A 0% reading is not treated as proof that a gym is quiet.

### Telegram commands

- `/start` and `/help` — welcome and command guide.
- `/haze` — latest regional PSI and PM2.5 readings.
- `/hazealerts` — opt in to haze updates every hour or every three hours, or turn them off.
- `/gym` — latest snapshot for your selected gyms.
- `/gymprefs` — choose the gyms shown by `/gym`.
- `/gymalerts` — schedule gym updates every hour or every three hours, or turn them off.

The deployed bot uses Telegram webhooks. `npm run bot` runs a separate local long-polling bot for development.

## Architecture

```mermaid
flowchart LR
  NEA[NEA data via data.gov.sg] --> Worker[Cloudflare Worker API]
  ActiveSG[ActiveSG capacity endpoint] --> BrowserRun[Cloudflare Browser Run]
  BrowserRun --> Collector[15-minute scheduled collector]
  Collector --> KV[(Cloudflare KV)]
  KV --> Worker
  Worker --> Dashboard[React dashboard]
  Worker --> Telegram[Telegram webhook bot]
  Telegram --> KV
```

The Cloudflare Worker hosts the production dashboard, API, scheduled jobs, and Telegram webhook. The local Express API serves development requests. Both the dashboard and bot use the same normalization and formatting modules where practical.

## Technology

- React, TypeScript, Vite
- Node.js and Express for local API development
- Cloudflare Workers, Cron Triggers, Browser Run, and KV for production
- grammY for the Telegram bot
- Zod for validating external data
- NEA readings through data.gov.sg; ActiveSG capacity through its public, undocumented endpoint

## Run locally

Requires Node.js 22 or newer.

```powershell
npm install
Copy-Item .env.example .env
npm run dev
```

The dashboard is available at `http://localhost:5173`; the local API listens on `http://localhost:3001`.

For local gym data, set `CLOUDFLARE_WORKER_URL` in `.env` to the deployed Worker URL. The local API reads the Worker’s KV-backed snapshot. Without it, the local provider may try ActiveSG directly, which can return HTTP 403.

Optional `DATA_GOV_SG_API_KEY` raises the data.gov.sg request limit. `CF_ACCOUNT_ID`, `CF_API_TOKEN`, and `CF_KV_NAMESPACE_ID` are only needed for the older Python/GitHub Actions collector described under limitations; they are not needed for normal local development or the deployed Browser Run collector. Keep `.env` private; never put bot tokens or API keys in frontend variables or commit them.

### Local Telegram development

Create a bot with BotFather and put `TELEGRAM_BOT_TOKEN` in `.env`, then run:

```powershell
npm run bot
```

Telegram allows only one update-delivery method per bot at a time. To switch an existing bot from its Cloudflare webhook to local long polling, run `npm run bot:delete-webhook` first. After stopping local polling, run `npm run bot:set-webhook` to restore the webhook. Use a separate development bot when possible. In local polling mode, gym selections are kept in memory and are lost when the bot restarts. Scheduled haze and gym alerts are only available on the deployed Worker.

## Data sources and freshness

- **24-hour PSI:** [data.gov.sg PSI dataset](https://data.gov.sg/datasets/d_fe37906a0182569d891506e815e819b7/view), fetched from `https://api-open.data.gov.sg/v2/real-time/api/psi`.
- **1-hour PM2.5:** [data.gov.sg PM2.5 dataset](https://data.gov.sg/datasets/d_e1058d6974c877257e32048ab128ad83/view), fetched from `https://api-open.data.gov.sg/v2/real-time/api/pm25`.
- The dashboard reads PSI's `psi_twenty_four_hourly` and PM2.5's `pm25_one_hourly` fields. PSI's 24-hour PM2.5 pollutant field is not used as the 1-hour PM2.5 reading.
- data.gov.sg lists both PSI and PM2.5 datasets as updating every 15 minutes. FitCheck checks the haze endpoint every five minutes; a check may return the same source reading until the next dataset update.
- PSI is flagged stale after 45 minutes; 1-hour PM2.5 after 2.5 hours. The server validates the provider response, applies request timeouts, and reports upstream errors rather than inventing readings.
- ActiveSG data comes from `https://activesg.gov.sg/api/trpc/pass.getFacilityCapacities` through Cloudflare Browser Run. This is an undocumented public endpoint and may change or become unavailable. The Worker stores only the latest snapshot, not a historical time series.
- Gym snapshots are considered stale after 20 minutes. Outside collection hours, `/api/gyms`, the dashboard, and `/gym` continue to show the latest saved snapshot with its timestamp and stale status.

PSI and PM2.5 are different measurements and are not interchangeable. FitCheck SG is informational and is not a substitute for official health advice. Follow [official haze guidance](https://www.haze.gov.sg/), especially if you are sensitive to haze or have a respiratory condition.

## API

- `GET /api/health` — Worker health check.
- `GET /api/haze/current` — normalized regional PSI and PM2.5 data.
- `GET /api/gyms` — latest KV-backed gym snapshot, including timestamps, stale state, and refresh status.
- `POST /api/gyms/refresh` — protected one-off collector trigger. Requires the `X-FitCheck-Probe-Token` header to match `TELEGRAM_WEBHOOK_SECRET`; do not expose this secret.

The Worker caches gym snapshots in memory for up to one minute. The KV snapshot is updated by the scheduled collector or the protected manual trigger.

## Deploy to Cloudflare

1. Install dependencies and authenticate Wrangler:

   ```powershell
   npm install
   npx wrangler login
   ```

2. Create a Workers KV namespace if you do not already have one:

   ```powershell
   npx wrangler kv namespace create ALERTS_KV
   ```

   Put the returned namespace ID in the `ALERTS_KV` entry in `wrangler.jsonc`. The same namespace stores gym snapshots, per-user gym preferences, and alert settings.

3. Configure the required Cloudflare Worker secrets:

   ```powershell
   npx wrangler secret put TELEGRAM_BOT_TOKEN
   npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
   ```

   The webhook secret must contain 1–256 letters, numbers, underscores, or hyphens. Optionally add `DATA_GOV_SG_API_KEY` with `npx wrangler secret put DATA_GOV_SG_API_KEY`.

4. Deploy the dashboard, API, and Worker schedules:

   ```powershell
   npm run cf:deploy
   ```

   `wrangler.jsonc` configures the Browser Run binding and the scheduled jobs. Cloudflare cron expressions use UTC: the gym collector runs at 23:00 UTC (7:00 a.m. SGT) through 13:45 UTC (9:45 p.m. SGT), then once at 14:00 UTC (10:00 p.m. SGT). The minute-10 hourly alert check sends both haze and gym alerts; gym alerts use the latest stored snapshot and do not trigger a Browser Run fetch.

5. Set these values in the local, ignored `.env` file:
   - `CLOUDFLARE_WORKER_URL` — deployed `https://...workers.dev` URL, without a trailing slash.
   - `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET` — needed by the webhook setup script. The token is also needed for local polling.

6. Register the webhook and refresh Telegram’s command menu:

   ```powershell
   npm run bot:set-webhook
   ```

7. Open the Worker URL, check `/api/health`, and try `/start`, `/haze`, `/hazealerts`, `/gym`, `/gymprefs`, and `/gymalerts` in Telegram.

After changing Worker code, run `npm run cf:deploy`. After changing Telegram command names or descriptions, run `npm run bot:set-webhook` so Telegram’s menu matches the registered handlers. That script also re-registers the webhook; it does not replace Worker secrets.

### Refresh and usage notes

- To trigger one immediate gym snapshot from the deployed Worker, run `npm run cf:gym-refresh` from this project. It reads `CLOUDFLARE_WORKER_URL` and `TELEGRAM_WEBHOOK_SECRET` from `.env` and calls the protected refresh route.
- The scheduled collector makes up to 61 Browser Run calls per day: 60 quarter-hour runs from 7:00 a.m. through 9:45 p.m. SGT, plus the 10:00 p.m. run. At the observed 4–5 seconds per call, that is roughly 4–5 minutes of browser time per day. Manual refreshes and other Browser Run use count toward the same daily allowance; monitor Browser Run usage in Cloudflare.
- `/gym` and scheduled Telegram gym updates read KV. They do not launch Browser Run requests. Gym alerts are checked at minute 10 each hour, use only selected gyms, and send only when a fresh snapshot is available.
- If Browser Run reaches its daily limit or another refresh fails, the Worker preserves the previous snapshot and surfaces a warning. Automatic refresh resumes on a later scheduled run when Browser Run is available again.

## Checks

```powershell
npm test
npm run build
```

## Current limitations

- ActiveSG's capacity endpoint is undocumented. Automated collection currently works through Cloudflare Browser Run, but upstream access and response structure can change.
- Only the latest gym snapshot is retained. There is no historical average or crowd prediction yet.
- Gym alerts send scheduled snapshots for selected gyms; they are not threshold-crossing alerts. The hourly check runs at minute 10 and requires a due subscription plus a fresh snapshot; under the normal schedule, fresh snapshots are collected from 7:00 a.m. to 10:00 p.m. SGT.
- Local gym preferences are in-memory only; deployed preferences and alert settings are stored in KV. The optional manual GitHub Actions workflow and `npm run gym:refresh` use the older Python `curl_cffi` collector; they are not part of the production schedule and may be blocked by ActiveSG. For an immediate refresh, use `npm run cf:gym-refresh`, which invokes the deployed Worker’s Browser Run collector.
