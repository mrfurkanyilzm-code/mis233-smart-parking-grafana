import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { observationKey } from '../src/contract/key.ts';
import { LOTS, type Observation } from '../src/contract/observation.ts';
import { SimulationWorld } from '../src/simulation/engine.ts';
import { HistoryStore, attachHistoryRecorder } from '../src/simulation/history.ts';

const MINUTE = 60_000;
const T0 = Date.UTC(2026, 11, 1, 6, 0, 0); // minute-aligned

function lotObservation(time: number, index: number, occupancy = 50): Observation {
  const lot = LOTS[index];
  assert.ok(lot);
  return {
    time,
    district: lot.district,
    lot_name: lot.lot_name,
    occupancy_rate: occupancy,
    traffic_density: 40,
    pm25: 30,
    cruising_minutes: 5,
  };
}

function tickOf(time: number): Observation[] {
  return LOTS.map((_, index) => lotObservation(time, index));
}

describe('HistoryStore', () => {
  it('keeps every facility that shares a timestamp and ignores repeated composite keys', () => {
    const store = new HistoryStore(100);
    assert.deepEqual(store.record(tickOf(T0)), { added: 8, duplicates: 0, outOfOrder: 0 });
    assert.deepEqual(store.record([lotObservation(T0, 3, 99)]), { added: 0, duplicates: 1, outOfOrder: 0 });
    assert.equal(store.size, 8);
    const stored = store.query({ fromMs: T0, toMs: T0 }).observations.find((o) => o.lot_name === LOTS[3]?.lot_name);
    assert.equal(stored?.occupancy_rate, 50, 'first occurrence is kept');
  });

  it('rejects observations older than the newest stored timestamp', () => {
    const store = new HistoryStore(100);
    store.record(tickOf(T0 + MINUTE));
    assert.deepEqual(store.record([lotObservation(T0, 0)]), { added: 0, duplicates: 0, outOfOrder: 1 });
  });

  it('is bounded: evicts the oldest observations and forgets their keys', () => {
    const store = new HistoryStore(16); // two ticks of eight lots
    store.record(tickOf(T0));
    store.record(tickOf(T0 + MINUTE));
    store.record(tickOf(T0 + 2 * MINUTE));
    assert.equal(store.size, 16);
    assert.equal(store.oldestMs, T0 + MINUTE);
    assert.equal(store.newestMs, T0 + 2 * MINUTE);
    assert.equal(store.query({ fromMs: T0, toMs: T0 }).observations.length, 0);
  });

  it('queries an inclusive time range in ascending order', () => {
    const store = new HistoryStore(1000);
    for (let m = 0; m < 10; m++) {
      store.record(tickOf(T0 + m * MINUTE));
    }
    const result = store.query({ fromMs: T0 + 2 * MINUTE, toMs: T0 + 4 * MINUTE });
    assert.equal(result.observations.length, 3 * 8);
    assert.equal(result.truncated, false);
    assert.equal(result.observations[0]?.time, T0 + 2 * MINUTE);
    assert.equal(result.observations.at(-1)?.time, T0 + 4 * MINUTE);
    const times = result.observations.map((o) => o.time);
    assert.deepEqual(times, [...times].sort((a, b) => a - b));
  });

  it('filters by district and returns an empty result when nothing matches', () => {
    const store = new HistoryStore(1000);
    store.record(tickOf(T0));
    const levent = store.query({ fromMs: T0, toMs: T0, districts: ['Levent'] });
    assert.equal(levent.observations.length, 2);
    assert.ok(levent.observations.every((o) => o.district === 'Levent'));
    assert.equal(store.query({ fromMs: T0 + MINUTE, toMs: T0 + 2 * MINUTE }).observations.length, 0);
    assert.equal(new HistoryStore(10).query({ fromMs: 0, toMs: T0 }).oldestMs, null);
  });

  it('keeps the most recent rows when maxRows is exceeded', () => {
    const store = new HistoryStore(1000);
    for (let m = 0; m < 5; m++) {
      store.record(tickOf(T0 + m * MINUTE));
    }
    const result = store.query({ fromMs: T0, toMs: T0 + 10 * MINUTE, maxRows: 12 });
    assert.equal(result.truncated, true);
    assert.equal(result.matched, 40);
    assert.equal(result.observations.length, 12);
    assert.equal(result.observations.at(-1)?.time, T0 + 4 * MINUTE);
  });

  it('validates its capacity', () => {
    assert.throws(() => new HistoryStore(0));
    assert.equal(HistoryStore.forMinutes(360, 8).capacity, 2880);
  });
});

describe('attachHistoryRecorder', () => {
  it('back-fills one sample per lot per minute and continues seamlessly into live ticks', () => {
    const historyMinutes = 30;
    const now = T0 + historyMinutes * MINUTE;
    const world = new SimulationWorld({ seed: 4, startMs: T0 });
    const store = HistoryStore.forMinutes(historyMinutes + 1, world.lotCount);
    attachHistoryRecorder(world, store);

    world.advanceTo(now); // back-fill
    assert.equal(store.size, (historyMinutes + 1) * 8);
    assert.equal(store.oldestMs, T0);
    assert.equal(store.newestMs, now);

    // Live: second-by-second until the next minute boundary.
    let liveAtMinute: readonly Observation[] = [];
    world.onTick((tickMs, observations) => {
      if (tickMs === now + MINUTE) {
        liveAtMinute = observations;
      }
    });
    for (let t = now + 1000; t <= now + MINUTE; t += 1000) {
      world.advanceTo(t);
    }

    const recorded = store.query({ fromMs: now + MINUTE, toMs: now + MINUTE }).observations;
    assert.equal(recorded.length, 8);
    assert.deepEqual(recorded, liveAtMinute, 'the live minute observation equals the history record');
    assert.equal(store.oldestMs, T0 + MINUTE, 'bounded store evicted the oldest minute');

    // Re-recording the live observation (e.g. live + history merge) is de-duplicated.
    assert.equal(store.record(liveAtMinute).duplicates, 8);
    const keys = store.query({ fromMs: 0, toMs: now + MINUTE }).observations.map(observationKey);
    assert.equal(new Set(keys).size, keys.length);
  });

  it('records only minute-boundary ticks and can be detached', () => {
    const world = new SimulationWorld({ seed: 4, startMs: T0 + 30_000 });
    const store = new HistoryStore(1000);
    const detach = attachHistoryRecorder(world, store);
    assert.equal(store.size, 0, 'start tick is not on a minute boundary');
    world.advanceTo(T0 + 3 * MINUTE + 30_000);
    assert.deepEqual(
      [...new Set(store.query({ fromMs: 0, toMs: Infinity }).observations.map((o) => o.time))],
      [T0 + MINUTE, T0 + 2 * MINUTE, T0 + 3 * MINUTE]
    );
    detach();
    world.advanceTo(T0 + 5 * MINUTE);
    assert.equal(store.newestMs, T0 + 3 * MINUTE);
  });
});
