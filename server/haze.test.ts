import { describe, expect, it } from 'vitest';
import { pm25Band, psiBand } from '../shared/haze';
import { formatHazeMessage, isStale, numericReading } from './haze';

describe('haze data helpers', () => {
  it('returns a numeric regional reading and rejects absent or invalid values', () => {
    expect(numericReading({ pm25: { east: 12 } }, 'pm25', 'east')).toBe(12);
    expect(numericReading({ pm25: { east: '12' } }, 'pm25', 'east')).toBeNull();
    expect(numericReading({}, 'pm25', 'east')).toBeNull();
  });

  it('marks old, invalid, and unexpectedly future timestamps as stale', () => {
    const now = Date.parse('2026-10-22T10:00:00Z');
    expect(isStale('2026-10-22T09:30:00Z', 60 * 60_000, now)).toBe(false);
    expect(isStale('2026-10-22T08:00:00Z', 60 * 60_000, now)).toBe(true);
    expect(isStale('not-a-date', 60 * 60_000, now)).toBe(true);
    expect(isStale('2026-10-22T11:00:00Z', 60 * 60_000, now)).toBe(true);
  });

  it('uses the official PSI and 1-hour PM2.5 advisory bands', () => {
    expect(psiBand(100).label).toBe('Good to Moderate');
    expect(psiBand(101).label).toBe('Unhealthy');
    expect(psiBand(301).label).toBe('Hazardous');
    expect(pm25Band(55).label).toBe('Normal');
    expect(pm25Band(56).label).toBe('Elevated');
    expect(pm25Band(251).label).toBe('Very High');
  });

  it('separates and formats the regional Telegram readings for easy scanning', () => {
    const message = formatHazeMessage({
      timestamp: '2026-10-22T15:00:00+08:00',
      updatedAt: '2026-10-22T15:15:00+08:00',
      pm25Timestamp: '2026-10-22T15:00:00+08:00',
      pm25UpdatedAt: '2026-10-22T15:15:00+08:00',
      regions: {
        north: { psi: 71, pm25Daily: 30, pm25Hourly: 16 },
        south: { psi: 76, pm25Daily: 35, pm25Hourly: 20 },
        east: { psi: 77, pm25Daily: 35, pm25Hourly: 26 },
        west: { psi: 99, pm25Daily: 54, pm25Hourly: 39 },
        central: { psi: 87, pm25Daily: 44, pm25Hourly: 28 },
      },
    });
    expect(message).toContain('<b>24-HOUR PSI</b>');
    expect(message).toContain('<b>1-HOUR PM2.5</b>');
    expect(message).toContain('🟢 <b>West</b>  ·  <b>99</b>  ·  Good to Moderate');
    expect(message).toContain('🟢 <b>West</b>  ·  <b>39 µg/m³</b>  ·  Normal');
    expect(message).toContain('🟢');
    expect(message).toContain('PM2.5: 22 Oct, 3:15 pm SGT');
  });
});
