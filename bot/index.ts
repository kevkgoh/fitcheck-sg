import 'dotenv/config';
import { Bot } from 'grammy';
import { getHazeSnapshot } from '../server/haze.js';
import { getGymSnapshot } from '../server/gyms.js';
import { configureBotMenu, registerBotCommands } from './commands.js';
import type { GymPreferenceStore } from './commands.js';

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) throw new Error('Set TELEGRAM_BOT_TOKEN in .env to start the bot.');

const bot = new Bot(token);
const localGymPreferences = new Map<number, string[]>();
const gymPreferenceStore: GymPreferenceStore = {
  async get(userId) { return localGymPreferences.get(userId) ?? []; },
  async set(userId, gymIds) { localGymPreferences.set(userId, gymIds); },
  async delete(userId) { localGymPreferences.delete(userId); },
};

registerBotCommands(
  bot,
  () => getHazeSnapshot(process.env.DATA_GOV_SG_API_KEY),
  undefined,
  () => getGymSnapshot(process.env.CLOUDFLARE_WORKER_URL),
  gymPreferenceStore,
);
bot.catch((error) => console.error('Telegram bot error:', error));
await configureBotMenu(bot);
bot.start();
console.log('FitCheck SG Telegram bot is running (long polling).');
