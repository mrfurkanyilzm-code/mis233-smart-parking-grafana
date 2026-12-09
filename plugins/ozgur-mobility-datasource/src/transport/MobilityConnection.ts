/**
 * One shared WebSocket connection per data source (shared by all DataSource instances; see datasource.ts).
 *
 * - Queries call stream(); every query is one server subscription multiplexed over the same socket.
 * - The socket is opened lazily for the first stream and closed after a short idle period when the
 *   last stream ends, so changing a query does not cause a reconnect storm.
 * - Unexpected disconnects are retried with exponential backoff + jitter. Active subscriptions are
 *   re-sent after reconnecting and asked for a history range that fills the gap.
 * - Subscribe and unsubscribe messages are paced by a client-side send budget that stays below the
 *   server's message rate limit, so the server does not drop them.
 * - Every subscribe must be acknowledged within ackTimeoutMs. An unacknowledged subscribe is re-sent
 *   (same id) up to maxSubscribeAttempts times on the same socket; after that the query receives a
 *   'failed' event, so no query waits for an answer indefinitely.
 * - All timers, socket handlers and subscriptions are released on teardown.
 */
import { BehaviorSubject, Observable, type Subscriber } from 'rxjs';

import type { District, Observation } from '../contract/observation';
import {
  isSupportedProtocol,
  parseServerMessage,
  pingMessage,
  subscribeMessage,
  unsubscribeMessage,
  type HistoryRequest,
  type ServerHello,
} from '../protocol/messages';
import type { ConnectionSettings } from '../query/settings';
import { backoffDelay, DEFAULT_BACKOFF } from './backoff';

export type ConnectionState = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'failed';

export interface ConnectionStatus {
  state: ConnectionState;
  /** Consecutive failed connection attempts since the last successful hello. */
  attempt: number;
  /** When the next reconnect attempt is scheduled (epoch ms), if any. */
  nextRetryAt: number | null;
  lastError: string | null;
  server: ServerHello | null;
  connectedAt: number | null;
  /** Server messages that could not be parsed. */
  malformedMessages: number;
}

export type StreamEvent =
  | { type: 'status'; status: ConnectionStatus }
  | { type: 'subscribed' }
  | {
      type: 'history';
      observations: Observation[];
      rejected: number;
      truncated: boolean;
      available: { fromMs: number | null; toMs: number | null };
    }
  | { type: 'observations'; observations: Observation[]; rejected: number }
  | { type: 'server-error'; code: string; message: string }
  /** The subscription was never acknowledged, even after retries. Terminal for the query. */
  | { type: 'failed'; message: string };

export interface StreamRequest {
  mode: 'live' | 'snapshot';
  districts: 'all' | District[];
  intervalMs?: number;
  /** Called on every (re)subscribe; `isResume` is true when re-subscribing after a reconnect. */
  history: (isResume: boolean) => HistoryRequest | null;
}

