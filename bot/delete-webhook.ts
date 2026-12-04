import 'dotenv/config';
import { Bot } from 'grammy';

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) throw new Error('Set TELEGRAM_BOT_TOKEN in .env first.');

await new Bot(token).api.deleteWebhook({ drop_pending_updates: false });
console.log('Telegram webhook removed. Local long polling can now receive bot updates.');
