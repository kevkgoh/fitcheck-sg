export const regions = ['north', 'south', 'east', 'west', 'central'] as const;
export type Region = (typeof regions)[number];
export type HazeSnapshot = {
  timestamp: string;
  updatedAt: string;
  pm25Timestamp: string;
  pm25UpdatedAt: string;
  regions: Record<Region, { psi: number | null; pm25Daily: number | null; pm25Hourly: number | null }>;
};

export type AirQualityBand = { label: string; tone: string; emoji: string };

// NEA's haze page describes PSI as Good to Moderate at 0–100, then in 100-point bands.
export function psiBand(value: number | null): AirQualityBand {
  if (value === null) return { label: 'Unavailable', tone: 'muted', emoji: '⚪' };
  if (value <= 100) return { label: 'Good to Moderate', tone: 'good', emoji: '🟢' };
  if (value <= 200) return { label: 'Unhealthy', tone: 'unhealthy', emoji: '🟠' };
  if (value <= 300) return { label: 'Very Unhealthy', tone: 'very-unhealthy', emoji: '🔴' };
  return { label: 'Hazardous', tone: 'hazardous', emoji: '🟣' };
}

// One-hour PM2.5 advisory bands shown by NEA's haze website.
export function pm25Band(value: number | null): AirQualityBand {
  if (value === null) return { label: 'Unavailable', tone: 'muted', emoji: '⚪' };
  if (value <= 55) return { label: 'Normal', tone: 'good', emoji: '🟢' };
  if (value <= 150) return { label: 'Elevated', tone: 'moderate', emoji: '🟡' };
  if (value <= 250) return { label: 'High', tone: 'unhealthy', emoji: '🟠' };
  return { label: 'Very High', tone: 'hazardous', emoji: '🔴' };
}
