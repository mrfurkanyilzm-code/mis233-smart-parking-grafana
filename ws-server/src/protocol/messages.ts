/**
 * urban-mobility.v1 WebSocket protocol — message types.
 *
 * Every message is a JSON object with `v: 1` and a `type`. Observation objects inside messages
 * contain exactly the seven contract fields; connection metadata and provenance live in the envelope.
 * See docs/PROTOCOL.md for the full specification.
 */
import type { District, LotDefinition, Observation } from '../contract/observation.ts';

export const PROTOCOL_VERSION = 1;

export type SubscriptionMode = 'live' | 'snapshot';

export interface HistoryRequest {
  /** Inclusive lower bound, epoch ms. */
  fromMs: number;
  /** Inclusive upper bound, epoch ms (values in the future are treated as "now"). */
  toMs: number;
  /** Maximum rows; the most recent rows are kept when exceeded. */
  maxRows?: number;
}

// ---- Client → server -------------------------------------------------------------------------

export interface SubscribeMessage {
  v: 1;
  type: 'subscribe';
  /** Client-chosen id, unique per connection: 1-64 chars of [A-Za-z0-9_.:-]. */
  id: string;
  mode: SubscriptionMode;
  districts: readonly District[] | 'all';
  /** Required for live mode; one of the contract's allowed intervals. */
  intervalMs?: number;
  /** Required for snapshot mode; optional back-fill for live mode. */
  history?: HistoryRequest | null;
}

export interface UnsubscribeMessage {
  v: 1;
  type: 'unsubscribe';
  id: string;
}

export interface PingMessage {
  v: 1;
  type: 'ping';
  nonce: string;
}

export type ClientMessage = SubscribeMessage | UnsubscribeMessage | PingMessage;

// ---- Server → client -------------------------------------------------------------------------

export interface HelloMessage {
  v: 1;
  type: 'hello';
  protocol: string;
  serverVersion: string;
  contractVersion: string;
  provenance: 'simulated';
  districts: readonly District[];
  lots: readonly LotDefinition[];
  limits: {
    tickMs: number;
    allowedIntervalsMs: readonly number[];
    historyResolutionMs: number;
    historyWindowMinutes: number;
    maxSubscriptions: number;
    maxHistoryRows: number;
    maxPayloadBytes: number;
  };
  history: { oldestMs: number | null; newestMs: number | null };
  serverTime: number;
}

export interface SubscribedMessage {
  v: 1;
  type: 'subscribed';
  subscriptionId: string;
  mode: SubscriptionMode;
  districts: readonly District[] | 'all';
  intervalMs: number | null;
}

export interface HistoryMessage {
  v: 1;
  type: 'history';
  subscriptionId: string;
  mode: SubscriptionMode;
  requested: { fromMs: number; toMs: number; maxRows: number };
  /** Oldest / newest timestamps held by the server (null when the store is empty). */
  available: { fromMs: number | null; toMs: number | null };
  truncated: boolean;
  matched: number;
  observations: readonly Observation[];
}

export interface ObservationsMessage {
  v: 1;
  type: 'observations';
  subscriptionId: string;
  observations: readonly Observation[];
}

export interface UnsubscribedMessage {
  v: 1;
  type: 'unsubscribed';
  subscriptionId: string;
}

export interface PongMessage {
  v: 1;
  type: 'pong';
  nonce: string;
  serverTime: number;
}

export type ErrorCode =
  | 'BAD_JSON'
  | 'BAD_MESSAGE'
  | 'UNSUPPORTED_VERSION'
  | 'INTERVAL_OUT_OF_RANGE'
  | 'DUPLICATE_SUBSCRIPTION'
  | 'TOO_MANY_SUBSCRIPTIONS'
  | 'UNKNOWN_SUBSCRIPTION'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR';

export interface ErrorMessage {
  v: 1;
  type: 'error';
  code: ErrorCode;
  message: string;
  subscriptionId?: string;
}

export type ServerMessage =
  | HelloMessage
  | SubscribedMessage
  | HistoryMessage
  | ObservationsMessage
  | UnsubscribedMessage
  | PongMessage
  | ErrorMessage;

/** WebSocket close codes used by the server. */
export const CLOSE_CODES = Object.freeze({
  /** Server shutting down. */
  goingAway: 1001,
  /** Policy violation (e.g. a client that does not read its data; see maxBufferedBytes). */
  policyViolation: 1008,
  /** Message larger than maxPayloadBytes (sent by the ws library). */
  messageTooBig: 1009,
});
