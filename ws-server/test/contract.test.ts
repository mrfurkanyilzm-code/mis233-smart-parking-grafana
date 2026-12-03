import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import fixtures from '../src/contract/contract-fixtures.json' with { type: 'json' };
import {
  DISTRICTS,
  FIELD_NAMES,
  LOTS,
  METRIC_FIELD_NAMES,
  METRIC_RANGES,
  STREAMING_RULES,
  type District,
  type ObservationFieldName,
} from '../src/contract/observation.ts';
import { isValidObservation, validateObservation } from '../src/contract/validate.ts';

const NOW = fixtures.referenceNowMs;

const BRIEF_EXAMPLE = {
  time: 1796234400000,
  district: 'Beşiktaş',
  lot_name: 'Beşiktaş Çarşı Katlı Otoparkı',
  occupancy_rate: 87.4,
  traffic_density: 76.2,
  pm25: 48.5,
  cruising_minutes: 14.3,
};

describe('contract definition', () => {
  it('declares exactly the seven agreed fields in canonical order', () => {
    const expected: readonly ObservationFieldName[] = [
      'time',
      'district',
      'lot_name',
      'occupancy_rate',
      'traffic_density',
      'pm25',
      'cruising_minutes',
    ];
    assert.deepEqual(FIELD_NAMES, expected);
  });

  it('declares the agreed districts, matching the TypeScript District type', () => {
    const expected: readonly District[] = ['Beşiktaş', 'Kadıköy', 'Levent', 'Şişli'];
    assert.deepEqual(DISTRICTS, expected);
    for (const district of DISTRICTS) {
      assert.equal(district, district.normalize('NFC'), `${district} must be stored in NFC form`);
    }
  });

  it('declares the agreed metric ranges', () => {
    assert.deepEqual(METRIC_FIELD_NAMES, ['occupancy_rate', 'traffic_density', 'pm25', 'cruising_minutes']);
    assert.deepEqual(METRIC_RANGES, {
      occupancy_rate: { min: 0, max: 100 },
      traffic_density: { min: 0, max: 100 },
      pm25: { min: 15, max: 120 },
      cruising_minutes: { min: 2, max: 25 },
    });
  });

  it('defines two valid lots per district', () => {
    assert.equal(LOTS.length, 8);
    for (const district of DISTRICTS) {
      assert.equal(LOTS.filter((lot) => lot.district === district).length, 2, district);
    }
    const names = LOTS.map((lot) => lot.lot_name);
    assert.equal(new Set(names).size, names.length, 'lot names must be unique');
    for (const lot of LOTS) {
      const result = validateObservation({ ...BRIEF_EXAMPLE, district: lot.district, lot_name: lot.lot_name }, { nowMs: NOW });
      assert.ok(result.ok, `lot ${lot.lot_name} must satisfy the contract`);
    }
  });

  it('uses streaming intervals that are multiples of the tick and divide the history resolution', () => {
    for (const interval of STREAMING_RULES.allowedIntervalsMs) {
      assert.equal(interval % STREAMING_RULES.tickMs, 0, `${interval} is a multiple of the tick`);
      assert.equal(STREAMING_RULES.historyResolutionMs % interval, 0, `${interval} divides the history resolution`);
    }
  });
});

describe('validateObservation — shared golden fixtures', () => {
  for (const testCase of fixtures.valid) {
    it(`accepts: ${testCase.name}`, () => {
      const result = validateObservation(testCase.input, { nowMs: NOW });
      assert.ok(result.ok, JSON.stringify(result));
      const expected = { ...testCase.input, ...('expected' in testCase ? testCase.expected : {}) };
      assert.deepEqual(result.value, expected);
      assert.deepEqual(Object.keys(result.value), FIELD_NAMES, 'fields are returned in canonical order');
    });
  }

  for (const testCase of fixtures.invalid) {
    it(`rejects: ${testCase.name}`, () => {
      const result = validateObservation(testCase.input, { nowMs: NOW });
      assert.equal(result.ok, false);
      if (!result.ok) {
        const match = result.issues.find(
          (issue) => issue.code === testCase.expectedIssue.code && issue.field === testCase.expectedIssue.field
        );
        assert.ok(match, `expected ${JSON.stringify(testCase.expectedIssue)}, got ${JSON.stringify(result.issues)}`);
      }
    });
  }
});

describe('validateObservation — values that cannot be expressed in JSON fixtures', () => {
  for (const [label, value] of [
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['-Infinity', Number.NEGATIVE_INFINITY],
  ] as const) {
    it(`rejects ${label} metrics and timestamps`, () => {
      for (const field of [...METRIC_FIELD_NAMES, 'time'] as const) {
        const result = validateObservation({ ...BRIEF_EXAMPLE, [field]: value }, { nowMs: NOW });
        assert.equal(result.ok, false, field);
        if (!result.ok) {
          assert.deepEqual(result.issues.map((issue) => [issue.code, issue.field]), [['INVALID_TYPE', field]]);
        }
      }
    });
  }

  it('rejects undefined values as missing fields', () => {
    const result = validateObservation({ ...BRIEF_EXAMPLE, pm25: undefined }, { nowMs: NOW });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.deepEqual(result.issues.map((issue) => issue.code), ['MISSING_FIELD']);
    }
  });

  it('rejects primitives and reports every problem of a broken object', () => {
    assert.equal(isValidObservation('not an object'), false);
    assert.equal(isValidObservation(42), false);
    const result = validateObservation({ district: 'Moda', occupancy_rate: 500, extra: true }, { nowMs: NOW });
    assert.equal(result.ok, false);
    if (!result.ok) {
      const codes = result.issues.map((issue) => issue.code);
      assert.ok(codes.includes('MISSING_FIELD'));
      assert.ok(codes.includes('UNKNOWN_FIELD'));
      assert.ok(codes.includes('UNKNOWN_DISTRICT'));
      assert.ok(codes.includes('OUT_OF_RANGE'));
    }
  });

  it('does not mutate its input', () => {
    const input = { ...BRIEF_EXAMPLE, district: 'Şişli' };
    const copy = structuredClone(input);
    validateObservation(input, { nowMs: NOW });
    assert.deepEqual(input, copy);
  });

  it('defaults the future-skew reference to the current clock', () => {
    assert.ok(isValidObservation({ ...BRIEF_EXAMPLE, time: Date.now() }));
    assert.equal(isValidObservation({ ...BRIEF_EXAMPLE, time: Date.now() + 2 * 86_400_000 }), false);
  });
});
