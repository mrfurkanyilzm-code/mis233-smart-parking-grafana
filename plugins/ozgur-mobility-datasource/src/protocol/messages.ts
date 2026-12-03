/**
 * urban-mobility.v1 protocol — client side.
 *
 * Server messages are untrusted input: envelopes are checked strictly and every observation is
 * validated against the shared contract. Invalid observations are dropped and counted, never repaired.
 * Specification: ws-server/docs/PROTOCOL.md
 */
import { PROTOCOL_ID, type District, type LotDefinition, type Observation } from '../contract/observation';
import { validateObservation } from '../contract/validate';

export const PROTOCOL_VERSION = 1;

export interface HistoryRequest {
  fromMs: number;
  toMs: number;
  maxRows?: number;
}

export interface SubscribeRequest {
  id: string;
  mode: 'live' | 'snapshot';
  districts: 'all' | District[];
  intervalMs?: number;
  history?: HistoryRequest | null;
}

export interface ServerHello {
  protocol: string;
  serverVersion: string;
  contractVersion: string;
  provenance: string;
  districts: District[];
  lots: LotDefinition[];
  limits: {
    tickMs: number;
    allowedIntervalsMs: number[];
    historyResolutionMs: number;
    historyWindowMinutes: number;
    maxSubscriptions: number;
    maxHistoryRows: number;
  };
  history: { oldestMs: number | null; newestMs: number | null };
  serverTime: number;
}

export type ParsedServerMessage =
  | { type: 'hello'; hello: ServerHello }
  | { type: 'subscribed'; subscriptionId: string }
  | { type: 'unsubscribed'; subscriptionId: string }
  | {
      type: 'history';
      subscriptionId: string;
      observations: Observation[];
      rejected: number;
      truncated: boolean;
      available: { fromMs: number | null; toMs: number | null };
    }
  | { type: 'observations'; subscriptionId: string; observations: Observation[]; rejected: number }
  | { type: 'pong'; nonce: string; serverTime: number }
  | { type: 'error'; code: string; message: string; subscriptionId?: string };

export type ParseOutcome = { ok: true; message: ParsedServerMessage } | { ok: false; reason: string };

export function parseServerMessage(raw: unknown, nowMs: number = Date.now()): ParseOutcome {
  if (typeof raw !== 'string') {
    return invalid('binary or non-text frame');
  }
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return invalid('message is not valid JSON');
  }
  if (!isRecord(data)) {
    return invalid('message is not a JSON object');
  }
  if (data.v !== PROTOCOL_VERSION) {
    return invalid(`unsupported protocol version ${JSON.stringify(data.v)}`);
  }

  switch (data.type) {
    case 'hello':
      return parseHello(data);
    case 'subscribed':
    case 'unsubscribed':
      return isString(data.subscriptionId)
        ? { ok: true, message: { type: data.type, subscriptionId: data.subscriptionId } }
        : invalid(`${data.type} without subscriptionId`);
    case 'history': {
      if (!isString(data.subscriptionId) || !Array.isArray(data.observations) || !isRecord(data.available)) {
        return invalid('malformed history message');
      }
      const { valid, rejected } = validateAll(data.observations, nowMs);
      return {
        ok: true,
        message: {
          type: 'history',
          subscriptionId: data.subscriptionId,
          observations: valid,
          rejected,
          truncated: data.truncated === true,
          available: { fromMs: nullableNumber(data.available.fromMs), toMs: nullableNumber(data.available.toMs) },
        },
      };
    }
    case 'observations': {
      if (!isString(data.subscriptionId) || !Array.isArray(data.observations)) {
        return invalid('malformed observations message');
      }
      const { valid, rejected } = validateAll(data.observations, nowMs);
      return {
        ok: true,
        message: { type: 'observations', subscriptionId: data.subscriptionId, observations: valid, rejected },
      };
    }
    case 'pong':
      return isString(data.nonce) && typeof data.serverTime === 'number'
        ? { ok: true, message: { type: 'pong', nonce: data.nonce, serverTime: data.serverTime } }
        : invalid('malformed pong message');
    case 'error': {
      if (!isString(data.code) || !isString(data.message)) {
        return invalid('malformed error message');
      }
      const message: ParsedServerMessage = { type: 'error', code: data.code, message: data.message.slice(0, 500) };
      if (isString(data.subscriptionId)) {
        message.subscriptionId = data.subscriptionId;
      }
      return { ok: true, message };
    }
    default:
      return invalid(`unknown message type ${JSON.stringify(data.type)}`);
  }
}

function parseHello(data: Record<string, unknown>): ParseOutcome {
  const limits = data.limits;
  const history = data.history;
  if (
    !isString(data.protocol) ||
    !isString(data.serverVersion) ||
    !isString(data.provenance) ||
    !Array.isArray(data.districts) ||
    !Array.isArray(data.lots) ||
    !isRecord(limits) ||
    !isRecord(history)
  ) {
    return invalid('malformed hello message');
  }
  return {
    ok: true,
    message: {
      type: 'hello',
      hello: {
        protocol: data.protocol,
        serverVersion: data.serverVersion,
        contractVersion: isString(data.contractVersion) ? data.contractVersion : 'unknown',
        provenance: data.provenance,
        districts: data.districts as District[],
        lots: data.lots as LotDefinition[],
        limits: limits as ServerHello['limits'],
        history: { oldestMs: nullableNumber(history.oldestMs), newestMs: nullableNumber(history.newestMs) },
        serverTime: typeof data.serverTime === 'number' ? data.serverTime : 0,
      },
    },
  };
}

/** True when the server speaks the protocol this plugin implements. */
export function isSupportedProtocol(hello: ServerHello): boolean {
  return hello.protocol === PROTOCOL_ID;
}

export function subscribeMessage(request: SubscribeRequest): string {
  const message: Record<string, unknown> = {
    v: PROTOCOL_VERSION,
    type: 'subscribe',
    id: request.id,
    mode: request.mode,
    districts: request.districts,
  };
  if (request.intervalMs !== undefined) {
    message.intervalMs = request.intervalMs;
  }
  if (request.history) {
    message.history = request.history;
  }
  return JSON.stringify(message);
}

export function unsubscribeMessage(id: string): string {
  return JSON.stringify({ v: PROTOCOL_VERSION, type: 'unsubscribe', id });
}

export function pingMessage(nonce: string): string {
  return JSON.stringify({ v: PROTOCOL_VERSION, type: 'ping', nonce });
}

function validateAll(items: unknown[], nowMs: number): { valid: Observation[]; rejected: number } {
  const valid: Observation[] = [];
  let rejected = 0;
  for (const item of items) {
    const result = validateObservation(item, { nowMs });
    if (result.ok) {
      valid.push(result.value);
    } else {
      rejected++;
    }
  }
  return { valid, rejected };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function nullableNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function invalid(reason: string): ParseOutcome {
  return { ok: false, reason };
}