/** Minimal subset of the browser WebSocket API used by this module. */
export interface SocketLike {
  readonly readyState: number;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number; reason: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface ConnectionOptions extends ConnectionSettings {
  createSocket?: (url: string) => SocketLike;
  now?: () => number;
  random?: () => number;
  /** Delay before an unused socket is closed. */
  idleCloseMs?: number;
  /** Silence after which the client sends an application-level ping. */
  livenessIntervalMs?: number;
  /** Time allowed for the pong before the connection is considered dead. */
  pongTimeoutMs?: number;
  /** Time allowed for the server to acknowledge a subscribe ('subscribed' or an error for its id). */
  ackTimeoutMs?: number;
  /** Subscribe messages sent for one query on one socket before the query fails (1 = no retry). */
  maxSubscribeAttempts?: number;
  /** Client-side budget for subscribe/unsubscribe messages (token bucket). */
  sendBudget?: SendBudget;
}

export interface SendBudget {
  /** Messages that may be sent at once. */
  capacity: number;
  /** Messages added to the budget per second. */
  refillPerSecond: number;
}

/**
 * Kept below the server's documented limit (bursts of 20, then 5 messages/s; ws-server
 * docs/PROTOCOL.md), leaving room for the occasional liveness ping, which bypasses the budget.
 */
export const DEFAULT_SEND_BUDGET: Readonly<SendBudget> = Object.freeze({ capacity: 16, refillPerSecond: 4 });

interface ActiveStream {
  id: string;
  request: StreamRequest;
  subscriber: Subscriber<StreamEvent>;
  /** True once a subscribe message has been sent on some socket (used for resume semantics). */
  everSubscribed: boolean;
  /** True when a subscribe was sent on the current socket. */
  sentOnCurrentSocket: boolean;
  /** Subscribe messages sent on the current socket. */
  attempts: number;
  /** True once a subscribe for this id was re-sent on the current socket. */
  retried: boolean;
  /** Pending while a sent subscribe waits for its acknowledgement. */
  ackTimer: ReturnType<typeof setTimeout> | null;
}

type OutboxItem = { kind: 'subscribe'; id: string } | { kind: 'unsubscribe'; id: string };

const OPEN = 1;

export class MobilityConnection {
  readonly status$: BehaviorSubject<ConnectionStatus>;
  private readonly options: Required<ConnectionOptions>;
  private socket: SocketLike | null = null;
  private readonly streams = new Map<string, ActiveStream>();
  private streamCounter = 0;
  private pingCounter = 0;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private livenessTimer: ReturnType<typeof setInterval> | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  /** Subscribe/unsubscribe messages waiting for send budget on the current socket. */
  private outbox: OutboxItem[] = [];
  private tokens = 0;
  private tokensUpdatedAt = 0;
  private lastMessageAt = 0;
  private pendingPing: { nonce: string; sentAt: number } | null = null;
  private disposed = false;

  constructor(options: ConnectionOptions) {
    this.options = {
      createSocket: (url: string) => new WebSocket(url) as unknown as SocketLike,
      now: () => Date.now(),
      random: Math.random,
      idleCloseMs: 10_000,
      livenessIntervalMs: 15_000,
      pongTimeoutMs: 5_000,
      ackTimeoutMs: 5_000,
      maxSubscribeAttempts: 3,
      sendBudget: DEFAULT_SEND_BUDGET,
      ...options,
    };
    this.status$ = new BehaviorSubject<ConnectionStatus>({
      state: 'idle',
      attempt: 0,
      nextRetryAt: null,
      lastError: null,
      server: null,
      connectedAt: null,
      malformedMessages: 0,
    });
  }

  get status(): ConnectionStatus {
    return this.status$.getValue();
  }

  get endpoint(): string {
    return this.options.wsUrl;
  }

  /** Number of active streams (queries) sharing this connection. */
  get activeStreams(): number {
    return this.streams.size;
  }

  /** True after dispose(); a disposed connection accepts no new streams. */
  get isDisposed(): boolean {
    return this.disposed;
  }

  /** True while a socket object exists (open or opening). */
  get hasSocket(): boolean {
    return this.socket !== null;
  }

  /** True while any timer is pending (used by tests to verify cleanup). */
  get hasPendingTimers(): boolean {
    return (
      this.connectTimer !== null ||
      this.retryTimer !== null ||
      this.idleTimer !== null ||
      this.livenessTimer !== null ||
      this.flushTimer !== null ||
      [...this.streams.values()].some((active) => active.ackTimer !== null)
    );
  }

  /** Subscribe/unsubscribe messages waiting for send budget (used by tests). */
  get queuedMessages(): number {
    return this.outbox.length;
  }

