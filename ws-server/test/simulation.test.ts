import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { DISTRICTS, LOTS, METRIC_FIELD_NAMES, METRIC_RANGES, type Observation } from '../src/contract/observation.ts';
import { validateObservation } from '../src/contract/validate.ts';
import { LOT_PROFILES } from '../src/simulation/config.ts';
import { SimulationWorld } from '../src/simulation/engine.ts';
import { istanbulLocalTime } from '../src/simulation/profiles.ts';
import { ALLOWED_INTERVALS_MS, isAllowedInterval, isHistoryTick, isSampleTick } from '../src/simulation/schedule.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Monday 2026-11-30 00:00 Istanbul time (UTC+3). */
const MONDAY_MIDNIGHT_ISTANBUL = Date.UTC(2026, 10, 29, 21, 0, 0);

/** Advances in one-hour chunks so long runs stay below the catch-up limit. */
function advanceInChunks(world: SimulationWorld, endMs: number, chunkMs = HOUR): void {
  for (let t = world.currentTime + chunkMs; t < endMs; t += chunkMs) {
    world.advanceTo(t);
  }
  world.advanceTo(endMs);
}

function collect(world: SimulationWorld, endMs: number, keep: (tickMs: number) => boolean): Observation[] {
  const out: Observation[] = [];
  const stop = world.onTick((tickMs, observations) => {
    if (keep(tickMs)) {
      out.push(...observations);
    }
  });
  advanceInChunks(world, endMs);
  stop();
  return out;
}

describe('time handling', () => {
  it('converts epoch time to Istanbul local time (fixed UTC+3)', () => {
    const local = istanbulLocalTime(MONDAY_MIDNIGHT_ISTANBUL + 8.5 * HOUR);
    assert.equal(local.hour, 8.5);
    assert.equal(local.dayOfWeek, 1);
    assert.equal(local.isWeekend, false);
    const saturday = istanbulLocalTime(MONDAY_MIDNIGHT_ISTANBUL + 5 * DAY + 12 * HOUR);
    assert.equal(saturday.dayOfWeek, 6);
    assert.equal(saturday.isWeekend, true);
  });

  it('aligns the world to whole-second ticks', () => {
    const world = new SimulationWorld({ seed: 1, startMs: MONDAY_MIDNIGHT_ISTANBUL + 1234 });
    assert.equal(world.currentTime, MONDAY_MIDNIGHT_ISTANBUL + 1000);
    world.advanceTo(MONDAY_MIDNIGHT_ISTANBUL + 5_999);
    assert.equal(world.currentTime, MONDAY_MIDNIGHT_ISTANBUL + 5000);
  });

  it('accepts only the documented subscription intervals', () => {
    assert.deepEqual(ALLOWED_INTERVALS_MS, [1000, 2000, 5000, 10000, 30000, 60000]);
    assert.ok(isAllowedInterval(5000));
    assert.equal(isAllowedInterval(1500), false);
    assert.equal(isAllowedInterval(0), false);
  });
});

describe('simulation coverage', () => {
  it('has a profile for exactly the lots in the shared contract', () => {
    assert.deepEqual(Object.keys(LOT_PROFILES).sort(), LOTS.map((lot) => lot.lot_name).sort());
  });

  it('emits all seven fields for every lot in all four districts at every tick', () => {
    const world = new SimulationWorld({ seed: 7, startMs: MONDAY_MIDNIGHT_ISTANBUL });
    const observations = world.currentObservations();
    assert.equal(observations.length, 8);
    assert.deepEqual([...new Set(observations.map((o) => o.district))].sort(), [...DISTRICTS].sort());
    for (const observation of observations) {
      assert.deepEqual(Object.keys(observation), [
        'time',
        'district',
        'lot_name',
        'occupancy_rate',
        'traffic_density',
        'pm25',
        'cruising_minutes',
      ]);
      assert.equal(observation.time, MONDAY_MIDNIGHT_ISTANBUL);
    }
  });

  it('rejects lots without a configured profile', () => {
    assert.throws(
      () =>
        new SimulationWorld({
          seed: 1,
          startMs: MONDAY_MIDNIGHT_ISTANBUL,
          lots: [{ district: 'Levent', lot_name: 'Unknown Garage' }],
        }),
      /No simulation profile/
    );
  });
});

