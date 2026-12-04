import { Bot, webhookCallback } from 'grammy';
import { registerBotCommands } from '../bot/commands';
import type { AlertPreferences, AlertStore, GymAlertPreferences, GymAlertStore, GymPreferenceStore } from '../bot/commands';
import { formatHazeMessage, getHazeSnapshot } from '../server/haze';
import { isGymDataStale, normalizeGymResponse, parseGymSnapshot } from '../server/gyms';
import { gymRefreshErrorMessage } from '../shared/gyms';
import type { GymRefreshErrorCode, GymRefreshStatus, GymSnapshot } from '../shared/gyms';

interface KVNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  list(options: { prefix: string; cursor?: string }): Promise<{
    keys: Array<{ name: string }>;
    list_complete: boolean;
    cursor?: string;
  }>;
}

interface Env {
  BROWSER?: { quickAction(action: 'content', options: Record<string, unknown>): Promise<Response> };
  ASSETS: { fetch(request: Request): Promise<Response> };
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  DATA_GOV_SG_API_KEY?: string;
  ALERTS_KV?: KVNamespace;
}

type HazeSnapshot = Awaited<ReturnType<typeof getHazeSnapshot>>;
let cachedSnapshot: { value: HazeSnapshot; expiresAt: number } | undefined;
let snapshotRequest: Promise<HazeSnapshot> | undefined;
let cachedGymSnapshot: { value: GymSnapshot; expiresAt: number } | undefined;
let gymSnapshotRequest: Promise<GymSnapshot> | undefined;
let bot: Bot | undefined;
let webhookHandler: ((request: Request) => Promise<Response>) | undefined;
let botToken: string | undefined;

function alertKey(chatId: number) {
  return `alerts:${chatId}`;
}

function createAlertStore(kv: KVNamespace): AlertStore {
  return {
    async get(chatId) {
      const value = await kv.get(alertKey(chatId));
      if (!value) return null;
      try {
        const parsed = JSON.parse(value) as Partial<AlertPreferences>;
        if ((parsed.frequencyHours === 1 || parsed.frequencyHours === 3) && typeof parsed.lastSentAt === 'number') {
          return { frequencyHours: parsed.frequencyHours, lastSentAt: parsed.lastSentAt };
        }
      } catch {
        return null;
      }
      return null;
    },
    async set(chatId, preferences) {
      await kv.put(alertKey(chatId), JSON.stringify(preferences));
    },
    async delete(chatId) {
      await kv.delete(alertKey(chatId));
    },
  };
}

function gymPreferenceKey(userId: number) {
  return 'gym-prefs:' + userId;
}

function createGymPreferenceStore(kv: KVNamespace): GymPreferenceStore {
  return {
    async get(userId) {
      const value = await kv.get(gymPreferenceKey(userId));
      if (!value) return [];
      try {
        const parsed: unknown = JSON.parse(value);
        if (Array.isArray(parsed) && parsed.every((id) => typeof id === 'string')) return parsed;
      } catch {
        return [];
      }
      return [];
    },
    async set(userId, gymIds) {
      await kv.put(gymPreferenceKey(userId), JSON.stringify(gymIds));
    },
    async delete(userId) {
      await kv.delete(gymPreferenceKey(userId));
    },
  };
}

function gymAlertKey(userId: number) {
  return 'gym-alerts:' + userId;
}

function createGymAlertStore(kv: KVNamespace): GymAlertStore {
  return {
    async get(userId) {
      const value = await kv.get(gymAlertKey(userId));
      if (!value) return null;
      try {
        const parsed = JSON.parse(value) as Partial<GymAlertPreferences>;
        if ((parsed.frequencyHours === 1 || parsed.frequencyHours === 3) && typeof parsed.lastSentAt === 'number') {
          return { frequencyHours: parsed.frequencyHours, lastSentAt: parsed.lastSentAt };
        }
      } catch {
        return null;
      }
      return null;
    },
    async set(userId, preferences) {
      await kv.put(gymAlertKey(userId), JSON.stringify(preferences));
    },
    async delete(userId) {
      await kv.delete(gymAlertKey(userId));
    },
  };
}

