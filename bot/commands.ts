import type { Bot } from 'grammy';
import { formatHazeMessage, getHazeSnapshot } from '../server/haze.js';
import { formatGymMessage, getGymSnapshot } from '../server/gyms.js';
import type { GymCapacity } from '../shared/gyms.js';

export const BOT_COMMANDS = [
  { command: 'start', description: 'Start using FitCheck SG' },
  { command: 'haze', description: 'Check the latest PSI and PM2.5 readings' },
  { command: 'hazealerts', description: 'Choose automatic haze updates' },
  { command: 'gym', description: 'Check your selected ActiveSG gyms' },
  { command: 'gymprefs', description: 'Choose which gyms to show with /gym' },
  { command: 'gymalerts', description: 'Choose automatic gym updates' },
  { command: 'help', description: 'Show available commands' },
];

export async function configureBotMenu(bot: Bot) {
  await bot.api.setMyCommands(BOT_COMMANDS);
  await bot.api.setChatMenuButton({ menu_button: { type: 'commands' } });
}

export interface AlertPreferences {
  frequencyHours: 1 | 3;
  lastSentAt: number;
}

export interface AlertStore {
  get(chatId: number): Promise<AlertPreferences | null>;
  set(chatId: number, preferences: AlertPreferences): Promise<void>;
  delete(chatId: number): Promise<void>;
}

export interface GymPreferenceStore {
  get(userId: number): Promise<string[]>;
  set(userId: number, gymIds: string[]): Promise<void>;
  delete(userId: number): Promise<void>;
}

export interface GymAlertPreferences {
  frequencyHours: 1 | 3;
  lastSentAt: number;
}

export interface GymAlertStore {
  get(userId: number): Promise<GymAlertPreferences | null>;
  set(userId: number, preferences: GymAlertPreferences): Promise<void>;
  delete(userId: number): Promise<void>;
}

function shortGymName(name: string) {
  return name.replace(/^ActiveSG\s+/i, '').replace(/\s+ActiveSG Gym$/i, ' Gym');
}

function gymPreferenceKeyboard(gyms: GymCapacity[], selected: string[]) {
  const chosen = new Set(selected);
  const rows: Array<Array<{ text: string; callback_data: string }>> = [];
  for (let i = 0; i < gyms.length; i += 2) {
    rows.push(gyms.slice(i, i + 2).map((gym) => ({
      text: (chosen.has(gym.id) ? '✅ ' : '▫️ ') + shortGymName(gym.name),
      callback_data: 'gym-pref:toggle:' + gym.id,
    })));
  }
  rows.push([
    { text: '✅ Done', callback_data: 'gym-pref:done' },
    { text: '↩ Show all gyms', callback_data: 'gym-pref:all' },
  ]);
  return { inline_keyboard: rows };
}

function gymPreferencePrompt(gyms: GymCapacity[], selected: string[]) {
  const names = gyms.filter((gym) => selected.includes(gym.id)).map((gym) => shortGymName(gym.name));
  const summary = names.length ? names.join(', ') : 'None selected — /gym will show all gyms.';
  return [
    '🏋️ <b>Choose your gyms</b>',
    'Tap gyms to add or remove them from /gym. Select as many as you like.',
    '',
    'Selected (' + names.length + '): ' + summary,
    '',
    'Your choice is saved to your Telegram account.',
  ].join('\n');
}

