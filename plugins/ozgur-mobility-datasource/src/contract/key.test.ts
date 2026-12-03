import { dedupeObservations, observationKey } from './key';
import { LOTS, type Observation } from './observation';

function observation(time: number, index: number, occupancy = 50): Observation {
  const lot = LOTS[index];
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
    expect(observationKey(observation(1000, 0))).toBe('1000|Beşiktaş|Beşiktaş Çarşı Katlı Otoparkı');
    expect(observationKey(observation(1000, 0))).not.toBe(observationKey(observation(1000, 1)));
    expect(observationKey(observation(1000, 0))).not.toBe(observationKey(observation(2000, 0)));
  });

  it('keeps all eight facilities that share one timestamp', () => {
    expect(dedupeObservations(LOTS.map((_, index) => observation(60000, index)))).toHaveLength(8);
  });

  it('drops repeated triples, keeping the first occurrence and the original order', () => {
    const first = observation(60000, 2, 11);
    const other = observation(120000, 2, 12);
    const repeat = observation(60000, 2, 99);
    expect(dedupeObservations([first, other, repeat])).toEqual([first, other]);
    expect(dedupeObservations([])).toEqual([]);
  });
});