describe('seven simulated days', () => {
  // One run shared by the assertions below (604 800 ticks × 8 lots).
  const world = new SimulationWorld({ seed: 20261203, startMs: MONDAY_MIDNIGHT_ISTANBUL });
  const outOfRange: string[] = [];
  const maxStep = { occupancy_rate: 0, traffic_density: 0, pm25: 0, cruising_minutes: 0 };
  const minuteSamples: Observation[] = [];
  let previous: readonly Observation[] = world.currentObservations();
  let ticks = 0;

  world.onTick((tickMs, observations) => {
    ticks++;
    observations.forEach((observation, index) => {
      const before = previous[index] as Observation;
      for (const field of METRIC_FIELD_NAMES) {
        const value = observation[field];
        const { min, max } = METRIC_RANGES[field];
        if (!(value >= min && value <= max)) {
          outOfRange.push(`${observation.lot_name} ${field}=${value} @${tickMs}`);
        }
        maxStep[field] = Math.max(maxStep[field], Math.abs(value - before[field]));
      }
    });
    previous = observations;
    if (isHistoryTick(tickMs)) {
      minuteSamples.push(...observations);
    }
  });
  advanceInChunks(world, MONDAY_MIDNIGHT_ISTANBUL + 7 * DAY);

  it('simulates every one-second tick', () => {
    assert.equal(ticks, 7 * 24 * 3600);
  });

  it('keeps every value within the contract ranges', () => {
    assert.deepEqual(outOfRange.slice(0, 5), []);
  });

  it('produces observations that pass the shared validator', () => {
    const nowMs = MONDAY_MIDNIGHT_ISTANBUL + 7 * DAY;
    const invalid = minuteSamples.filter((o) => !validateObservation(o, { nowMs }).ok);
    assert.equal(minuteSamples.length, 7 * 24 * 60 * 8);
    assert.deepEqual(invalid.slice(0, 3), []);
  });

  it('changes smoothly between consecutive ticks (temporal continuity)', () => {
    assert.ok(maxStep.occupancy_rate <= 2, `occupancy step ${maxStep.occupancy_rate}`);
    assert.ok(maxStep.traffic_density <= 3, `traffic step ${maxStep.traffic_density}`);
    assert.ok(maxStep.pm25 <= 3, `pm25 step ${maxStep.pm25}`);
    assert.ok(maxStep.cruising_minutes <= 2, `cruising step ${maxStep.cruising_minutes}`);
  });

  function meanOccupancy(district: string, hour: number, weekend: boolean): number {
    const values = minuteSamples
      .filter((o) => {
        const local = istanbulLocalTime(o.time);
        return o.district === district && Math.floor(local.hour) === hour && local.isWeekend === weekend;
      })
      .map((o) => o.occupancy_rate);
    assert.ok(values.length > 0);
    return values.reduce((sum, v) => sum + v, 0) / values.length;
  }

  it('shows weekday morning and evening peaks above the night-time level in every district', () => {
    for (const district of DISTRICTS) {
      const night = meanOccupancy(district, 3, false);
      const morning = meanOccupancy(district, 9, false);
      const evening = meanOccupancy(district, 18, false);
      assert.ok(morning > night + 20, `${district}: morning ${morning} vs night ${night}`);
      assert.ok(evening > night + 20, `${district}: evening ${evening} vs night ${night}`);
    }
  });

  it('models Levent as a business district that is quieter at weekends', () => {
    assert.ok(meanOccupancy('Levent', 10, true) < meanOccupancy('Levent', 10, false) - 30);
  });

  it('relates cruising time to occupancy (higher occupancy → longer search)', () => {
    const busy = minuteSamples.filter((o) => o.occupancy_rate >= 90);
    const quiet = minuteSamples.filter((o) => o.occupancy_rate <= 50);
    const mean = (list: Observation[]) => list.reduce((sum, o) => sum + o.cruising_minutes, 0) / list.length;
    assert.ok(busy.length > 0 && quiet.length > 0);
    assert.ok(mean(busy) > mean(quiet) + 8, `busy ${mean(busy)} vs quiet ${mean(quiet)}`);
  });
});

