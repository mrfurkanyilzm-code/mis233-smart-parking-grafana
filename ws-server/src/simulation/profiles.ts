/**
 * Pure time-of-day and demand functions used by the simulation engine.
 */
import { DEMAND_PEAKS, ISTANBUL_UTC_OFFSET_MS, type DemandPeak, type DemandWeights } from './config.ts';

const MS_PER_HOUR = 60 * 60 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

export interface LocalTime {
  /** Fractional local hour in [0, 24). */
  hour: number;
  /** Local day of week, 0 = Sunday … 6 = Saturday. */
  dayOfWeek: number;
  isWeekend: boolean;
}

/** Converts a UTC epoch timestamp to Istanbul local time (fixed UTC+3). */
export function istanbulLocalTime(epochMs: number): LocalTime {
  const localMs = epochMs + ISTANBUL_UTC_OFFSET_MS;
  const dayIndex = Math.floor(localMs / MS_PER_DAY);
  const msOfDay = localMs - dayIndex * MS_PER_DAY;
  // 1970-01-01 was a Thursday (day 4 when Sunday = 0).
  const dayOfWeek = (((dayIndex + 4) % 7) + 7) % 7;
  return {
    hour: msOfDay / MS_PER_HOUR,
    dayOfWeek,
    isWeekend: dayOfWeek === 0 || dayOfWeek === 6,
  };
}

/** Unnormalised Gaussian bump with value 1 at the peak centre. */
export function gaussianBump(hour: number, peak: DemandPeak): number {
  const z = (hour - peak.centerHour) / peak.widthHours;
  return Math.exp(-0.5 * z * z);
}

/** Demand index in [0, 1] for a local hour and a set of peak weights. */
export function demandIndex(hour: number, weights: DemandWeights): number {
  const raw =
    weights.morning * gaussianBump(hour, DEMAND_PEAKS.morning) +
    weights.midday * gaussianBump(hour, DEMAND_PEAKS.midday) +
    weights.evening * gaussianBump(hour, DEMAND_PEAKS.evening);
  return clamp(raw, 0, 1);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function logistic(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

/** Linear interpolation between a and b with weight t in [0, 1]. */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
