/**
 * Query validation: missing fields take documented defaults; present-but-invalid values are
 * rejected with an explicit error instead of being silently replaced.
 */
import { isDistrict, METRIC_FIELD_NAMES, type MetricFieldName } from '../contract/observation';
import {
  ALLOWED_INTERVALS_MS,
  DEFAULT_QUERY,
  ROW_LIMITS,
  type DistrictSelection,
  type MetricSelection,
  type MobilityQuery,
  type QueryMode,
} from '../types';

export interface ResolvedQuery {
  refId: string;
  district: DistrictSelection;
  metric: MetricSelection;
  mode: QueryMode;
  intervalMs: number;
  maxRows: number;
}

export type QueryValidation = { ok: true; query: ResolvedQuery } | { ok: false; message: string };

export function resolveQuery(query: MobilityQuery): QueryValidation {
  const problems: string[] = [];

  const district = query.district ?? DEFAULT_QUERY.district;
  if (district !== 'all' && !isDistrict(String(district).normalize('NFC'))) {
    problems.push(`Unknown district "${String(district)}".`);
  }

  const metric = query.metric ?? DEFAULT_QUERY.metric;
  if (metric !== 'all' && !(METRIC_FIELD_NAMES as readonly string[]).includes(metric)) {
    problems.push(`Unknown metric "${String(metric)}".`);
  }

  const mode = query.mode ?? DEFAULT_QUERY.mode;
  if (mode !== 'live' && mode !== 'snapshot') {
    problems.push(`Unknown query mode "${String(mode)}".`);
  }

  const intervalMs = query.intervalMs ?? DEFAULT_QUERY.intervalMs;
  if (!ALLOWED_INTERVALS_MS.includes(intervalMs)) {
    problems.push(`Update interval must be one of ${ALLOWED_INTERVALS_MS.map((ms) => `${ms / 1000}s`).join(', ')}.`);
  }

  const maxRows = query.maxRows ?? DEFAULT_QUERY.maxRows;
  if (!Number.isInteger(maxRows) || maxRows < ROW_LIMITS.min || maxRows > ROW_LIMITS.max) {
    problems.push(`Max rows must be an integer between ${ROW_LIMITS.min} and ${ROW_LIMITS.max}.`);
  }

  if (problems.length > 0) {
    return { ok: false, message: problems.join(' ') };
  }
  return {
    ok: true,
    query: {
      refId: query.refId,
      district: district === 'all' ? 'all' : (String(district).normalize('NFC') as DistrictSelection),
      metric: metric as MetricSelection,
      mode,
      intervalMs,
      maxRows,
    },
  };
}

/** True when the query output keeps the complete seven-field contract (AI-panel compatible). */
export function isContractComplete(metric: MetricSelection): boolean {
  return metric === 'all';
}

export function isMetricField(value: string): value is MetricFieldName {
  return (METRIC_FIELD_NAMES as readonly string[]).includes(value);
}
