/**
 * Observation identity.
 *
 * An observation is identified by the composite key (time, district, lot_name) — never by its
 * timestamp alone, because every parking facility legitimately reports at the same tick.
 * "|" is a forbidden character in lot names (enforced by the validator), so the key is unambiguous.
 */
import type { Observation } from './observation.ts';

export type ObservationKey = string;

export function observationKey(observation: Pick<Observation, 'time' | 'district' | 'lot_name'>): ObservationKey {
  return `${observation.time}|${observation.district}|${observation.lot_name}`;
}

/**
 * Removes observations whose composite key has already been seen, keeping the first occurrence
 * and the original order.
 */
export function dedupeObservations<T extends Observation>(observations: readonly T[]): T[] {
  const seen = new Set<ObservationKey>();
  const result: T[] = [];
  for (const observation of observations) {
    const key = observationKey(observation);
    if (!seen.has(key)) {
      seen.add(key);
      result.push(observation);
    }
  }
  return result;
}
