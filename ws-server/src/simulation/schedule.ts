/**
 * Relationship between the simulation's internal step, subscription intervals and history sampling.
 *
 * - The world advances exactly once per tick (STREAMING_RULES.tickMs = 1000 ms), on wall-clock
 *   second boundaries. There is a single world for all clients.
 * - A subscription never advances the world; it only *samples* ticks whose timestamp is a
 *   multiple of its interval. Two subscribers therefore receive identical values at shared ticks.
 * - History is sampled at ticks that are multiples of STREAMING_RULES.historyResolutionMs (60 s).
 */
import { STREAMING_RULES } from '../contract/observation.ts';

export const TICK_MS = STREAMING_RULES.tickMs;
export const HISTORY_RESOLUTION_MS = STREAMING_RULES.historyResolutionMs;
export const ALLOWED_INTERVALS_MS = STREAMING_RULES.allowedIntervalsMs;

/** Floors a timestamp to the tick grid. */
export function alignToTick(epochMs: number): number {
  return Math.floor(epochMs / TICK_MS) * TICK_MS;
}

export function isAllowedInterval(intervalMs: number): boolean {
  return ALLOWED_INTERVALS_MS.includes(intervalMs);
}

/** True when a subscription with the given interval should emit the state at this tick. */
export function isSampleTick(tickMs: number, intervalMs: number): boolean {
  return tickMs % intervalMs === 0;
}

/** True when this tick should be recorded in the minute-resolution history. */
export function isHistoryTick(tickMs: number): boolean {
  return tickMs % HISTORY_RESOLUTION_MS === 0;
}