  stream(request: StreamRequest): Observable<StreamEvent> {
    return new Observable<StreamEvent>((subscriber) => {
      if (this.disposed) {
        subscriber.error(new Error('Connection has been disposed'));
        return undefined;
      }
      const id = `q${++this.streamCounter}`;
      const active: ActiveStream = {
        id,
        request,
        subscriber,
        everSubscribed: false,
        sentOnCurrentSocket: false,
        attempts: 0,
        retried: false,
        ackTimer: null,
      };
      this.streams.set(id, active);
      this.clearIdleTimer();
      subscriber.next({ type: 'status', status: this.status });

      const state = this.status.state;
      if (state === 'connected') {
        this.enqueue({ kind: 'subscribe', id });
      } else if (state === 'idle' || state === 'failed') {
        // A new query after a permanent failure is an explicit retry.
        this.updateStatus({ attempt: 0, nextRetryAt: null });
        this.connect();
      }

      return () => this.removeStream(id);
    });
  }

  /** Closes the socket, cancels every timer and completes all streams. */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.resetSending();
    for (const active of [...this.streams.values()]) {
      active.subscriber.complete();
    }
    this.streams.clear();
    this.clearRetryTimer();
    this.clearIdleTimer();
    this.closeSocket(1000, 'Data source disposed');
    this.updateStatus({ state: 'idle', nextRetryAt: null });
  }

  // ---- Stream bookkeeping -----------------------------------------------------------------------

  private removeStream(id: string): void {
    const active = this.streams.get(id);
    if (active === undefined) {
      return;
    }
    this.streams.delete(id);
    this.clearAckTimer(active);
    // A subscribe still waiting for send budget is simply withdrawn.
    this.outbox = this.outbox.filter((item) => !(item.kind === 'subscribe' && item.id === id));
    if (active.request.mode === 'live' && active.sentOnCurrentSocket && this.isOpen()) {
      this.enqueue({ kind: 'unsubscribe', id });
    }
    if (this.streams.size === 0) {
      if (this.retryTimer !== null) {
        // Nobody needs the connection any more: stop retrying.
        this.clearRetryTimer();
        this.updateStatus({ state: 'idle', nextRetryAt: null });
      }
      this.scheduleIdleClose();
    }
  }

  private sendSubscribe(active: ActiveStream): void {
    const isResume = active.everSubscribed;
    active.everSubscribed = true;
    active.sentOnCurrentSocket = true;
    active.attempts++;
    this.send(
      subscribeMessage({
        id: active.id,
        mode: active.request.mode,
        districts: active.request.districts,
        intervalMs: active.request.mode === 'live' ? active.request.intervalMs : undefined,
        history: active.request.history(isResume),
      })
    );
    this.clearAckTimer(active);
    active.ackTimer = setTimeout(() => this.handleAckTimeout(active), this.options.ackTimeoutMs);
  }

  /** The server did not answer a subscribe in time: re-send it, or fail the query after the last attempt. */
  private handleAckTimeout(active: ActiveStream): void {
    active.ackTimer = null;
    if (this.streams.get(active.id) !== active || !this.isOpen()) {
      return; // Cancelled, or the socket is gone (reconnecting re-subscribes every query).
    }
    if (active.attempts < this.options.maxSubscribeAttempts) {
      // Re-sending the same id is safe: a subscribe the server dropped (rate limit) is unknown to it, and
      // one it did process is answered with DUPLICATE_SUBSCRIPTION, which is treated as acknowledged.
      active.retried = true;
      this.enqueue({ kind: 'subscribe', id: active.id });
      return;
    }
    const seconds = this.options.ackTimeoutMs / 1000;
    const lastError = this.status.lastError === null ? '' : ` Last server message: ${this.status.lastError}`;
    this.forward(active.id, {
      type: 'failed',
      message:
        `The server did not acknowledge the query after ${active.attempts} attempt${active.attempts === 1 ? '' : 's'} ` +
        `(${seconds}s each); it may be overloaded or limiting this connection. Refresh to try again.${lastError}`,
    });
  }

  private clearAckTimer(active: ActiveStream): void {
    if (active.ackTimer !== null) {
      clearTimeout(active.ackTimer);
      active.ackTimer = null;
    }
  }

  // ---- Paced sending (stays below the server's message rate limit) ------------------------------

