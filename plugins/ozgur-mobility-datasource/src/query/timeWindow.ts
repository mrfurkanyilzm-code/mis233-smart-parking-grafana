/**
 * Time-range semantics (plan R7), as one pure function.
 *
 * | Mode     | Range                                   | Behaviour                                                    |
 * |----------|-----------------------------------------|--------------------------------------------------------------|
 * | any      | starts in the future (from > now)       | empty result + notice                                        |
 * | snapshot | any other range                         | history in [from, min(to, now)], then Done                   |
 * | live     | ends within LIVE_TOLERANCE_MS of now    | history in [from, now], then streaming; sliding window to−from |
 * | live     | ends earlier (absolute historical range)| no live subscription; behaves as snapshot + notice           |
 */
import type { QueryMode } from '../types';

/** A range whose end is at most this far before "now" still counts as a live range (e.g. "Last 1 hour"). */
export const LIVE_TOLERANCE_MS = 60_000;

export type TimeWindowPlan =
  | { kind: 'live'; historyFromMs: number; historyToMs: number; windowMs: number }
  | { kind: 'snapshot'; fromMs: number; toMs: number; reason: 'requested' | 'range-in-past' }
  | { kind: 'empty'; reason: 'range-in-future' | 'invalid-range' };

export function resolveTimeWindow(fromMs: number, toMs: number, nowMs: number, mode: QueryMode): TimeWindowPlan {
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || fromMs > toMs) {
    return { kind: 'empty', reason: 'invalid-range' };
  }
  if (fromMs > nowMs) {
    return { kind: 'empty', reason: 'range-in-future' };
  }
  const from = Math.floor(fromMs);
  if (mode === 'snapshot') {
    return { kind: 'snapshot', fromMs: from, toMs: Math.floor(Math.min(toMs, nowMs)), reason: 'requested' };
  }
  if (toMs < nowMs - LIVE_TOLERANCE_MS) {
    return { kind: 'snapshot', fromMs: from, toMs: Math.floor(toMs), reason: 'range-in-past' };
  }
  return { kind: 'live', historyFromMs: from, historyToMs: Math.floor(nowMs), windowMs: Math.max(0, toMs - fromMs) };
}
