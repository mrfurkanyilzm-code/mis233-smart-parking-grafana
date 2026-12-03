/**
 * Pure validation of untrusted observation payloads against the shared contract.
 *
 * The validator never repairs data: an observation is either accepted unchanged (apart from
 * Unicode NFC normalisation of its text fields) or rejected with explicit issues.
 */
import {
  DISTRICTS,
  FIELD_NAMES,
  LOT_NAME_RULES,
  METRIC_FIELD_NAMES,
  METRIC_RANGES,
  TIME_RULES,
  isDistrict,
  type Observation,
} from './observation.ts';

export type ValidationIssueCode =
  | 'NOT_AN_OBJECT'
  | 'MISSING_FIELD'
  | 'UNKNOWN_FIELD'
  | 'INVALID_TYPE'
  | 'OUT_OF_RANGE'
  | 'INVALID_TIMESTAMP'
  | 'UNKNOWN_DISTRICT'
  | 'INVALID_LOT_NAME';

export interface ValidationIssue {
  code: ValidationIssueCode;
  /** Offending field, or null when the issue concerns the payload as a whole. */
  field: string | null;
  message: string;
}

export type ValidationResult = { ok: true; value: Observation } | { ok: false; issues: ValidationIssue[] };

export interface ValidateOptions {
  /** Reference "now" used for the future-skew check. Defaults to Date.now(). */
  nowMs?: number;
}

// Unicode control characters (C0, DEL, C1) are not allowed in names.
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;

export function validateObservation(input: unknown, options: ValidateOptions = {}): ValidationResult {
  if (!isPlainRecord(input)) {
    return fail([{ code: 'NOT_AN_OBJECT', field: null, message: 'Observation must be a JSON object' }]);
  }

  const issues: ValidationIssue[] = [];
  const nowMs = options.nowMs ?? Date.now();

  for (const name of FIELD_NAMES) {
    if (!Object.prototype.hasOwnProperty.call(input, name) || input[name] === undefined) {
      issues.push({ code: 'MISSING_FIELD', field: name, message: `Required field "${name}" is missing` });
    }
  }
  for (const key of Object.keys(input)) {
    if (!(FIELD_NAMES as readonly string[]).includes(key)) {
      issues.push({ code: 'UNKNOWN_FIELD', field: key, message: `Field "${key}" is not part of the contract` });
    }
  }

  const time = input['time'];
  if (time !== undefined) {
    if (typeof time !== 'number' || !Number.isFinite(time)) {
      issues.push({ code: 'INVALID_TYPE', field: 'time', message: 'time must be a finite number (epoch ms)' });
    } else if (!Number.isInteger(time) || time < TIME_RULES.minEpochMs || time > nowMs + TIME_RULES.maxFutureSkewMs) {
      issues.push({
        code: 'INVALID_TIMESTAMP',
        field: 'time',
        message: 'time must be an integer epoch-millisecond timestamp between 2000-01-01 and now + 24 h',
      });
    }
  }

  let district: string | undefined;
  const rawDistrict = input['district'];
  if (rawDistrict !== undefined) {
    if (typeof rawDistrict !== 'string') {
      issues.push({ code: 'INVALID_TYPE', field: 'district', message: 'district must be a string' });
    } else {
      district = rawDistrict.normalize('NFC');
      if (!isDistrict(district)) {
        issues.push({
          code: 'UNKNOWN_DISTRICT',
          field: 'district',
          message: `district must be one of: ${DISTRICTS.join(', ')}`,
        });
      }
    }
  }

  let lotName: string | undefined;
  const rawLotName = input['lot_name'];
  if (rawLotName !== undefined) {
    if (typeof rawLotName !== 'string') {
      issues.push({ code: 'INVALID_TYPE', field: 'lot_name', message: 'lot_name must be a string' });
    } else {
      lotName = rawLotName.normalize('NFC');
      const problem = lotNameProblem(lotName);
      if (problem !== null) {
        issues.push({ code: 'INVALID_LOT_NAME', field: 'lot_name', message: problem });
      }
    }
  }

  for (const name of METRIC_FIELD_NAMES) {
    const value = input[name];
    if (value === undefined) {
      continue;
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      issues.push({ code: 'INVALID_TYPE', field: name, message: `${name} must be a finite number` });
      continue;
    }
    const { min, max } = METRIC_RANGES[name];
    if (value < min || value > max) {
      issues.push({ code: 'OUT_OF_RANGE', field: name, message: `${name} must be between ${min} and ${max}` });
    }
  }

  if (issues.length > 0) {
    return fail(issues);
  }

  // All checks passed, so every field is present with the correct type.
  return {
    ok: true,
    value: {
      time: time as number,
      district: district as Observation['district'],
      lot_name: lotName as string,
      occupancy_rate: input['occupancy_rate'] as number,
      traffic_density: input['traffic_density'] as number,
      pm25: input['pm25'] as number,
      cruising_minutes: input['cruising_minutes'] as number,
    },
  };
}

/** Convenience predicate for callers that only need a yes/no answer. */
export function isValidObservation(input: unknown, options?: ValidateOptions): boolean {
  return validateObservation(input, options).ok;
}

function lotNameProblem(name: string): string | null {
  const length = name.trim().length;
  if (length < LOT_NAME_RULES.minLength) {
    return 'lot_name must not be empty';
  }
  if (name.length > LOT_NAME_RULES.maxLength) {
    return `lot_name must be at most ${LOT_NAME_RULES.maxLength} characters`;
  }
  if (CONTROL_CHARACTERS.test(name)) {
    return 'lot_name must not contain control characters';
  }
  for (const forbidden of LOT_NAME_RULES.forbiddenCharacters) {
    if (name.includes(forbidden)) {
      return `lot_name must not contain "${forbidden}"`;
    }
  }
  return null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(issues: ValidationIssue[]): ValidationResult {
  return { ok: false, issues };
}
