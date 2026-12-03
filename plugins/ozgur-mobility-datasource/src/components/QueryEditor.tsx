import React, { useMemo, useState } from 'react';
import { Alert, Combobox, InlineField, Input, RadioButtonGroup, Stack, Text, type ComboboxOption } from '@grafana/ui';
import { QueryEditorProps } from '@grafana/data';

import { DISTRICTS } from '../contract/observation';
import { DataSource } from '../datasource';
import { resolveQuery } from '../query/normalize';
import { formatApproxDuration, liveRetentionMs } from '../query/retention';
import {
  ALLOWED_INTERVALS_MS,
  DEFAULT_QUERY,
  ROW_LIMITS,
  type DistrictSelection,
  type MetricSelection,
  type MobilityDataSourceOptions,
  type MobilityQuery,
  type QueryMode,
} from '../types';
import { Attribution } from './Attribution';
import { ConnectionStatusBadge } from './ConnectionStatusBadge';

type Props = QueryEditorProps<DataSource, MobilityQuery, MobilityDataSourceOptions>;

const LABEL_WIDTH = 12;

export const DISTRICT_OPTIONS: Array<ComboboxOption<DistrictSelection>> = [
  { label: 'All districts', value: 'all' },
  ...DISTRICTS.map((district) => ({ label: district, value: district })),
];

export const METRIC_OPTIONS: Array<ComboboxOption<MetricSelection>> = [
  { label: 'All metrics (AI panel compatible)', value: 'all', description: 'All seven contract fields' },
  { label: 'Parking occupancy (%)', value: 'occupancy_rate' },
  { label: 'Traffic density (%)', value: 'traffic_density' },
  { label: 'PM2.5 concentration (µg/m³)', value: 'pm25' },
  { label: 'Parking search duration (min)', value: 'cruising_minutes' },
];

const MODE_OPTIONS: Array<{ label: string; value: QueryMode; description: string }> = [
  { label: 'Live', value: 'live', description: 'History for the time range, then continuous updates' },
  { label: 'Snapshot', value: 'snapshot', description: 'History for the time range only' },
];

const INTERVAL_OPTIONS: Array<ComboboxOption<number>> = ALLOWED_INTERVALS_MS.map((ms) => ({
  label: `${ms / 1000} s`,
  value: ms,
}));

export function QueryEditor({ query, onChange, onRunQuery, datasource }: Props) {
  const district = query.district ?? DEFAULT_QUERY.district;
  const metric = query.metric ?? DEFAULT_QUERY.metric;
  const mode = query.mode ?? DEFAULT_QUERY.mode;
  const intervalMs = query.intervalMs ?? DEFAULT_QUERY.intervalMs;
  const maxRows = query.maxRows ?? DEFAULT_QUERY.maxRows;

  // Local text while typing; re-synchronised when the saved query value changes (e.g. undo, query reset).
  const [maxRowsText, setMaxRowsText] = useState(String(maxRows));
  const [syncedMaxRows, setSyncedMaxRows] = useState(maxRows);
  if (syncedMaxRows !== maxRows) {
    setSyncedMaxRows(maxRows);
    setMaxRowsText(String(maxRows));
  }
  const maxRowsError = validateMaxRows(maxRowsText);

  const status$ = useMemo(() => datasource.getConnection()?.status$ ?? null, [datasource]);
  const validation = resolveQuery(query);

  const update = (patch: Partial<MobilityQuery>) => {
    const next = { ...query, ...patch };
    onChange(next);
    if (resolveQuery(next).ok) {
      onRunQuery();
    }
  };

  const commitMaxRows = () => {
    if (validateMaxRows(maxRowsText) === null && Number(maxRowsText) !== maxRows) {
      update({ maxRows: Number(maxRowsText) });
    }
  };

  const retentionMs = mode === 'live' && maxRowsError === null ? liveRetentionMs(maxRows, district, intervalMs) : null;

  return (
    <div data-testid="mobility-query-editor">
      <Stack direction="column" gap={1}>
        <Stack gap={1} wrap="wrap" alignItems="flex-start">
          <InlineField label="District" labelWidth={LABEL_WIDTH} tooltip="Analytical area to stream">
            <Combobox
              id="query-editor-district"
              options={DISTRICT_OPTIONS}
              value={district}
              onChange={(option) => update({ district: option.value })}
              width={20}
            />
          </InlineField>
          <InlineField
            label="Metric"
            labelWidth={LABEL_WIDTH}
            tooltip="“All metrics” returns the complete seven-field data contract required by the Smart Parking AI panel."
          >
            <Combobox
              id="query-editor-metric"
              options={METRIC_OPTIONS}
              value={metric}
              onChange={(option) => update({ metric: option.value })}
              width={36}
            />
          </InlineField>
          <InlineField label="Mode" labelWidth={LABEL_WIDTH}>
            <RadioButtonGroup options={MODE_OPTIONS} value={mode} onChange={(value) => update({ mode: value })} />
          </InlineField>
          {mode === 'live' && (
            <InlineField
              label="Interval"
              labelWidth={LABEL_WIDTH}
              tooltip="How often the server sends updates. The simulation itself advances every second, so all intervals show the same world."
            >
              <Combobox
                id="query-editor-interval"
                options={INTERVAL_OPTIONS}
                value={intervalMs}
                onChange={(option) => update({ intervalMs: option.value })}
                width={12}
              />
            </InlineField>
          )}
          <InlineField
            label="Max rows"
            labelWidth={LABEL_WIDTH + 2}
            tooltip={`Upper bound of rows kept for this query; the oldest rows are dropped first. ${ROW_LIMITS.min}–${ROW_LIMITS.max}.`}
            invalid={maxRowsError !== null}
            error={maxRowsError}
          >
            <Input
              id="query-editor-max-rows"
              type="number"
              value={maxRowsText}
              onChange={(event) => setMaxRowsText(event.currentTarget.value)}
              onBlur={commitMaxRows}
              onKeyDown={(event) => event.key === 'Enter' && commitMaxRows()}
              width={12}
            />
          </InlineField>
        </Stack>

        {metric !== 'all' && (
          <Alert severity="warning" title="Not compatible with the Smart Parking AI panel">
            A single-metric query returns only time, district, lot_name and the selected metric. Use “All metrics” for
            the AI panel; single metrics are meant for native Grafana panels.
          </Alert>
        )}
        {!validation.ok && (
          <Alert severity="error" title="Invalid query">
            {validation.message}
          </Alert>
        )}

        <Stack justifyContent="space-between" alignItems="center" wrap="wrap">
          <Stack gap={1} alignItems="center">
            <ConnectionStatusBadge status$={status$} />
            <Stack gap={0.5} alignItems="center">
              <Text variant="bodySmall" color="secondary">
                Simulated data
              </Text>
              {retentionMs !== null && (
                <Text variant="bodySmall" color="secondary" data-testid="mobility-retention-hint">
                  · {maxRows} rows ≈ {formatApproxDuration(retentionMs)} of live updates
                </Text>
              )}
            </Stack>
          </Stack>
          <Attribution />
        </Stack>
      </Stack>
    </div>
  );
}

function validateMaxRows(text: string): string | null {
  const value = Number(text);
  if (text.trim() === '' || !Number.isInteger(value) || value < ROW_LIMITS.min || value > ROW_LIMITS.max) {
    return `Enter a whole number between ${ROW_LIMITS.min} and ${ROW_LIMITS.max}.`;
  }
  return null;
}
