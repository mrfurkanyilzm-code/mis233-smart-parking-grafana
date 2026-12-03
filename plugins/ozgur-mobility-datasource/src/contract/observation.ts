/**
 * Urban mobility observation contract (Grafana plugin side).
 *
 * All runtime values are derived from `mobility-contract.json`, a byte-identical copy of the
 * canonical contract in `ws-server/src/contract/`. Automated tests in both packages fail if the
 * copies drift apart. TypeScript literal types below are compile-time mirrors of that JSON and
 * are verified against it in `observation.test.ts`.
 */
import contractJson from './mobility-contract.json';

/** Analytical area identifiers agreed in the shared contract. */
export type District = 'Beşiktaş' | 'Kadıköy' | 'Levent' | 'Şişli';

/** The seven required fields of every observation, in canonical order. */
export type ObservationFieldName =
  'time' | 'district' | 'lot_name' | 'occupancy_rate' | 'traffic_density' | 'pm25' | 'cruising_minutes';

/** Quantitative fields with a closed numeric range. */
export type MetricFieldName = 'occupancy_rate' | 'traffic_density' | 'pm25' | 'cruising_minutes';

/** One complete observation. Values are plain numbers / strings; never formatted text. */
export interface Observation {
  /** Unix epoch timestamp in milliseconds (UTC). */
  time: number;
  district: District;
  lot_name: string;
  /** Percent, 0-100. */
  occupancy_rate: number;
  /** Percent, 0-100. */
  traffic_density: number;
  /** µg/m³, 15-120 (simulated concentration). */
  pm25: number;
  /** Minutes, 2-25 (simulated search duration). */
  cruising_minutes: number;
}

export interface FieldDefinition {
  name: ObservationFieldName;
  kind: 'time' | 'string' | 'number';
  jsonType: 'integer' | 'string' | 'number';
  unit: string | null;
  description: string;
  min?: number;
  max?: number;
}

export interface LotDefinition {
  district: District;
  lot_name: string;
}

export interface MetricRange {
  min: number;
  max: number;
}

export const CONTRACT_NAME: string = contractJson.contractName;
export const CONTRACT_VERSION: string = contractJson.contractVersion;
export const PROTOCOL_ID: string = contractJson.protocol;

export const FIELD_DEFINITIONS = contractJson.fields as readonly FieldDefinition[];

export const FIELD_NAMES: readonly ObservationFieldName[] = FIELD_DEFINITIONS.map((f) => f.name);

export const METRIC_FIELD_NAMES = FIELD_DEFINITIONS.filter((f) => f.kind === 'number').map(
  (f) => f.name
) as readonly MetricFieldName[];

export const METRIC_RANGES: Readonly<Record<MetricFieldName, MetricRange>> = Object.freeze(
  Object.fromEntries(
    FIELD_DEFINITIONS.filter((f) => f.kind === 'number').map((f) => [
      f.name,
      { min: requireNumber(f.min, `${f.name}.min`), max: requireNumber(f.max, `${f.name}.max`) },
    ])
  ) as Record<MetricFieldName, MetricRange>
);

export const DISTRICTS = contractJson.districts as readonly District[];

export const TIME_RULES: Readonly<{ minEpochMs: number; maxFutureSkewMs: number }> = contractJson.time;

export const LOT_NAME_RULES: Readonly<{
  minLength: number;
  maxLength: number;
  forbiddenCharacters: readonly string[];
}> = contractJson.lotName;

export const STREAMING_RULES: Readonly<{
  tickMs: number;
  allowedIntervalsMs: readonly number[];
  historyResolutionMs: number;
}> = contractJson.streaming;

export const LOTS = contractJson.lots as readonly LotDefinition[];

export function isDistrict(value: string): value is District {
  return (DISTRICTS as readonly string[]).includes(value);
}

function requireNumber(value: number | undefined, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Contract definition error: ${label} must be a finite number`);
  }
  return value;
}
