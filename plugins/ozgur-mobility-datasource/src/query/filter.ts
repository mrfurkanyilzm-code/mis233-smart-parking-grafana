/**
 * Pure filtering helpers: districts, time ranges and metric field selection.
 */
import { FIELD_NAMES, type District, type Observation, type ObservationFieldName } from '../contract/observation';
import type { DistrictSelection, MetricSelection } from '../types';

/** Identity fields that every output keeps. */
export const IDENTITY_FIELDS: readonly ObservationFieldName[] = ['time', 'district', 'lot_name'];

/** Output fields for a metric selection: all seven, or the identity fields plus one metric. */
export function selectFields(metric: MetricSelection): readonly ObservationFieldName[] {
  return metric === 'all' ? FIELD_NAMES : [...IDENTITY_FIELDS, metric];
}

export interface ObservationFilter {
  district: DistrictSelection;
  /** Inclusive lower time bound. */
  fromMs?: number;
  /** Inclusive upper time bound. */
  toMs?: number;
}

export function filterObservations(observations: readonly Observation[], filter: ObservationFilter): Observation[] {
  return observations.filter(
    (o) =>
      (filter.district === 'all' || o.district === filter.district) &&
      (filter.fromMs === undefined || o.time >= filter.fromMs) &&
      (filter.toMs === undefined || o.time <= filter.toMs)
  );
}

/** Districts to request from the server for a selection. */
export function serverDistricts(district: DistrictSelection): 'all' | District[] {
  return district === 'all' ? 'all' : [district];
}
