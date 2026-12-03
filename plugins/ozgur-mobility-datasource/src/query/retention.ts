/**
 * How much live data a query keeps: once history has been replaced by live updates, `maxRows`
 * rows cover (maxRows / facilities per update) updates, one every `intervalMs`.
 */
import { LOTS } from '../contract/observation';
import type { DistrictSelection } from '../types';

export function facilitiesFor(district: DistrictSelection): number {
  return district === 'all' ? LOTS.length : LOTS.filter((lot) => lot.district === district).length;
}

/** Duration in ms covered by `maxRows` rows of live updates, or null if nothing is streamed. */
export function liveRetentionMs(maxRows: number, district: DistrictSelection, intervalMs: number): number | null {
  const perUpdate = facilitiesFor(district);
  if (perUpdate === 0 || maxRows < perUpdate) {
    return null;
  }
  return Math.floor(maxRows / perUpdate) * intervalMs;
}

/** Short, approximate duration: "45 s", "4 min", "20 min", "1.4 h", "2 d". */
export function formatApproxDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 120) {
    return `${seconds} s`;
  }
  const minutes = Math.round(seconds / 60);
  if (minutes < 120) {
    return `${minutes} min`;
  }
  const hours = seconds / 3600;
  if (hours < 48) {
    return `${Number(hours.toFixed(1))} h`;
  }
  return `${Number((hours / 24).toFixed(1))} d`;
}
