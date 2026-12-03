import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { dedupeObservations, observationKey } from '../src/contract/key.ts';
import { LOTS, type Observation } from '../src/contract/observation.ts';

function observation(time: number, index: number, occupancy = 50): Observation {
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

describe('observation identity (time, district, lot_name)', () => {
  it('builds a composite key, not a timestamp-only key', () => {
    assert.equal(
      observationKey(observation(1000, 0)),
      '1000|Beşiktaş|Beşiktaş Çarşı Katlı Otoparkı'
    );
    assert.notEqual(observationKey(observation(1000, 0)), observationKey(observation(1000, 1)));
    assert.notEqual(observationKey(observation(1000, 0)), observationKey(observation(2000, 0)));
  });

  it('keeps all eight facilities that share one timestamp', () => {
    const sameTick = LOTS.map((_, index) => observation(60_000, index));
    assert.equal(dedupeObservations(sameTick).length, 8);
  });

  it('drops repeated (time, district, lot_name) triples, keeping the first occurrence in order', () => {
    const first = observation(60_000, 2, 11);
    const repeat = observation(60_000, 2, 99);
    const other = observation(120_000, 2, 12);
    const result = dedupeObservations([first, other, repeat]);
    assert.deepEqual(result, [first, other]);
  });

  it('returns an empty list for empty input', () => {
    assert.deepEqual(dedupeObservations([]), []);
  });
});
