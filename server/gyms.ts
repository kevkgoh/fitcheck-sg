import { z } from 'zod';
import { gymRefreshErrorMessage } from '../shared/gyms';
import type { GymCapacity, GymSnapshot } from '../shared/gyms';

const facilitySchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string(),
  capacityPercentage: z.number().finite().min(0).max(100),
  isClosed: z.boolean().default(false),
});

const responseSchema = z.object({
  result: z.object({
    data: z.object({
      json: z.object({
        timestamp: z.number().finite(),
        gymFacilities: z.array(facilitySchema),
      }),
    }),
  }),
});

const snapshotSchema = z.object({
  updatedAt: z.string(),
  fetchedAt: z.string(),
  stale: z.boolean().optional(),
  refreshStatus: z.object({
    attemptedAt: z.string(),
    lastSuccessAt: z.string().optional(),
    error: z.enum(['browser_run_limit', 'unavailable']).optional(),
  }).optional(),
  gyms: z.array(z.object({
    id: z.string(),
    name: z.string(),
    capacityPercentage: z.number().finite().min(0).max(100),
    isClosed: z.boolean(),
  })).min(1),
});

const API_URL = 'https://activesg.gov.sg/api/trpc/pass.getFacilityCapacities';
const CACHE_MS = 60_000;
const STALE_AFTER_MS = 20 * 60_000;
const TIMEOUT_MS = 8_000;

let cached: { value: GymSnapshot; cachedAt: number } | undefined;
let inFlight: Promise<GymSnapshot> | undefined;
let cachedError: { value: Error; expiresAt: number } | undefined;

export async function getGymSnapshot(workerUrl?: string, now = Date.now()): Promise<GymSnapshot> {
  if (workerUrl) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(`${workerUrl.replace(/\/$/, '')}/api/gyms`, {
        headers: { accept: 'application/json' },
        signal: controller.signal,
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        const message = typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string'
          ? body.error
          : `FitCheck gym API returned HTTP ${response.status}`;
        throw new Error(message);
      }
      return parseGymSnapshot(body, now);
    } finally {
      clearTimeout(timeout);
    }
  }
  if (cached && now - cached.cachedAt < CACHE_MS) return { ...cached.value, stale: isGymDataStale(cached.value.updatedAt, now) };
  if (cachedError && cachedError.expiresAt > now) throw cachedError.value;
  inFlight ??= fetchGymSnapshot();
  try {
    const value = await inFlight;
    cached = { value, cachedAt: now };
    cachedError = undefined;
    return value;
  } catch (error) {
    const value = error instanceof Error ? error : new Error('Unable to load ActiveSG gym capacity');
    cachedError = { value, expiresAt: now + 30_000 };
    throw value;
  } finally {
    inFlight = undefined;
  }
}

async function fetchGymSnapshot(): Promise<GymSnapshot> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(API_URL, {
      headers: { accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`ActiveSG capacity endpoint returned HTTP ${response.status}`);

    return normalizeGymResponse(await response.json());
  } finally {
    clearTimeout(timeout);
  }
}

export function normalizeGymResponse(value: unknown, now = Date.now()): GymSnapshot {
  const source = responseSchema.parse(value).result.data.json;
  const updatedAt = new Date(source.timestamp).toISOString();
  const gyms: GymCapacity[] = source.gymFacilities.map(({ id, name, capacityPercentage, isClosed }) => ({
    id,
    name,
    capacityPercentage,
    isClosed,
  })).sort((a, b) => a.name.localeCompare(b.name));
  if (gyms.length === 0) throw new Error('ActiveSG returned no gym capacity readings');
  return { updatedAt, fetchedAt: new Date(now).toISOString(), stale: isGymDataStale(updatedAt, now), gyms };
}

export function parseGymSnapshot(value: unknown, now = Date.now()): GymSnapshot {
  const snapshot = snapshotSchema.parse(value);
  return { ...snapshot, stale: isGymDataStale(snapshot.updatedAt, now) };
}

export function isGymDataStale(timestamp: string, now = Date.now()): boolean {
  const time = Date.parse(timestamp);
  return !Number.isFinite(time) || now - time > STALE_AFTER_MS || time > now + 5 * 60_000;
}

export function gymCrowdLabel(gym: GymCapacity): { label: string; emoji: string; tone: string } {
  if (gym.isClosed) return { label: 'Closed', emoji: '⚫', tone: 'closed' };
  if (gym.capacityPercentage === 0) return { label: '0% reported', emoji: '⚪', tone: 'unknown' };
  if (gym.capacityPercentage <= 30) return { label: 'Lower', emoji: '🟢', tone: 'low' };
  if (gym.capacityPercentage <= 70) return { label: 'Moderate', emoji: '🟡', tone: 'moderate' };
  return { label: 'Busy', emoji: '🔴', tone: 'busy' };
}

export function formatGymMessage(snapshot: GymSnapshot): string {
  const time = new Date(snapshot.updatedAt);
  const formattedTime = Number.isFinite(time.getTime())
    ? time.toLocaleString('en-SG', { timeZone: 'Asia/Singapore', hour: 'numeric', minute: '2-digit', day: 'numeric', month: 'short' })
    : 'time unavailable';
  const ordered = [...snapshot.gyms].sort((a, b) => {
    if (a.isClosed !== b.isClosed) return a.isClosed ? 1 : -1;
    return b.capacityPercentage - a.capacityPercentage;
  });
  const lines = ordered.map((gym) => {
    const status = gymCrowdLabel(gym);
    const name = gym.name.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    const value = gym.isClosed ? 'Closed' : `${gym.capacityPercentage}% reported`;
    return `${status.emoji} <b>${name}</b>\n   ${value} · ${status.label}`;
  });
  return [
    '🏋️ <b>ActiveSG gym capacity</b>',
    '━━━━━━━━━━━━━━━━━━',
    `${snapshot.stale ? '⚠️ ' : '🕒 '}ActiveSG data: ${formattedTime} SGT${snapshot.stale ? ' · may be stale' : ''}`,
    ...(snapshot.refreshStatus?.error ? [`⚠️ <b>Refresh issue:</b> ${gymRefreshErrorMessage(snapshot.refreshStatus.error)}`] : []),
    '',
    ...lines,
    '',
    '<i>Capacity is the reported occupancy percentage. 0% may mean the facility is closed or has no recorded visitors.</i>',
    '<i>Crowd labels are simple guides based on the reported percentage.</i>',
  ].join('\n');
}

export function resetGymCacheForTests() {
  cached = undefined;
  inFlight = undefined;
  cachedError = undefined;
}
