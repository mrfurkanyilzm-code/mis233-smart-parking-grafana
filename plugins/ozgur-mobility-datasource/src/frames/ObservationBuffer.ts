/**
 * Bounded, time-ordered, de-duplicated observation store for one query.
 *
 * - Identity is the composite key (time, district, lot_name) (plan R1); the first copy wins.
 * - Rows stay sorted by time even when a reconnect gap-fill delivers rows older than the newest one.
 * - When the capacity is exceeded the oldest rows are dropped, so memory use is bounded by maxRows.
 */
import { observationKey } from '../contract/key';
import type { Observation } from '../contract/observation';

export interface AddResult {
  added: number;
  duplicates: number;
  evicted: number;
}

export class ObservationBuffer {
  private rows: Observation[] = [];
  private readonly keys = new Set<string>();

  constructor(readonly capacity: number) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new RangeError(`capacity must be a positive integer, got ${capacity}`);
    }
  }

  get size(): number {
    return this.rows.length;
  }

  get oldestTime(): number | null {
    return this.rows[0]?.time ?? null;
  }

  get newestTime(): number | null {
    return this.rows[this.rows.length - 1]?.time ?? null;
  }

  add(observations: readonly Observation[]): AddResult {
    let added = 0;
    let duplicates = 0;
    for (const observation of observations) {
      const key = observationKey(observation);
      if (this.keys.has(key)) {
        duplicates++;
        continue;
      }
      this.keys.add(key);
      const last = this.rows[this.rows.length - 1];
      if (last === undefined || observation.time >= last.time) {
        this.rows.push(observation);
      } else {
        this.rows.splice(this.upperBound(observation.time), 0, observation);
      }
      added++;
    }
    const evicted = Math.max(0, this.rows.length - this.capacity);
    if (evicted > 0) {
      this.dropFirst(evicted);
    }
    return { added, duplicates, evicted };
  }

  /** Removes every row older than `cutoffMs`; returns the number removed. */
  pruneBefore(cutoffMs: number): number {
    const count = this.lowerBound(cutoffMs);
    if (count > 0) {
      this.dropFirst(count);
    }
    return count;
  }

  toArray(): readonly Observation[] {
    return this.rows;
  }

  clear(): void {
    this.rows = [];
    this.keys.clear();
  }

  private dropFirst(count: number): void {
    for (const removed of this.rows.splice(0, count)) {
      this.keys.delete(observationKey(removed));
    }
  }

  /** Index of the first row with time >= t. */
  private lowerBound(t: number): number {
    let lo = 0;
    let hi = this.rows.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.rows[mid]!.time < t) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo;
  }

  /** Index of the first row with time > t (keeps arrival order among equal timestamps). */
  private upperBound(t: number): number {
    let lo = 0;
    let hi = this.rows.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.rows[mid]!.time <= t) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo;
  }
}
