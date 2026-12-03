import fixtures from './contract-fixtures.json';
import { FIELD_NAMES, METRIC_FIELD_NAMES } from './observation';
import { isValidObservation, validateObservation } from './validate';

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

describe('validateObservation — shared golden fixtures', () => {
  it.each(fixtures.valid.map((testCase) => [testCase.name, testCase] as const))('accepts: %s', (_name, testCase) => {
    const result = validateObservation(testCase.input, { nowMs: NOW });
    expect(result.ok).toBe(true);
    if (result.ok) {
      const expected = { ...testCase.input, ...('expected' in testCase ? testCase.expected : {}) };
      expect(result.value).toEqual(expected);
      expect(Object.keys(result.value)).toEqual(FIELD_NAMES);
    }
  });

  it.each(fixtures.invalid.map((testCase) => [testCase.name, testCase] as const))('rejects: %s', (_name, testCase) => {
    const result = validateObservation(testCase.input, { nowMs: NOW });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toContainEqual(
        expect.objectContaining({ code: testCase.expectedIssue.code, field: testCase.expectedIssue.field })
      );
    }
  });
});

describe('validateObservation — values that cannot be expressed in JSON fixtures', () => {
  it.each([
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['-Infinity', Number.NEGATIVE_INFINITY],
  ])('rejects %s metrics and timestamps', (_label, value) => {
    [...METRIC_FIELD_NAMES, 'time'].forEach((field) => {
      const result = validateObservation({ ...BRIEF_EXAMPLE, [field]: value }, { nowMs: NOW });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issues.map((issue) => [issue.code, issue.field])).toEqual([['INVALID_TYPE', field]]);
      }
    });
  });

  it('rejects primitives and undefined fields', () => {
    expect(isValidObservation('not an object')).toBe(false);
    expect(isValidObservation(undefined)).toBe(false);
    const result = validateObservation({ ...BRIEF_EXAMPLE, pm25: undefined }, { nowMs: NOW });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.map((issue) => issue.code)).toEqual(['MISSING_FIELD']);
    }
  });

  it('preserves Turkish characters and does not mutate its input', () => {
    const input = { ...BRIEF_EXAMPLE };
    const copy = { ...input };
    const result = validateObservation(input, { nowMs: NOW });
    expect(input).toEqual(copy);
    expect(result.ok && result.value.lot_name).toBe('Beşiktaş Çarşı Katlı Otoparkı');
  });
});
