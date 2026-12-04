import { z } from 'zod';
import { regions, type HazeSnapshot, type Region, pm25Band, psiBand } from '../shared/haze';

const responseSchema = z.object({
  code: z.number(),
  errorMsg: z.string().optional(),
  data: z.object({
    items: z.array(z.object({
      timestamp: z.string(),
      updatedTimestamp: z.string(),
      readings: z.record(z.unknown()),
    })).min(1),
  }),
});

const API_BASE = 'https://api-open.data.gov.sg/v2/real-time/api';

async function fetchReading(path: 'psi' | 'pm25', key?: string) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(`${API_BASE}/${path}`, {
      headers: { accept: 'application/json', ...(key ? { 'x-api-key': key } : {}) },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`data.gov.sg returned HTTP ${response.status}`);
    const parsed = responseSchema.parse(await response.json());
    if (parsed.code !== 0 || parsed.data.items.length === 0) {
      throw new Error(parsed.errorMsg || `No ${path.toUpperCase()} readings are available`);
    }
    return parsed.data.items[0];
  } finally {
    clearTimeout(timeout);
  }
}

export function numericReading(record: Record<string, unknown>, name: string, region: Region): number | null {
  const value = record[name];
  if (!value || typeof value !== 'object') return null;
  const reading = (value as Record<string, unknown>)[region];
  return typeof reading === 'number' && Number.isFinite(reading) ? reading : null;
}

export async function getHazeSnapshot(apiKey?: string): Promise<HazeSnapshot> {
  const [psiItem, pm25Item] = await Promise.all([fetchReading('psi', apiKey), fetchReading('pm25', apiKey)]);
  return {
    timestamp: psiItem.timestamp,
    updatedAt: psiItem.updatedTimestamp,
    pm25Timestamp: pm25Item.timestamp,
    pm25UpdatedAt: pm25Item.updatedTimestamp,
    regions: Object.fromEntries(regions.map((region) => [region, {
      psi: numericReading(psiItem.readings, 'psi_twenty_four_hourly', region),
      pm25Daily: numericReading(psiItem.readings, 'pm25_twenty_four_hourly', region),
      pm25Hourly: numericReading(pm25Item.readings, 'pm25_one_hourly', region),
    }])) as HazeSnapshot['regions'],
  };
}

export function isStale(timestamp: string, maxAgeMs: number, now = Date.now()): boolean {
  const time = Date.parse(timestamp);
  return !Number.isFinite(time) || now - time > maxAgeMs || time > now + 5 * 60_000;
}

export function formatHazeMessage(snapshot: HazeSnapshot): string {
  const regionLines = (field: 'psi' | 'pm25Hourly', band: typeof psiBand | typeof pm25Band, unit = '') => regions.map((region) => {
    const value = snapshot.regions[region][field];
    const status = band(value);
    const label = region[0].toUpperCase() + region.slice(1);
    return `${status.emoji} <b>${label}</b>  ·  <b>${value ?? '—'}${unit}</b>  ·  ${status.label}`;
  }).join('\n');
  const formatTime = (value: string) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? 'time unavailable' : date.toLocaleString('en-SG', {
      timeZone: 'Asia/Singapore', hour: 'numeric', minute: '2-digit', day: 'numeric', month: 'short',
    });
  };
  return [
    // '🇸🇬 <b>FITCHECK SG</b>',
    '🇸🇬 <i>Singapore air-quality check</i>',
    '━━━━━━━━━━━━━━━━━━',
    '',
    '📊 <b>24-HOUR PSI</b>',
    '<i>Composite air-quality index</i>',
    '',
    regionLines('psi', psiBand),
    '', 
    '🫁 <b>1-HOUR PM2.5</b>',
    '<i>Fine particle concentration · µg/m³</i>',
    '',
    regionLines('pm25Hourly', pm25Band, ' µg/m³'),
    '',
    '🎨 <b>PM2.5 bands</b>',
    '🟢 Normal ≤55',
    '🟡 Elevated 56–150',
    '🟠 High 151–250',
    '🔴 Very High ≥251',
    '',
    '🕒 <b>Last updated</b>',
    `PSI: ${formatTime(snapshot.updatedAt)} SGT`,
    `PM2.5: ${formatTime(snapshot.pm25UpdatedAt)} SGT`,
    '',
    'Follow <a href="https://www.haze.gov.sg/">NEA health guidance</a>.',
  ].join('\n');
}
