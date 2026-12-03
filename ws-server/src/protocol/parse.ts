/**
 * Strict, pure parsing of untrusted client messages.
 *
 * Unknown message types, unknown keys and out-of-range values are rejected with an explicit
 * error code; nothing is silently coerced.
 */
import { isDistrict, type District } from '../contract/observation.ts';
import { ALLOWED_INTERVALS_MS, isAllowedInterval } from '../simulation/schedule.ts';
import {
  PROTOCOL_VERSION,
  type ClientMessage,
  type ErrorCode,
  type HistoryRequest,
  type SubscribeMessage,
} from './messages.ts';

export interface ParseLimits {
  maxHistoryRows: number;
}

export type ParseResult =
  | { ok: true; message: ClientMessage }
  | { ok: false; code: ErrorCode; message: string; subscriptionId?: string };

const ID_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/;
const NONCE_MAX_LENGTH = 64;

const ALLOWED_KEYS: Readonly<Record<ClientMessage['type'], readonly string[]>> = {
  subscribe: ['v', 'type', 'id', 'mode', 'districts', 'intervalMs', 'history'],
  unsubscribe: ['v', 'type', 'id'],
  ping: ['v', 'type', 'nonce'],
};

export function parseClientMessage(raw: string, limits: ParseLimits): ParseResult {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return error('BAD_JSON', 'Message is not valid JSON');
  }
  if (!isRecord(data)) {
    return error('BAD_MESSAGE', 'Message must be a JSON object');
  }
  if (data['v'] !== PROTOCOL_VERSION) {
    return error('UNSUPPORTED_VERSION', `Unsupported protocol version; expected "v": ${PROTOCOL_VERSION}`);
  }

  const type = data['type'];
  if (type !== 'subscribe' && type !== 'unsubscribe' && type !== 'ping') {
    return error('BAD_MESSAGE', 'Field "type" must be "subscribe", "unsubscribe" or "ping"');
  }
  const unknownKeys = Object.keys(data).filter((key) => !ALLOWED_KEYS[type].includes(key));
  if (unknownKeys.length > 0) {
    return error('BAD_MESSAGE', `Unknown field(s) for "${type}": ${unknownKeys.join(', ')}`);
  }

  switch (type) {
    case 'ping': {
      const nonce = data['nonce'];
      if (typeof nonce !== 'string' || nonce.length > NONCE_MAX_LENGTH) {
        return error('BAD_MESSAGE', `"nonce" must be a string of at most ${NONCE_MAX_LENGTH} characters`);
      }
      return { ok: true, message: { v: 1, type, nonce } };
    }
    case 'unsubscribe': {
      const id = data['id'];
      if (!isValidId(id)) {
        return error('BAD_MESSAGE', '"id" must be 1-64 characters of [A-Za-z0-9_.:-]');
      }
      return { ok: true, message: { v: 1, type, id } };
    }
    case 'subscribe':
      return parseSubscribe(data, limits);
  }
}

function parseSubscribe(data: Record<string, unknown>, limits: ParseLimits): ParseResult {
  const id = data['id'];
  if (!isValidId(id)) {
    return error('BAD_MESSAGE', '"id" must be 1-64 characters of [A-Za-z0-9_.:-]');
  }

  const mode = data['mode'];
  if (mode !== 'live' && mode !== 'snapshot') {
    return error('BAD_MESSAGE', '"mode" must be "live" or "snapshot"', id);
  }

  const districts = parseDistricts(data['districts']);
  if (districts === null) {
    return error('BAD_MESSAGE', '"districts" must be "all" or a non-empty list of unique, known districts', id);
  }

  const rawInterval = data['intervalMs'];
  let intervalMs: number | undefined;
  if (rawInterval !== undefined) {
    if (typeof rawInterval !== 'number' || !isAllowedInterval(rawInterval)) {
      return error('INTERVAL_OUT_OF_RANGE', `"intervalMs" must be one of ${ALLOWED_INTERVALS_MS.join(', ')}`, id);
    }
    intervalMs = rawInterval;
  } else if (mode === 'live') {
    return error('INTERVAL_OUT_OF_RANGE', `"intervalMs" is required for live mode (${ALLOWED_INTERVALS_MS.join(', ')})`, id);
  }

  const rawHistory = data['history'];
  let history: HistoryRequest | null = null;
  if (rawHistory !== undefined && rawHistory !== null) {
    const parsed = parseHistory(rawHistory, limits);
    if (typeof parsed === 'string') {
      return error('BAD_MESSAGE', parsed, id);
    }
    history = parsed;
  }
  if (mode === 'snapshot' && history === null) {
    return error('BAD_MESSAGE', 'Snapshot subscriptions require a "history" range', id);
  }

  const message: SubscribeMessage = { v: 1, type: 'subscribe', id, mode, districts, history };
  if (intervalMs !== undefined) {
    message.intervalMs = intervalMs;
  }
  return { ok: true, message };
}

function parseDistricts(value: unknown): readonly District[] | 'all' | null {
  if (value === 'all') {
    return 'all';
  }
  if (!Array.isArray(value) || value.length === 0) {
    return null;
  }
  const result: District[] = [];
  for (const item of value) {
    if (typeof item !== 'string') {
      return null;
    }
    const normalised = item.normalize('NFC');
    if (!isDistrict(normalised) || result.includes(normalised)) {
      return null;
    }
    result.push(normalised);
  }
  return result;
}

function parseHistory(value: unknown, limits: ParseLimits): HistoryRequest | string {
  if (!isRecord(value)) {
    return '"history" must be an object { fromMs, toMs, maxRows? } or null';
  }
  const unknownKeys = Object.keys(value).filter((key) => key !== 'fromMs' && key !== 'toMs' && key !== 'maxRows');
  if (unknownKeys.length > 0) {
    return `Unknown field(s) in "history": ${unknownKeys.join(', ')}`;
  }
  const { fromMs, toMs, maxRows } = value;
  if (!isNonNegativeInteger(fromMs) || !isNonNegativeInteger(toMs)) {
    return '"history.fromMs" and "history.toMs" must be non-negative integer epoch milliseconds';
  }
  if (fromMs > toMs) {
    return '"history.fromMs" must not be after "history.toMs"';
  }
  const request: HistoryRequest = { fromMs, toMs };
  if (maxRows !== undefined) {
    if (!isNonNegativeInteger(maxRows) || maxRows < 1 || maxRows > limits.maxHistoryRows) {
      return `"history.maxRows" must be an integer between 1 and ${limits.maxHistoryRows}`;
    }
    request.maxRows = maxRows;
  }
  return request;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidId(value: unknown): value is string {
  return typeof value === 'string' && ID_PATTERN.test(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function error(code: ErrorCode, message: string, subscriptionId?: string): ParseResult {
  return subscriptionId === undefined ? { ok: false, code, message } : { ok: false, code, message, subscriptionId };
}
