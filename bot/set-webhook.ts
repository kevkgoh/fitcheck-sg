import 'dotenv/config';
import { Bot } from 'grammy';
import { configureBotMenu } from './commands.js';

const token = process.env.TELEGRAM_BOT_TOKEN;
const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
const workerUrl = process.env.CLOUDFLARE_WORKER_URL?.replace(/\/$/, '');

if (!token || !secret || !workerUrl) {
  throw new Error('Set TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, and CLOUDFLARE_WORKER_URL in .env first.');
}
if (!/^https:\/\//.test(workerUrl)) throw new Error('CLOUDFLARE_WORKER_URL must be an https:// URL.');
if (!/^[A-Za-z0-9_-]{1,256}$/.test(secret)) {
  throw new Error('TELEGRAM_WEBHOOK_SECRET must be 1–256 characters using only letters, numbers, underscores, or hyphens.');
}

const bot = new Bot(token);
await configureBotMenu(bot);
await bot.api.setWebhook(`${workerUrl}/telegram/webhook`, {
  secret_token: secret,
  allowed_updates: ['message', 'callback_query'],
});
console.log('Telegram webhook registered successfully.');
