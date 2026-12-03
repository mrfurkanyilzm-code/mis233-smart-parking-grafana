import { FieldType } from '@grafana/data';

import { FIELD_NAMES, LOTS } from '../contract/observation';
import { observationsAt } from '../test-utils/fakeServer';
import { buildFrame } from './buildFrame';
import { ObservationBuffer } from './ObservationBuffer';

describe('ObservationBuffer', () => {
  it('keeps eight facilities that share a timestamp, and drops exact duplicates (R1)', () => {
    const buffer = new ObservationBuffer(100);
    expect(buffer.add(observationsAt(60_000))).toEqual({ added: 8, duplicates: 0, evicted: 0 });
    expect(buffer.add(observationsAt(60_000))).toEqual({ added: 0, duplicates: 8, evicted: 0 });
    expect(buffer.size).toBe(8);
  });

  it('keeps the first copy of a duplicated key', () => {
    const buffer = new ObservationBuffer(10);
    const [first] = observationsAt(60_000);
    buffer.add([first!, { ...first!, occupancy_rate: 99 }]);
    expect(buffer.toArray()).toEqual([first]);
  });

  it('stays sorted by time when older rows arrive after newer ones (reconnect gap fill)', () => {
    const buffer = new ObservationBuffer(100);
    buffer.add(observationsAt(180_000));
    buffer.add(observationsAt(60_000));
    buffer.add(observationsAt(120_000));
    const times = buffer.toArray().map((o) => o.time);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(buffer.oldestTime).toBe(60_000);
    expect(buffer.newestTime).toBe(180_000);
  });

  it('never exceeds its capacity and evicts the oldest rows first', () => {
    const buffer = new ObservationBuffer(20);
    for (let minute = 1; minute <= 10; minute++) {
      buffer.add(observationsAt(minute * 60_000));
      expect(buffer.size).toBeLessThanOrEqual(20);
    }
    expect(buffer.size).toBe(20);
    expect(buffer.oldestTime).toBe(8 * 60_000);
    // An evicted key can be added again (its key was released).
    expect(buffer.add(observationsAt(60_000)).added).toBe(8);
  });

  it('prunes rows older than a cutoff', () => {
    const buffer = new ObservationBuffer(100);
    buffer.add([...observationsAt(60_000), ...observationsAt(120_000)]);
    expect(buffer.pruneBefore(120_000)).toBe(8);
    expect(buffer.oldestTime).toBe(120_000);
    expect(buffer.pruneBefore(0)).toBe(0);
  });

  it('rejects an invalid capacity', () => {
    expect(() => new ObservationBuffer(0)).toThrow(RangeError);
  });
});

describe('buildFrame', () => {
  const rows = [...observationsAt(60_000), ...observationsAt(120_000)];

  it('produces the seven contract fields in contract order with Grafana types and units', () => {
    const frame = buildFrame('A', rows, FIELD_NAMES, { custom: { provenance: 'simulated' } });
    expect(frame.refId).toBe('A');
    expect(frame.length).toBe(16);
    expect(frame.fields.map((f) => f.name)).toEqual([
      'time',
      'district',
      'lot_name',
      'occupancy_rate',
      'traffic_density',
      'pm25',
      'cruising_minutes',
    ]);
    expect(frame.fields.map((f) => f.type)).toEqual([
      FieldType.time,
      FieldType.string,
      FieldType.string,
      FieldType.number,
      FieldType.number,
      FieldType.number,
      FieldType.number,
    ]);
    expect(frame.fields.map((f) => f.config.unit)).toEqual([
      undefined,
      undefined,
      undefined,
      'percent',
      'percent',
      'conμgm3',
      'm',
    ]);
    expect(frame.fields[5]!.config).toMatchObject({ min: 15, max: 120 });
    expect(frame.fields.every((f) => f.config.displayName === undefined)).toBe(true);
    expect(frame.meta?.custom?.provenance).toBe('simulated');
  });

  it('keeps timestamps and values exactly as received', () => {
    const frame = buildFrame('A', rows, FIELD_NAMES, {});
    expect(frame.fields[0]!.values).toEqual(rows.map((r) => r.time));
    expect(frame.fields[2]!.values).toEqual(rows.map((r) => r.lot_name));
    expect(frame.fields[5]!.values).toEqual(rows.map((r) => r.pm25));
    expect(new Set(frame.fields[2]!.values).size).toBe(LOTS.length);
  });

  it('builds a single-metric frame and an empty frame', () => {
    expect(buildFrame('B', rows, ['time', 'district', 'lot_name', 'pm25'], {}).fields.map((f) => f.name)).toEqual([
      'time',
      'district',
      'lot_name',
      'pm25',
    ]);
    const empty = buildFrame('C', [], FIELD_NAMES, {});
    expect(empty.length).toBe(0);
    expect(empty.fields).toHaveLength(7);
  });

  it('refuses fields outside the contract', () => {
    expect(() => buildFrame('A', rows, ['co2' as never], {})).toThrow(/not part of the data contract/);
  });
});
