/**
 * Validation of data source settings (jsonData) and the WebSocket endpoint.
 * Shared by the Config Editor (inline messages) and the data source (runtime checks).
 */
import { CONNECTION_LIMITS, DEFAULT_ENDPOINT, type MobilityDataSourceOptions } from '../types';

export interface ConnectionSettings {
  wsUrl: string;
  connectTimeoutMs: number;
  autoReconnect: boolean;
  maxReconnectDelayMs: number;
  /** 0 = unlimited. */
  maxReconnectAttempts: number;
}

export type EndpointCheck = { ok: true; url: string; insecureRemote: boolean } | { ok: false; message: string };

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Validates a ws:// or wss:// endpoint. `insecureRemote` flags unencrypted connections to non-loopback hosts. */
export function checkEndpoint(raw: string | undefined): EndpointCheck {
  const value = (raw ?? '').trim();
  if (value === '') {
    return { ok: false, message: 'WebSocket endpoint is required (e.g. ws://127.0.0.1:8080/v1/stream).' };
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, message: `"${value}" is not a valid URL.` };
  }
  if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
    return { ok: false, message: 'The endpoint must start with ws:// or wss://.' };
  }
  if (url.username !== '' || url.password !== '') {
    return { ok: false, message: 'Credentials must not be embedded in the endpoint URL.' };
  }
  if (url.hash !== '') {
    return { ok: false, message: 'The endpoint must not contain a #fragment.' };
  }
  const insecureRemote = url.protocol === 'ws:' && !LOOPBACK_HOSTS.has(url.hostname) && !/^127\./.test(url.hostname);
  return { ok: true, url: url.toString(), insecureRemote };
}

export type SettingsField = 'wsUrl' | 'connectTimeoutMs' | 'maxReconnectDelayMs' | 'maxReconnectAttempts';
export type SettingsErrors = Partial<Record<SettingsField, string>>;

const NUMERIC_FIELDS: ReadonlyArray<{ field: Exclude<SettingsField, 'wsUrl'>; label: string; unit: string }> = [
  { field: 'connectTimeoutMs', label: 'Connection timeout', unit: 'ms' },
  { field: 'maxReconnectDelayMs', label: 'Maximum reconnect delay', unit: 'ms' },
  { field: 'maxReconnectAttempts', label: 'Maximum reconnect attempts', unit: '' },
];

/** Per-field validation messages; an empty object means the settings are valid. Missing values use defaults. */
export function validateSettings(jsonData: MobilityDataSourceOptions | undefined): SettingsErrors {
  const data = jsonData ?? {};
  const errors: SettingsErrors = {};
  const endpoint = checkEndpoint(data.wsUrl ?? DEFAULT_ENDPOINT);
  if (!endpoint.ok) {
    errors.wsUrl = endpoint.message;
  }
  for (const { field, label, unit } of NUMERIC_FIELDS) {
    const value = data[field];
    const limits = CONNECTION_LIMITS[field];
    if (
      value !== undefined &&
      value !== null &&
      (!Number.isInteger(value) || value < limits.min || value > limits.max)
    ) {
      const suffix = unit ? ` ${unit}` : '';
      errors[field] = `${label} must be a whole number between ${limits.min}${suffix} and ${limits.max}${suffix}.`;
    }
  }
  return errors;
}

export type SettingsResult = { ok: true; settings: ConnectionSettings } | { ok: false; message: string };

/** Applies defaults and validates every connection setting. */
export function resolveConnectionSettings(jsonData: MobilityDataSourceOptions | undefined): SettingsResult {
  const data = jsonData ?? {};
  const errors = validateSettings(data);
  const messages = Object.values(errors);
  if (messages.length > 0) {
    return { ok: false, message: messages.join(' ') };
  }
  const endpoint = checkEndpoint(data.wsUrl ?? DEFAULT_ENDPOINT) as Extract<EndpointCheck, { ok: true }>;
  return {
    ok: true,
    settings: {
      wsUrl: endpoint.url,
      connectTimeoutMs: data.connectTimeoutMs ?? CONNECTION_LIMITS.connectTimeoutMs.default,
      autoReconnect: data.autoReconnect ?? true,
      maxReconnectDelayMs: data.maxReconnectDelayMs ?? CONNECTION_LIMITS.maxReconnectDelayMs.default,
      maxReconnectAttempts: data.maxReconnectAttempts ?? CONNECTION_LIMITS.maxReconnectAttempts.default,
    },
  };
}