async function sendDueGymCrowdAlerts(env: Env, snapshot: GymSnapshot) {
  if (!env.ALERTS_KV || !env.TELEGRAM_BOT_TOKEN || isGymDataStale(snapshot.updatedAt)) return;
  const alertStore = createGymAlertStore(env.ALERTS_KV);
  const preferenceStore = createGymPreferenceStore(env.ALERTS_KV);
  const telegramBot = new Bot(env.TELEGRAM_BOT_TOKEN);
  let cursor: string | undefined;

  try {
    do {
      const page = await env.ALERTS_KV.list({ prefix: 'gym-alerts:', cursor });
      for (const key of page.keys) {
        const userId = Number(key.name.slice('gym-alerts:'.length));
        if (!Number.isSafeInteger(userId)) continue;
        const preferences = await alertStore.get(userId);
        if (!preferences || Date.now() - preferences.lastSentAt < preferences.frequencyHours * 60 * 60 * 1000) continue;
        const selectedIds = await preferenceStore.get(userId);
        if (!selectedIds.length) continue;
        const selected = new Set(selectedIds);
        const gyms = snapshot.gyms.filter((gym) => selected.has(gym.id));
        if (!gyms.length) continue;

        const when = new Date(snapshot.updatedAt).toLocaleString('en-SG', {
          timeZone: 'Asia/Singapore', hour: 'numeric', minute: '2-digit', day: 'numeric', month: 'short',
        });
        const lines = gyms.map((gym) => {
          const name = gym.name.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
          if (gym.isClosed) return '⚫ <b>' + name + '</b>\nClosed';
          if (gym.capacityPercentage === 0) return '⚪ <b>' + name + '</b>\n0% reported';
          return '🏋️ <b>' + name + '</b>\n' + gym.capacityPercentage + '% reported';
        });
        const message = [
          '🏋️ <b>Your ActiveSG gym update</b>',
          '━━━━━━━━━━━━━━━━━━',
          '🕒 ActiveSG data: ' + when + ' SGT',
          '',
          ...lines,
          '',
          'Next update: every ' + (preferences.frequencyHours === 1 ? 'hour' : '3 hours') + ' during gym hours (7:00 am–10:00 pm SGT).',
          '<i>Use /gymalerts to change your schedule or turn updates off.</i>',
        ].join('\n');
        try {
          await telegramBot.api.sendMessage(userId, message, { parse_mode: 'HTML' });
          await alertStore.set(userId, { ...preferences, lastSentAt: Date.now() });
        } catch (error) {
          console.error('Failed to send scheduled gym update to Telegram user:', userId, error);
        }
      }
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
  } catch (error) {
    console.error('Failed to evaluate scheduled gym updates:', error);
  }
}

async function sendDueAlerts(env: Env, scheduledTime: number) {
  if (!env.ALERTS_KV || !env.TELEGRAM_BOT_TOKEN) {
    console.warn('Skipping scheduled alerts: alert storage or Telegram bot token is not configured.');
    return;
  }
  const store = createAlertStore(env.ALERTS_KV);
  const due: Array<{ chatId: number; preferences: AlertPreferences }> = [];
  let cursor: string | undefined;

  do {
    const page = await env.ALERTS_KV.list({ prefix: 'alerts:', cursor });
    for (const key of page.keys) {
      const chatId = Number(key.name.slice('alerts:'.length));
      if (!Number.isSafeInteger(chatId)) continue;
      const preferences = await store.get(chatId);
      if (preferences && scheduledTime - preferences.lastSentAt >= preferences.frequencyHours * 60 * 60 * 1000) {
        due.push({ chatId, preferences });
      }
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);

  if (!due.length) return;
  const snapshot = await currentSnapshot(env);
  const message = formatHazeMessage(snapshot);
  const bot = new Bot(env.TELEGRAM_BOT_TOKEN);
  for (const { chatId, preferences } of due) {
    try {
      await bot.api.sendMessage(chatId, message, { parse_mode: 'HTML' });
      await store.set(chatId, { ...preferences, lastSentAt: scheduledTime });
    } catch (error) {
      console.error('Failed to send scheduled haze alert:', error);
    }
  }
}

async function currentSnapshot(env: Env) {
  if (cachedSnapshot && cachedSnapshot.expiresAt > Date.now()) return { ...cachedSnapshot.value, cached: true };
  snapshotRequest ??= getHazeSnapshot(env.DATA_GOV_SG_API_KEY);
  try {
    const value = await snapshotRequest;
    cachedSnapshot = { value, expiresAt: Date.now() + 5 * 60_000 };
    return { ...value, cached: false };
  } finally {
    snapshotRequest = undefined;
  }
}

const ACTIVE_SG_CAPACITY_URL = 'https://activesg.gov.sg/api/trpc/pass.getFacilityCapacities?input=%7B%22json%22%3Anull%2C%22meta%22%3A%7B%22values%22%3A%5B%22undefined%22%5D%7D%7D';
let gymRefreshRequest: Promise<GymSnapshot> | undefined;

function parseBrowserRunJson(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || !('result' in value) || typeof value.result !== 'string') {
    throw new Error('Cloudflare Browser Run returned an unexpected response format');
  }
  const text = value.result
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '\"')
    .replace(/&#39;|&#x27;/gi, "'")
    .trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('ActiveSG JSON was not present in the rendered response');
  return JSON.parse(text.slice(start, end + 1)) as unknown;
}
function parseGymRefreshStatus(value: string | null): GymRefreshStatus | undefined {
  if (!value) return undefined;
  try {
    const parsed = JSON.parse(value) as Partial<GymRefreshStatus>;
    if (typeof parsed.attemptedAt !== 'string') return undefined;
    const error = parsed.error === 'browser_run_limit' || parsed.error === 'unavailable' ? parsed.error : undefined;
    return { attemptedAt: parsed.attemptedAt, lastSuccessAt: parsed.lastSuccessAt, error };
  } catch {
    return undefined;
  }
}

function isBrowserRunLimitError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /\b429\b|browser.{0,40}(time|usage).{0,30}(limit|exceed)|(?:limit|exceed).{0,30}browser/i.test(message);
}