  private enqueue(item: OutboxItem): void {
    if (
      item.kind === 'subscribe' &&
      this.outbox.some((queued) => queued.kind === 'subscribe' && queued.id === item.id)
    ) {
      return; // At most one queued subscribe per query.
    }
    this.outbox.push(item);
    this.flush();
  }

  private flush(): void {
    if (!this.isOpen()) {
      return;
    }
    const { capacity, refillPerSecond } = this.options.sendBudget;
    const now = this.options.now();
    this.tokens = Math.min(capacity, this.tokens + (Math.max(0, now - this.tokensUpdatedAt) * refillPerSecond) / 1000);
    this.tokensUpdatedAt = now;

    while (this.outbox.length > 0 && this.tokens >= 1) {
      const item = this.outbox.shift()!;
      if (item.kind === 'unsubscribe') {
        this.tokens -= 1;
        this.send(unsubscribeMessage(item.id));
        continue;
      }
      const active = this.streams.get(item.id);
      if (active !== undefined) {
        this.tokens -= 1;
        this.sendSubscribe(active);
      }
    }
    if (this.outbox.length > 0 && this.flushTimer === null) {
      const waitMs = Math.max(1, Math.ceil(((1 - this.tokens) * 1000) / refillPerSecond));
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        this.flush();
      }, waitMs);
    }
  }

  /** Forgets queued messages and acknowledgement timers; they belong to the socket being dropped. */
  private resetSending(): void {
    this.outbox = [];
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    for (const active of this.streams.values()) {
      this.clearAckTimer(active);
    }
  }

  private scheduleIdleClose(): void {
    this.clearIdleTimer();
    if (this.socket === null) {
      return;
    }
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.streams.size === 0 && this.outbox.length > 0) {
        this.scheduleIdleClose(); // Let queued unsubscribes go out first.
        return;
      }
      if (this.streams.size === 0) {
        this.closeSocket(1000, 'Idle');
        this.updateStatus({ state: 'idle', nextRetryAt: null });
      }
    }, this.options.idleCloseMs);
  }

  // ---- Socket lifecycle ---------------------------------------------------------------------------

  private connect(): void {
    this.clearRetryTimer();
    this.closeSocket(1000, 'Reconnecting');
    this.updateStatus({ state: this.status.attempt > 0 ? 'reconnecting' : 'connecting', nextRetryAt: null });

    let socket: SocketLike;
    try {
      socket = this.options.createSocket(this.options.wsUrl);
    } catch (error) {
      this.handleFailure(`Cannot open WebSocket: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    this.socket = socket;
    for (const active of this.streams.values()) {
      active.sentOnCurrentSocket = false;
      active.attempts = 0;
      active.retried = false;
    }

    this.connectTimer = setTimeout(() => {
      this.connectTimer = null;
      if (this.socket === socket) {
        this.closeSocket(4000, 'Connect timeout');
        this.handleFailure(
          `No response from ${this.options.wsUrl} within ${this.options.connectTimeoutMs / 1000}s (server hello not received).`
        );
      }
    }, this.options.connectTimeoutMs);

    socket.onmessage = (event) => {
      if (this.socket === socket) {
        this.handleMessage(event.data);
      }
    };
    socket.onclose = (event) => {
      if (this.socket === socket) {
        this.detachSocket();
        this.handleFailure(describeClose(event.code, event.reason, this.status.server !== null, this.options.wsUrl));
      }
    };
    socket.onerror = () => {
      // The browser always follows an error with a close event, which carries the useful information.
    };
  }

  private handleMessage(raw: unknown): void {
    this.lastMessageAt = this.options.now();
    const parsed = parseServerMessage(raw, this.options.now());
    if (!parsed.ok) {
      this.updateStatus({ malformedMessages: this.status.malformedMessages + 1 });
      return;
    }
    const message = parsed.message;

    if (message.type === 'hello') {
      this.handleHello(message.hello);
      return;
    }
    if (this.status.state !== 'connected') {
      return; // Nothing but hello is expected before the handshake completes.
    }

    switch (message.type) {
      case 'pong':
        if (this.pendingPing?.nonce === message.nonce) {
          this.pendingPing = null;
        }
        return;
      case 'subscribed':
        this.acknowledge(message.subscriptionId);
        this.forward(message.subscriptionId, { type: 'subscribed' });
        return;
      case 'unsubscribed':
        return;
      case 'history':
        this.acknowledge(message.subscriptionId);
        this.forward(message.subscriptionId, {
          type: 'history',
          observations: message.observations,
          rejected: message.rejected,
          truncated: message.truncated,
          available: message.available,
        });
        return;
      case 'observations':
        this.acknowledge(message.subscriptionId);
        this.forward(message.subscriptionId, {
          type: 'observations',
          observations: message.observations,
          rejected: message.rejected,
        });
        return;
      case 'error':
        if (message.subscriptionId !== undefined && this.streams.has(message.subscriptionId)) {
          const active = this.streams.get(message.subscriptionId)!;
          this.acknowledge(active.id);
          if (message.code === 'DUPLICATE_SUBSCRIPTION' && active.retried) {
            return; // A re-sent subscribe the server already had: the subscription exists and is working.
          }
          this.forward(message.subscriptionId, { type: 'server-error', code: message.code, message: message.message });
        } else {
          this.updateStatus({ lastError: `${message.code}: ${message.message}` });
        }
        return;
    }
  }

  private handleHello(hello: ServerHello): void {
    if (this.status.state === 'connected') {
      return;
    }
    this.clearConnectTimer();
    if (!isSupportedProtocol(hello)) {
      this.closeSocket(1000, 'Unsupported protocol');
      this.failPermanently(`Unsupported server protocol "${hello.protocol}"; this plugin requires urban-mobility.v1.`);
      return;
    }
    this.updateStatus({
      state: 'connected',
      attempt: 0,
      nextRetryAt: null,
      lastError: null,
      server: hello,
      connectedAt: this.options.now(),
    });
    this.startLiveness();
    // The server's rate limit is per connection, so a new socket starts with a full budget.
    this.tokens = this.options.sendBudget.capacity;
    this.tokensUpdatedAt = this.options.now();
    for (const active of this.streams.values()) {
      this.enqueue({ kind: 'subscribe', id: active.id });
    }
    if (this.streams.size === 0) {
      this.scheduleIdleClose();
    }
  }

  private handleFailure(message: string): void {
    this.clearConnectTimer();
    this.stopLiveness();
    if (this.disposed) {
      return;
    }
    if (this.streams.size === 0) {
      this.updateStatus({ state: 'idle', lastError: message, nextRetryAt: null });
      return;
    }
    if (!this.options.autoReconnect) {
      this.failPermanently(`${message} Automatic reconnection is disabled.`);
      return;
    }
    const attempt = this.status.attempt + 1;
    const max = this.options.maxReconnectAttempts;
    if (max > 0 && attempt > max) {
      this.failPermanently(`${message} Gave up after ${max} reconnect attempt${max === 1 ? '' : 's'}.`);
      return;
    }
    const delay = backoffDelay(
      attempt,
      { ...DEFAULT_BACKOFF, maxMs: this.options.maxReconnectDelayMs },
      this.options.random
    );
    this.updateStatus({ state: 'reconnecting', attempt, lastError: message, nextRetryAt: this.options.now() + delay });
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.streams.size > 0) {
        this.connect();
      }
    }, delay);
  }

  private failPermanently(message: string): void {
    this.clearRetryTimer();
    this.updateStatus({ state: 'failed', lastError: message, nextRetryAt: null });
  }

  // ---- Liveness (application-level ping) --------------------------------------------------------

  private startLiveness(): void {
    this.stopLiveness();
    this.pendingPing = null;
    this.lastMessageAt = this.options.now();
    const tick = Math.max(250, Math.floor(Math.min(this.options.livenessIntervalMs, this.options.pongTimeoutMs) / 2));
    this.livenessTimer = setInterval(() => this.checkLiveness(), tick);
  }

  private checkLiveness(): void {
    const now = this.options.now();
    if (this.pendingPing !== null) {
      if (now - this.pendingPing.sentAt >= this.options.pongTimeoutMs) {
        this.pendingPing = null;
        this.closeSocket(4001, 'Ping timeout');
        this.handleFailure(
          `Server at ${this.options.wsUrl} stopped responding (no pong within ${this.options.pongTimeoutMs / 1000}s).`
        );
      }
      return;
    }
    if (now - this.lastMessageAt >= this.options.livenessIntervalMs && this.isOpen()) {
      const nonce = `p${++this.pingCounter}`;
      this.pendingPing = { nonce, sentAt: now };
      this.send(pingMessage(nonce));
    }
  }

  private stopLiveness(): void {
    if (this.livenessTimer !== null) {
      clearInterval(this.livenessTimer);
      this.livenessTimer = null;
    }
    this.pendingPing = null;
  }

  // ---- Helpers ----------------------------------------------------------------------------------

  /** Any answer for a subscription id proves the server has seen its subscribe. */
  private acknowledge(id: string): void {
    const active = this.streams.get(id);
    if (active !== undefined) {
      this.clearAckTimer(active);
      if (this.outbox.length > 0) {
        // A late acknowledgement makes a queued re-send unnecessary.
        this.outbox = this.outbox.filter((item) => !(item.kind === 'subscribe' && item.id === id));
      }
    }
  }

  private forward(id: string, event: StreamEvent): void {
    this.streams.get(id)?.subscriber.next(event);
  }

  private updateStatus(patch: Partial<ConnectionStatus>): void {
    const next = { ...this.status, ...patch };
    this.status$.next(next);
    const stateChanged = patch.state !== undefined || patch.nextRetryAt !== undefined || patch.lastError !== undefined;
    if (stateChanged) {
      for (const active of [...this.streams.values()]) {
        active.subscriber.next({ type: 'status', status: next });
      }
    }
  }

  private isOpen(): boolean {
    return this.socket !== null && this.socket.readyState === OPEN && this.status.state === 'connected';
  }

  private send(text: string): void {
    if (this.socket !== null && this.socket.readyState === OPEN) {
      try {
        this.socket.send(text);
      } catch {
        // A failing send is followed by a close event, which triggers reconnection.
      }
    }
  }

  private closeSocket(code: number, reason: string): void {
    const socket = this.socket;
    this.detachSocket();
    if (socket !== null) {
      try {
        socket.close(code, reason);
      } catch {
        // Closing an already closed socket is harmless.
      }
    }
  }

  /** Forgets the current socket and silences its handlers (no further events are processed). */
  private detachSocket(): void {
    const socket = this.socket;
    this.socket = null;
    this.clearConnectTimer();
    this.stopLiveness();
    this.resetSending();
    if (socket !== null) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onclose = null;
      socket.onerror = null;
    }
    if (this.status.state === 'connected') {
      this.updateStatus({ server: this.status.server, connectedAt: null });
    }
  }

  private clearConnectTimer(): void {
    if (this.connectTimer !== null) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }
}

/** Human-readable explanation of a WebSocket close event. */
export function describeClose(code: number, reason: string, wasConnected: boolean, url: string): string {
  const suffix = reason ? ` (${reason})` : '';
  switch (code) {
    case 1000:
      return `The server closed the connection${suffix}.`;
    case 1001:
      return `The server is shutting down or restarting${suffix}.`;
    case 1008:
      return `The server rejected the connection by policy${suffix}.`;
    case 1009:
      return `The server closed the connection: message too large${suffix}.`;
    case 1011:
      return `The server reported an internal error${suffix}.`;
    case 1013:
      return `The server is overloaded; try again later${suffix}.`;
    default:
      return wasConnected
        ? `Connection to ${url} was lost (code ${code}).`
        : `Cannot connect to ${url}. Check that the WebSocket server is running, the endpoint is correct and this Grafana origin is allowed (code ${code}).`;
  }
}