describe('reproducibility', () => {
  const start = MONDAY_MIDNIGHT_ISTANBUL + 7 * HOUR;
  const end = start + 2 * HOUR;
  const everyMinute = (t: number) => isHistoryTick(t);

  it('reproduces identical observations for the same seed and start time', () => {
    const a = collect(new SimulationWorld({ seed: 555, startMs: start }), end, everyMinute);
    const b = collect(new SimulationWorld({ seed: 555, startMs: start }), end, everyMinute);
    assert.equal(a.length, 120 * 8);
    assert.deepEqual(a, b);
  });

  it('produces different observations for a different seed', () => {
    const a = collect(new SimulationWorld({ seed: 555, startMs: start }), end, everyMinute);
    const b = collect(new SimulationWorld({ seed: 556, startMs: start }), end, everyMinute);
    assert.notDeepEqual(a, b);
  });

  it('does not depend on how the world is advanced (back-fill and live are one process)', () => {
    const backfilledThenLive = new SimulationWorld({ seed: 9, startMs: start });
    backfilledThenLive.advanceTo(start + HOUR); // fast back-fill
    for (let t = start + HOUR + 1000; t <= end; t += 1000) {
      backfilledThenLive.advanceTo(t); // live, one tick at a time
    }
    const oneShot = new SimulationWorld({ seed: 9, startMs: start });
    oneShot.advanceTo(end);
    assert.equal(backfilledThenLive.currentTime, end);
    assert.deepEqual(backfilledThenLive.currentObservations(), oneShot.currentObservations());
  });
});

describe('one shared world for all subscription intervals', () => {
  it('gives subscribers with different intervals identical values at shared ticks', () => {
    const start = MONDAY_MIDNIGHT_ISTANBUL + 17 * HOUR;
    const world = new SimulationWorld({ seed: 31, startMs: start });
    const received = new Map<number, Map<number, readonly Observation[]>>();
    for (const interval of [2000, 5000, 10000]) {
      const byTick = new Map<number, readonly Observation[]>();
      received.set(interval, byTick);
      world.onTick((tickMs, observations) => {
        if (isSampleTick(tickMs, interval)) {
          byTick.set(tickMs, observations);
        }
      });
    }
    world.advanceTo(start + 60_000);

    const two = received.get(2000) as Map<number, readonly Observation[]>;
    const five = received.get(5000) as Map<number, readonly Observation[]>;
    const ten = received.get(10000) as Map<number, readonly Observation[]>;
    assert.equal(two.size, 30);
    assert.equal(five.size, 12);
    assert.equal(ten.size, 6);
    for (const [tickMs, observations] of ten) {
      assert.deepEqual(two.get(tickMs), observations);
      assert.deepEqual(five.get(tickMs), observations);
      assert.ok(observations.every((o) => o.time === tickMs), 'time is the tick timestamp');
    }
  });

  it('stops notifying a listener after it unsubscribes', () => {
    const world = new SimulationWorld({ seed: 1, startMs: MONDAY_MIDNIGHT_ISTANBUL });
    let calls = 0;
    const stop = world.onTick(() => calls++);
    world.advanceTo(MONDAY_MIDNIGHT_ISTANBUL + 3000);
    stop();
    world.advanceTo(MONDAY_MIDNIGHT_ISTANBUL + 6000);
    assert.equal(calls, 3);
    assert.equal(world.listenerCount, 0);
  });
});

describe('advancing edge cases', () => {
  it('ignores targets in the past', () => {
    const world = new SimulationWorld({ seed: 1, startMs: MONDAY_MIDNIGHT_ISTANBUL + HOUR });
    const before = world.currentObservations();
    assert.deepEqual(world.advanceTo(MONDAY_MIDNIGHT_ISTANBUL), { steps: 0, reanchored: false });
    assert.deepEqual(world.currentObservations(), before);
  });

  it('re-anchors instead of replaying gaps longer than the catch-up limit', () => {
    const world = new SimulationWorld({ seed: 1, startMs: MONDAY_MIDNIGHT_ISTANBUL, maxCatchUpSteps: 60 });
    const notified: number[] = [];
    world.onTick((tickMs) => notified.push(tickMs));
    const target = MONDAY_MIDNIGHT_ISTANBUL + 10 * 60_000;
    assert.deepEqual(world.advanceTo(target), { steps: 0, reanchored: true });
    assert.equal(world.currentTime, target);
    assert.deepEqual(notified, [target]);
    assert.ok(world.currentObservations().every((o) => validateObservation(o, { nowMs: target }).ok));
  });

  it('validates its options', () => {
    assert.throws(() => new SimulationWorld({ seed: 1.5, startMs: 0 }), /seed/);
    assert.throws(() => new SimulationWorld({ seed: 1, startMs: Number.NaN }), /start time/);
  });
});