function refreshGymSnapshot(env: Env): Promise<GymSnapshot> {
  if (gymRefreshRequest) return gymRefreshRequest;
  gymRefreshRequest = (async () => {
    if (!env.ALERTS_KV) throw new Error('Gym capacity storage is not configured');
    const attemptedAt = new Date().toISOString();
    try {
      if (!env.BROWSER) throw new Error('Cloudflare Browser Run binding is not configured');
      const response = await env.BROWSER.quickAction('content', { url: ACTIVE_SG_CAPACITY_URL, cacheTTL: 0 });
      if (!response.ok) throw new Error('Cloudflare Browser Run returned HTTP ' + response.status);
      const body: unknown = await response.json();
      const snapshot = normalizeGymResponse(parseBrowserRunJson(body));
      await env.ALERTS_KV.put('gyms:latest', JSON.stringify(snapshot));
      const status: GymRefreshStatus = { attemptedAt, lastSuccessAt: snapshot.fetchedAt };
      await env.ALERTS_KV.put('gyms:refresh-status', JSON.stringify(status));
      cachedGymSnapshot = undefined;
      return snapshot;
    } catch (error) {
      const previous = parseGymRefreshStatus(await env.ALERTS_KV.get('gyms:refresh-status'));
      const code: GymRefreshErrorCode = isBrowserRunLimitError(error) ? 'browser_run_limit' : 'unavailable';
      const status: GymRefreshStatus = { attemptedAt, lastSuccessAt: previous?.lastSuccessAt, error: code };
      try { await env.ALERTS_KV.put('gyms:refresh-status', JSON.stringify(status)); }
      catch (storageError) { console.error('Could not persist gym refresh status:', storageError); }
      cachedGymSnapshot = undefined;
      console.error('ActiveSG refresh failed:', error);
      throw new Error(gymRefreshErrorMessage(code));
    }
  })().finally(() => { gymRefreshRequest = undefined; });
  return gymRefreshRequest;
}
async function currentGymSnapshot(env: Env): Promise<GymSnapshot> {
  if (cachedGymSnapshot && cachedGymSnapshot.expiresAt > Date.now()) {
    return { ...cachedGymSnapshot.value, stale: isGymDataStale(cachedGymSnapshot.value.updatedAt) };
  }
  if (!env.ALERTS_KV) throw new Error('Gym capacity storage is not configured.');
  gymSnapshotRequest ??= (async () => {
    const [stored, rawStatus] = await Promise.all([env.ALERTS_KV!.get('gyms:latest'), env.ALERTS_KV!.get('gyms:refresh-status')]);
    const refreshStatus = parseGymRefreshStatus(rawStatus);
    if (!stored) throw new Error(refreshStatus?.error ? gymRefreshErrorMessage(refreshStatus.error) : 'Gym capacity has not been collected yet. The scheduled data refresh has not published a snapshot.');
    const snapshot = parseGymSnapshot(JSON.parse(stored));
    return { ...snapshot, refreshStatus };
  })();
  try {
    const value = await gymSnapshotRequest;
    cachedGymSnapshot = { value, expiresAt: Date.now() + 60_000 };
    return value;
  } finally {
    gymSnapshotRequest = undefined;
  }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

async function getWebhookHandler(env: Env) {
  if (!env.TELEGRAM_BOT_TOKEN) throw new Error('Telegram bot token is not configured.');
  if (bot && webhookHandler && botToken === env.TELEGRAM_BOT_TOKEN) return webhookHandler;

  botToken = env.TELEGRAM_BOT_TOKEN;
  bot = new Bot(botToken);
  registerBotCommands(bot, () => currentSnapshot(env), env.ALERTS_KV ? createAlertStore(env.ALERTS_KV) : undefined, () => currentGymSnapshot(env), env.ALERTS_KV ? createGymPreferenceStore(env.ALERTS_KV) : undefined, env.ALERTS_KV ? createGymAlertStore(env.ALERTS_KV) : undefined);
  bot.catch((error) => console.error('Telegram bot error:', error));
  await bot.init();
  webhookHandler = webhookCallback(bot, 'cloudflare-mod');
  return webhookHandler;
}

export default {
  async scheduled(controller: { scheduledTime: number; cron?: string }, env: Env): Promise<void> {
    if (controller.cron === '*/15 23,0-13 * * *' || controller.cron === '0 14 * * *') {
      try {
        await refreshGymSnapshot(env);
        console.log('Published scheduled ActiveSG gym snapshot.');
      } catch (error) {
        console.error('Scheduled ActiveSG gym refresh failed; keeping the last published snapshot:', error);
      }
    }
    if (controller.cron === '10 * * * *' || !controller.cron) {
      try {
        await sendDueAlerts(env, controller.scheduledTime);
      } catch (error) {
        console.error('Failed to process scheduled haze alerts:', error);
      }
      try {
        const snapshot = await currentGymSnapshot(env);
        await sendDueGymCrowdAlerts(env, snapshot);
      } catch (error) {
        console.error('Failed to process scheduled gym alerts:', error);
      }
    }
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/health' && request.method === 'GET') return json({ status: 'ok' });

    if (url.pathname === '/api/haze/current' && request.method === 'GET') {
      try {
        return json(await currentSnapshot(env));
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unable to load air-quality data';
        return json({ error: message }, 502);
      }
    }

    if (url.pathname === '/api/gyms' && request.method === 'GET') {
      try {
        return json(await currentGymSnapshot(env));
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unable to load ActiveSG gym capacity';
        return json({ error: message }, 502);
      }
    }

    if (url.pathname === '/api/gyms/refresh' && request.method === 'POST') {
      if (!env.TELEGRAM_WEBHOOK_SECRET || request.headers.get('X-FitCheck-Probe-Token') !== env.TELEGRAM_WEBHOOK_SECRET) {
        return new Response('Unauthorized', { status: 401 });
      }
      try {
        return json(await refreshGymSnapshot(env));
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unable to refresh ActiveSG gym capacity';
        return json({ error: message }, 502);
      }
    }

    if (url.pathname === '/telegram/webhook') {
      if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
      if (!env.TELEGRAM_WEBHOOK_SECRET || request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.TELEGRAM_WEBHOOK_SECRET) {
        return new Response('Unauthorized', { status: 401 });
      }
      try {
        return await (await getWebhookHandler(env))(request);
      } catch (error) {
        console.error('Telegram webhook failed:', error);
        return new Response('Webhook failed', { status: 500 });
      }
    }

    return env.ASSETS.fetch(request);
  },
};
