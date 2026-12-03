/**
 * Converts observations into a Grafana DataFrame in the contract's long format.
 *
 * Field names, order and types follow mobility-contract.json exactly. No display names are set, so
 * consumers that match fields by name (the Smart Parking AI panel) see the contract names.
 * Connection state and provenance live only in frame metadata (plan R3).
 */
import { createDataFrame, FieldType, type DataFrame, type FieldConfig, type QueryResultMeta } from '@grafana/data';

import {
  FIELD_DEFINITIONS,
  type FieldDefinition,
  type Observation,
  type ObservationFieldName,
} from '../contract/observation';

/** Grafana unit ids for the contract units (verified against @grafana/data 13.2.4 value formats). */
export const GRAFANA_UNITS: Readonly<Record<string, string>> = Object.freeze({
  percent: 'percent',
  'µg/m³': 'conμgm3',
  min: 'm',
});

const DEFINITIONS_BY_NAME = new Map<ObservationFieldName, FieldDefinition>(FIELD_DEFINITIONS.map((f) => [f.name, f]));

export function buildFrame(
  refId: string,
  rows: readonly Observation[],
  fieldNames: readonly ObservationFieldName[],
  meta: QueryResultMeta
): DataFrame {
  return createDataFrame({
    refId,
    meta,
    fields: fieldNames.map((name) => {
      const definition = DEFINITIONS_BY_NAME.get(name);
      if (definition === undefined) {
        throw new Error(`Field "${name}" is not part of the data contract`);
      }
      const values = rows.map((row) => row[name]);
      if (definition.kind === 'time') {
        return { name, type: FieldType.time, values };
      }
      if (definition.kind === 'string') {
        return { name, type: FieldType.string, values };
      }
      const config: FieldConfig = { min: definition.min, max: definition.max, decimals: 1 };
      const unit = definition.unit === null ? undefined : GRAFANA_UNITS[definition.unit];
      if (unit !== undefined) {
        config.unit = unit;
      }
      return { name, type: FieldType.number, values, config };
    }),
  });
}
