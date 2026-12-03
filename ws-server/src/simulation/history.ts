/**
 * Bounded, minute-resolution history of observations.
 *
 * Memory is fixed at construction: a ring buffer of `capacity` observations. Observations are
 * identified by the composite key (time, district, lot_name); duplicates are ignored, and so are
 * observations older than the newest stored timestamp (the world only moves forward).
 */
import { observationKey, type ObservationKey } from '../contract/key.ts';
import type { District, Observation } from '../contract/observation.ts';
import type { SimulationWorld } from './engine.ts';
import { isHistoryTick } from './schedule.ts';

export interface HistoryQuery {
  /** Inclusive lower bound (epoch ms). */
  fromMs: number;
  /** Inclusive upper bound (epoch ms). */
  toMs: number;
  /** Districts to include; 'all' (default) includes every district. */
  districts?: readonly District[] | 'all';
  /** Maximum rows to return; when exceeded, the most recent rows are kept. */
  maxRows?: number;
}

export interface HistoryResult {
  /** Matching observations in ascending time order. */
  observations: Observation[];
  /** True when more rows matched than maxRows allowed. */
  truncated: boolean;
  /** Number of rows that matched before truncation. */
  matched: number;
  /** Oldest timestamp held by the store (null when empty). */
  oldestMs: number | null;
  /** Newest timestamp held by the store (null when empty). */
  newestMs: number | null;
}

export interface RecordResult {
  added: number;
  duplicates: number;
  outOfOrder: number;
}

export class HistoryStore {
  readonly capacity: number;
  private readonly buffer: Array<Observation | undefined>;
  private readonly keys = new Set<ObservationKey>();
  private head = 0; // index of the oldest element
  private count = 0;
  private newest: number | null = null;

  constructor(capacity: number) {
    if (!Number.isInteger(capacity) || capacity <= 0) {
      throw new Error('History capacity must be a positive integer');
    }
    this.capacity = capacity;
    this.buffer = new Array<Observation | undefined>(capacity);
  }

  /** Creates a store sized for `minutes` of history for `lotCount` facilities. */
  static forMinutes(minutes: number, lotCount: number): HistoryStore {
    return new HistoryStore(Math.max(1, Math.ceil(minutes)) * Math.max(1, lotCount));
  }

  get size(): number {
    return this.count;
  }

  get oldestMs(): number | null {
    return this.count === 0 ? null : (this.buffer[this.head] as Observation).time;
  }

  get newestMs(): number | null {
    return this.newest;
  }

  record(observations: readonly Observation[]): RecordResult {
    const result: RecordResult = { added: 0, duplicates: 0, outOfOrder: 0 };
    for (const observation of observations) {
      const key = observationKey(observation);
      if (this.keys.has(key)) {
        result.duplicates++;
        continue;
      }
      if (this.newest !== null && observation.time < this.newest) {
        result.outOfOrder++;
        continue;
      }
      this.push(observation, key);
      result.added++;
    }
    return result;
  }

  query(query: HistoryQuery): HistoryResult {
    const districtFilter = query.districts === undefined || query.districts === 'all' ? null : new Set(query.districts);
    const matched: Observation[] = [];
    for (let i = 0; i < this.count; i++) {
      const observation = this.buffer[(this.head + i) % this.capacity] as Observation;
      if (observation.time < query.fromMs || observation.time > query.toMs) {
        continue;
      }
      if (districtFilter !== null && !districtFilter.has(observation.district)) {
        continue;
      }
      matched.push(observation);
    }

    const maxRows = query.maxRows;
    const truncated = maxRows !== undefined && matched.length > maxRows;
    return {
      observations: truncated ? matched.slice(matched.length - maxRows) : matched,
      truncated,
      matched: matched.length,
      oldestMs: this.oldestMs,
      newestMs: this.newestMs,
    };
  }

  private push(observation: Observation, key: ObservationKey): void {
    if (this.count === this.capacity) {
      const evicted = this.buffer[this.head] as Observation;
      this.keys.delete(observationKey(evicted));
      this.buffer[this.head] = observation;
      this.head = (this.head + 1) % this.capacity;
    } else {
      this.buffer[(this.head + this.count) % this.capacity] = observation;
      this.count++;
    }
    this.keys.add(key);
    this.newest = observation.time;
  }
}

/**
 * Records the world's state into the store at every history tick (one per minute).
 * The current tick is recorded immediately if it lies on a history boundary.
 * Returns a function that detaches the recorder.
 */
export function attachHistoryRecorder(world: SimulationWorld, store: HistoryStore): () => void {
  if (isHistoryTick(world.currentTime)) {
    store.record(world.currentObservations());
  }
  return world.onTick((tickMs, observations) => {
    if (isHistoryTick(tickMs)) {
      store.record(observations);
    }
  });
}
