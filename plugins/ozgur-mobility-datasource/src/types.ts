import { DataSourceJsonData } from '@grafana/data';
import { DataQuery } from '@grafana/schema';

import { type District, type MetricFieldName, STREAMING_RULES } from './contract/observation';

/** "all" or one analytical area. */
export type DistrictSelection = 'all' | District;

/** "all" keeps the full seven-field contract (required by the AI panel); otherwise one metric. */
export type MetricSelection = 'all' | MetricFieldName;

/** live: history back-fill followed by streaming updates; snapshot: history only. */
export type QueryMode = 'live' | 'snapshot';

export interface MobilityQuery extends DataQuery {
  district?: DistrictSelection;
  metric?: MetricSelection;
  mode?: QueryMode;
  /** Live update interval in ms; one of the contract's allowed intervals. */
  intervalMs?: number;
  /** Upper bound of rows kept for this query (oldest rows are dropped first). */
  maxRows?: number;
}

export const ROW_LIMITS = Object.freeze({ min: 100, max: 10_000 });

/** Default query: all districts, all seven fields, live — compatible with the AI panel. */
export const DEFAULT_QUERY: Readonly<Required<Omit<MobilityQuery, keyof DataQuery>>> = Object.freeze({
  district: 'all',
  metric: 'all',
  mode: 'live',
  intervalMs: 5000,
  maxRows: 2000,
});

export const ALLOWED_INTERVALS_MS: readonly number[] = STREAMING_RULES.allowedIntervalsMs;

/** Non-sensitive settings stored per data source instance. No secrets are needed. */
export interface MobilityDataSourceOptions extends DataSourceJsonData {
  /** WebSocket endpoint, e.g. ws://127.0.0.1:8080/v1/stream */
  wsUrl?: string;
  /** Time allowed to open the socket and receive the server hello. */
  connectTimeoutMs?: number;
  /** Reconnect automatically after an unexpected disconnect. */
  autoReconnect?: boolean;
  /** Upper bound of the exponential reconnect delay. */
  maxReconnectDelayMs?: number;
  /** Reconnect attempts before giving up; 0 means unlimited. */
  maxReconnectAttempts?: number;
}

export const DEFAULT_ENDPOINT = 'ws://127.0.0.1:8080/v1/stream';

export const CONNECTION_LIMITS = Object.freeze({
  connectTimeoutMs: { min: 1000, max: 30_000, default: 5000 },
  maxReconnectDelayMs: { min: 1000, max: 120_000, default: 30_000 },
  maxReconnectAttempts: { min: 0, max: 1000, default: 0 },
});