export function registerBotCommands(
  bot: Bot,
  loadHaze = () => getHazeSnapshot(),
  alertStore?: AlertStore,
  loadGyms = () => getGymSnapshot(),
  gymPreferenceStore?: GymPreferenceStore,
  gymAlertStore?: GymAlertStore,
) {
  bot.command('start', (ctx) => ctx.reply([
    '👋 Welcome to FitCheck SG!',
    '',
    'Check Singapore’s haze readings and ActiveSG gym crowd levels:',
    '',
    '🌫️ /haze — latest regional 24-hour PSI and 1-hour PM2.5',
    '🔔 /hazealerts — get haze updates every hour or 3 hours',
    '🏋️ /gym — view the latest capacity snapshot for your gyms',
    '📍 /gymprefs — choose which gyms to show',
    '🔔 /gymalerts — get gym updates every hour or 3 hours',
    '',
    'Use /help to see all commands. Gym readings use the latest saved snapshot and may be delayed.'
  ].join('\n')));
  bot.command('help', (ctx) => ctx.reply('Available commands:\n/haze — latest regional 24-hour PSI and 1-hour PM2.5 readings (µg/m³)\n/gym — show your selected ActiveSG gyms\n/gymprefs — choose gyms for /gym\n/gymalerts — choose hourly or every-three-hour gym updates\n/hazealerts — choose hourly or every-three-hour haze updates\n/help — show this help'));
  bot.command('gymprefs', async (ctx) => {
    if (!gymPreferenceStore) return ctx.reply('Gym preferences are available on the deployed bot.');
    if (ctx.chat.type !== 'private') return ctx.reply('Please manage your gym preferences in a private chat with me.');
    if (!ctx.from) return ctx.reply('I could not identify your Telegram account. Please try again.');
    try {
      const [snapshot, selected] = await Promise.all([loadGyms(), gymPreferenceStore.get(ctx.from.id)]);
      await ctx.reply(gymPreferencePrompt(snapshot.gyms, selected), {
        parse_mode: 'HTML',
        reply_markup: gymPreferenceKeyboard(snapshot.gyms, selected),
      });
    } catch (error) {
      console.error('Failed to load gyms for preference selection:', error);
      await ctx.reply('⚠️ I could not load the gym list right now. Please try again shortly.');
    }
  });

  bot.callbackQuery('gym-pref:open', async (ctx) => {
    if (!gymPreferenceStore || !ctx.callbackQuery.message) {
      await ctx.answerCallbackQuery({ text: 'Gym preferences are unavailable right now.' });
      return;
    }
    if (ctx.callbackQuery.message.chat.type !== 'private') {
      await ctx.answerCallbackQuery({ text: 'Please manage preferences in a private chat.' });
      return;
    }
    try {
      const [snapshot, selected] = await Promise.all([loadGyms(), gymPreferenceStore.get(ctx.from.id)]);
      await ctx.answerCallbackQuery();
      await ctx.editMessageText(gymPreferencePrompt(snapshot.gyms, selected), {
        parse_mode: 'HTML',
        reply_markup: gymPreferenceKeyboard(snapshot.gyms, selected),
      });
    } catch (error) {
      console.error('Failed to open gym preferences:', error);
      await ctx.answerCallbackQuery({ text: 'Could not load the gym list. Try /gymprefs again.' });
    }
  });

  bot.callbackQuery(/^gym-pref:toggle:(.+)$/, async (ctx) => {
    if (!gymPreferenceStore || !ctx.callbackQuery.message) {
      await ctx.answerCallbackQuery({ text: 'Gym preferences are unavailable right now.' });
      return;
    }
    if (ctx.callbackQuery.message.chat.type !== 'private') {
      await ctx.answerCallbackQuery({ text: 'Please manage preferences in a private chat.' });
      return;
    }
    try {
      const [snapshot, selected] = await Promise.all([loadGyms(), gymPreferenceStore.get(ctx.from.id)]);
      const gymId = ctx.match[1];
      if (!snapshot.gyms.some((gym) => gym.id === gymId)) {
        await ctx.answerCallbackQuery({ text: 'That gym is no longer in the current list.' });
        return;
      }
      const next = selected.includes(gymId) ? selected.filter((id) => id !== gymId) : [...selected, gymId];
      await gymPreferenceStore.set(ctx.from.id, next);
      await ctx.answerCallbackQuery({ text: next.includes(gymId) ? 'Gym added to your list.' : 'Gym removed from your list.' });
      await ctx.editMessageText(gymPreferencePrompt(snapshot.gyms, next), {
        parse_mode: 'HTML',
        reply_markup: gymPreferenceKeyboard(snapshot.gyms, next),
      });
    } catch (error) {
      console.error('Failed to update gym preferences:', error);
      await ctx.answerCallbackQuery({ text: 'Could not save your choice. Please try again.' });
    }
  });

  bot.callbackQuery('gym-pref:done', async (ctx) => {
    if (!gymPreferenceStore || !ctx.callbackQuery.message) {
      await ctx.answerCallbackQuery({ text: 'Gym preferences are unavailable right now.' });
      return;
    }
    try {
      const [snapshot, selected] = await Promise.all([loadGyms(), gymPreferenceStore.get(ctx.from.id)]);
      const names = snapshot.gyms.filter((gym) => selected.includes(gym.id)).map((gym) => shortGymName(gym.name));
      await ctx.answerCallbackQuery({ text: 'Gym preferences saved.' });
      await ctx.editMessageText(names.length
        ? '✅ <b>Your gyms are saved</b>\n' + names.join('\n') + '\n\nUse /gym to view them or /gymprefs to change your list.'
        : 'You have not selected any gyms. /gym will show all gyms. Use /gymprefs to choose gyms.',
      { parse_mode: 'HTML' });
    } catch (error) {
      console.error('Failed to finish gym preferences:', error);
      await ctx.answerCallbackQuery({ text: 'Could not load your saved preferences.' });
    }
  });

  bot.callbackQuery('gym-pref:all', async (ctx) => {
    if (!gymPreferenceStore || !ctx.callbackQuery.message) {
      await ctx.answerCallbackQuery({ text: 'Gym preferences are unavailable right now.' });
      return;
    }
    try {
      await gymPreferenceStore.delete(ctx.from.id);
      await ctx.answerCallbackQuery({ text: 'Showing all gyms.' });
      await ctx.editMessageText('↩ Your gym filter is cleared. /gym will show all gyms. Use /gymprefs to choose favorites.', { parse_mode: 'HTML' });
    } catch (error) {
      console.error('Failed to clear gym preferences:', error);
      await ctx.answerCallbackQuery({ text: 'Could not clear your preferences. Please try again.' });
    }
  });

  bot.command('gymalerts', async (ctx) => {
    if (!gymAlertStore || !gymPreferenceStore) return ctx.reply('Gym crowd alerts are available on the deployed bot.');
    if (ctx.chat.type !== 'private') return ctx.reply('Please manage gym alerts in a private chat with me.');
    if (!ctx.from) return ctx.reply('I could not identify your Telegram account. Please try again.');
    try {
      const [preferences, selected] = await Promise.all([gymAlertStore.get(ctx.from.id), gymPreferenceStore.get(ctx.from.id)]);
      const status = preferences
        ? '🔔 Updates are on every ' + (preferences.frequencyHours === 1 ? 'hour' : '3 hours') + '.'
        : '🔕 Scheduled gym updates are off.';
      const selectionNote = selected.length ? 'Sending updates for ' + selected.length + ' selected gym' + (selected.length === 1 ? '' : 's') + '.' : 'Choose gyms first with /gymprefs.';
      await ctx.reply('🏋️ <b>Scheduled gym updates</b>\n' + status + '\n' + selectionNote + '\n\nUpdates use the latest saved ActiveSG snapshot and run during gym hours (7:00 am–10:00 pm SGT).', {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [
          [{ text: '⏱ Every hour', callback_data: 'gym-alert:hourly' }, { text: '🕒 Every 3 hours', callback_data: 'gym-alert:3h' }],
          [{ text: '🔕 Turn updates off', callback_data: 'gym-alert:off' }],
        ] },
      });
    } catch (error) {
      console.error('Failed to load gym alert preferences:', error);
      await ctx.reply('⚠️ I could not load gym update settings right now. Please try again shortly.');
    }
  });

  bot.callbackQuery(/^gym-alert:(hourly|3h|off)$/, async (ctx) => {
    if (!gymAlertStore || !gymPreferenceStore || !ctx.callbackQuery.message) {
      await ctx.answerCallbackQuery({ text: 'Gym updates are unavailable right now.' });
      return;
    }
    if (ctx.callbackQuery.message.chat.type !== 'private') {
      await ctx.answerCallbackQuery({ text: 'Please manage gym updates in a private chat.' });
      return;
    }
    try {
      const userId = ctx.from.id;
      const selection = ctx.match[1];
      if (selection === 'off') {
        await gymAlertStore.delete(userId);
        await ctx.answerCallbackQuery({ text: 'Scheduled gym updates turned off.' });
        await ctx.editMessageText('🔕 Scheduled gym updates are off. Use /gymalerts to turn them back on.');
        return;
      }
      const selected = await gymPreferenceStore.get(userId);
      if (!selected.length) {
        await ctx.answerCallbackQuery({ text: 'Choose gyms with /gymprefs first.', show_alert: true });
        return;
      }
      const frequencyHours: 1 | 3 = selection === 'hourly' ? 1 : 3;
      await gymAlertStore.set(userId, { frequencyHours, lastSentAt: Date.now() });
      await ctx.answerCallbackQuery({ text: 'Gym updates set to every ' + (frequencyHours === 1 ? 'hour' : '3 hours') + '.' });
      await ctx.editMessageText('🔔 <b>Scheduled gym updates are on</b>\nI’ll send the latest snapshot for your ' + selected.length + ' selected gym' + (selected.length === 1 ? '' : 's') + ' every ' + (frequencyHours === 1 ? 'hour' : '3 hours') + ' during gym hours (7:00 am–10:00 pm SGT).\n\nUse /gymalerts to change this or turn it off.', { parse_mode: 'HTML' });
    } catch (error) {
      console.error('Failed to update gym alert preferences:', error);
      await ctx.answerCallbackQuery({ text: 'Could not save your gym update setting. Please try again.' });
    }
  });

  bot.command('hazealerts', async (ctx) => {
    if (!alertStore) return ctx.reply('Automatic alerts are available on the deployed bot.');
    if (ctx.chat.type !== 'private') return ctx.reply('Please set up personal haze alerts in a private chat with me.');

    const current = await alertStore.get(ctx.chat.id);
    const status = current
      ? 'Current setting: every ' + (current.frequencyHours === 1 ? 'hour' : '3 hours') + '.'
      : 'Automatic haze updates are off.';
    return ctx.reply(status + '\nChoose how often you want an update:', {
      reply_markup: {
        inline_keyboard: [[
          { text: '⏱ Every hour', callback_data: 'alerts:hourly' },
          { text: '🕒 Every 3 hours', callback_data: 'alerts:3h' },
        ], [
          { text: '🔕 Turn alerts off', callback_data: 'alerts:off' },
        ]],
      },
    });
  });

  bot.callbackQuery(/^alerts:(hourly|3h|off)$/, async (ctx) => {
    if (!alertStore || !ctx.callbackQuery.message) {
      await ctx.answerCallbackQuery({ text: 'Alerts are unavailable right now.' });
      return;
    }
    if (ctx.callbackQuery.message.chat.type !== 'private') {
      await ctx.answerCallbackQuery({ text: 'Please manage alerts in a private chat.' });
      return;
    }

    const selection = ctx.match[1];
    const chatId = ctx.callbackQuery.message.chat.id;
    if (selection === 'off') {
      await alertStore.delete(chatId);
      await ctx.answerCallbackQuery({ text: 'Haze alerts turned off.' });
      await ctx.editMessageText('🔕 Haze alerts are off. Use /hazealerts any time to turn them back on.');
      return;
    }

    const frequencyHours: 1 | 3 = selection === 'hourly' ? 1 : 3;
    await alertStore.set(chatId, { frequencyHours, lastSentAt: Date.now() });
    await ctx.answerCallbackQuery({ text: 'Haze alerts set to every ' + (frequencyHours === 1 ? 'hour' : '3 hours') + '.' });
    await ctx.editMessageText('🔔 Haze alerts are on. I’ll send you the latest PSI and 1-hour PM2.5 readings every ' + (frequencyHours === 1 ? 'hour' : '3 hours') + '. Use /hazealerts to change this.');
  });

  bot.command('haze', async (ctx) => {
    await ctx.reply('Checking the latest readings…');
    try {
      await ctx.reply(formatHazeMessage(await loadHaze()), { parse_mode: 'HTML' });
    } catch (error) {
      console.error('Failed to fetch haze readings:', error);
      await ctx.reply('Sorry, I could not retrieve the latest readings. Please try again shortly.');
    }
  });

  bot.command('gym', async (ctx) => {
    await ctx.reply('Checking your ActiveSG gym list…');
    try {
      const snapshot = await loadGyms();
      const selected = gymPreferenceStore && ctx.chat.type === 'private' && ctx.from
        ? await gymPreferenceStore.get(ctx.from.id)
        : [];
      const matching = selected.length ? snapshot.gyms.filter((gym) => selected.includes(gym.id)) : [];
      const gyms = matching.length ? matching : snapshot.gyms;
      const note = matching.length
        ? '\n\n👤 Showing your ' + matching.length + ' selected gym' + (matching.length === 1 ? '' : 's') + '. Use /gymprefs to change your gyms or /gymalerts to schedule updates.'
        : '\n\n💡 Use /gymprefs to choose which gyms /gym shows.';
      await ctx.reply(formatGymMessage({ ...snapshot, gyms }) + note, {
        parse_mode: 'HTML',
        ...(gymPreferenceStore && ctx.chat.type === 'private'
          ? { reply_markup: { inline_keyboard: [[{ text: '⚙️ Choose my gyms', callback_data: 'gym-pref:open' }]] } }
          : {}),
      });
    } catch (error) {
      console.error('Failed to fetch ActiveSG gym capacity:', error);
      const message = error instanceof Error ? error.message : 'Unable to retrieve ActiveSG gym capacity.';
      await ctx.reply('⚠️ ' + message);
    }
  });
}
