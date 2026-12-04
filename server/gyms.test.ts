import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatGymMessage, getGymSnapshot, gymCrowdLabel, resetGymCacheForTests } from './gyms';

afterEach(() => {
  resetGymCacheForTests();
  vi.unstubAllGlobals();
});

describe('ActiveSG gym capacity provider', () => {
  it('normalizes and sorts the public response, preserving capacity and closure status', async () => {
    const timestamp = Date.now();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      result: { data: { json: {
        timestamp,
        gymFacilities: [
          { id: 'b', name: 'Woodlands Gym', type: 'gym', capacityPercentage: 64, isClosed: false },
          { id: 'a', name: 'Bishan Gym', type: 'gym', capacityPercentage: 0, isClosed: true },
        ],
      } } },
    }), { status: 200, headers: { 'content-type': 'application/json' } })));

    const snapshot = await getGymSnapshot();
    expect(snapshot.gyms.map((gym) => gym.name)).toEqual(['Bishan Gym', 'Woodlands Gym']);
    expect(snapshot.gyms[0]).toMatchObject({ capacityPercentage: 0, isClosed: true });
    expect(snapshot.updatedAt).toBe(new Date(timestamp).toISOString());
    expect(snapshot.stale).toBe(false);
  });

  it('does not treat a reported zero as proof that a gym is quiet', () => {
    const gym = { id: 'a', name: 'Bishan Gym', capacityPercentage: 0, isClosed: false };
    expect(gymCrowdLabel(gym).label).toBe('0% reported');
    const message = formatGymMessage({
      updatedAt: new Date().toISOString(),
      fetchedAt: new Date().toISOString(),
      stale: false,
      gyms: [gym],
    });
    expect(message).toContain('0% reported');
    expect(message).toContain('0% may mean the facility is closed or has no recorded visitors');
  });

  it('surfaces upstream failures instead of returning invented capacity data', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Forbidden', { status: 403 })));
    await expect(getGymSnapshot()).rejects.toThrow('HTTP 403');
  });
});
