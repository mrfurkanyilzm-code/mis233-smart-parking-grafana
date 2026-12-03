/**
 * Test-only WebSocket server that speaks urban-mobility.v1 over real sockets (dev dependency `ws`).
 * Behaviour can be overridden per test to inject faults (no hello, wrong protocol, errors, drops).
 * Not imported by plugin code, so it is never bundled.
 */
import { WebSocketServer, type WebSocket } from 'ws';
import type { AddressInfo } from 'net';

import { DISTRICTS, LOTS, PROTOCOL_ID, type Observation } from '../contract/observation';

export interface ClientMessage {
  v: number;
  type: string;
  id?: string;
  mode?: 'live' | 'snapshot';
  districts?: 'all' | string[];
  intervalMs?: number;
  history?: { fromMs: number; toMs: number; maxRows?: number } | null;
  nonce?: string;
}

export interface FakeServerOptions {
  port?: number;
  /** false: never send hello. A partial object overrides hello fields. */
  hello?: false | Record<string, unknown>;
  /** Called for each subscribe; return false to suppress the default reply. */
  onSubscribe?: (message: ClientMessage, socket: WebSocket, server: FakeMobilityServer) => boolean | void;
  /** Rows returned in history replies; defaults to one observation per facility for each minute in range (max 5 min). */
  historyRows?: (message: ClientMessage) => Observation[];
}

export class FakeMobilityServer {
  readonly received: ClientMessage[] = [];
  readonly sockets = new Set<WebSocket>();
  connectionCount = 0;
  private constructor(
    private readonly wss: WebSocketServer,
    readonly port: number,
    private readonly options: FakeServerOptions
  ) {}

  static async start(options: FakeServerOptions = {}): Promise<FakeMobilityServer> {
    const wss = new WebSocketServer({ host: '127.0.0.1', port: options.port ?? 0 });
    await new Promise<void>((resolve, reject) => {
      wss.once('listening', resolve);
      wss.once('error', reject);
    });
    const server = new FakeMobilityServer(wss, (wss.address() as AddressInfo).port, options);
    wss.on('connection', (socket) => server.accept(socket));
    return server;
  }

  get url(): string {
    return `ws://127.0.0.1:${this.port}/v1/stream`;
  }

  subscribes(): ClientMessage[] {
    return this.received.filter((m) => m.type === 'subscribe');
  }

  send(socket: WebSocket, message: unknown): void {
    socket.send(typeof message === 'string' ? message : JSON.stringify(message));
  }

  /** Sends to every open socket. */
  broadcast(message: unknown): void {
    for (const socket of this.sockets) {
      this.send(socket, message);
    }
  }

  /** Sends live observations for a subscription to every socket. */
  pushObservations(subscriptionId: string, observations: unknown[]): void {
    this.broadcast({ v: 1, type: 'observations', subscriptionId, observations });
  }

  async stop(): Promise<void> {
    for (const socket of this.sockets) {
      socket.terminate();
    }
    await new Promise<void>((resolve) => this.wss.close(() => resolve()));
  }

  private accept(socket: WebSocket): void {
    this.connectionCount++;
    this.sockets.add(socket);
    socket.on('close', () => this.sockets.delete(socket));
    if (this.options.hello !== false) {
      this.send(socket, { ...helloMessage(), ...(this.options.hello ?? {}) });
    }
    socket.on('message', (data) => {
      const message = JSON.parse(String(data)) as ClientMessage;
      this.received.push(message);
      switch (message.type) {
        case 'subscribe': {
          if (this.options.onSubscribe?.(message, socket, this) === false) {
            return;
          }
          this.send(socket, {
            v: 1,
            type: 'subscribed',
            subscriptionId: message.id,
            mode: message.mode,
            districts: message.districts,
            intervalMs: message.intervalMs ?? null,
          });
          if (message.history) {
            const rows = (this.options.historyRows ?? defaultHistory)(message);
            this.send(socket, {
              v: 1,
              type: 'history',
              subscriptionId: message.id,
              mode: message.mode,
              requested: message.history,
              available: { fromMs: Date.now() - 6 * 3_600_000, toMs: Date.now() },
              truncated: false,
              matched: rows.length,
              observations: rows,
            });
          }
          return;
        }
        case 'unsubscribe':
          this.send(socket, { v: 1, type: 'unsubscribed', subscriptionId: message.id });
          return;
        case 'ping':
          this.send(socket, { v: 1, type: 'pong', nonce: message.nonce, serverTime: Date.now() });
          return;
      }
    });
  }
}

export function helloMessage(): Record<string, unknown> {
  return {
    v: 1,
    type: 'hello',
    protocol: PROTOCOL_ID,
    serverVersion: '0.0.0-test',
    contractVersion: '1.0.0',
    provenance: 'simulated',
    districts: DISTRICTS,
    lots: LOTS,
    limits: {
      tickMs: 1000,
      allowedIntervalsMs: [1000, 2000, 5000, 10000, 30000, 60000],
      historyResolutionMs: 60000,
      historyWindowMinutes: 360,
      maxSubscriptions: 10,
      maxHistoryRows: 10000,
      maxPayloadBytes: 16384,
    },
    history: { oldestMs: Date.now() - 6 * 3_600_000, newestMs: Date.now() },
    serverTime: Date.now(),
  };
}

/** One valid observation per facility (optionally only in the given districts) at `time`. */
export function observationsAt(time: number, districts: 'all' | string[] = 'all'): Observation[] {
  return LOTS.filter((lot) => districts === 'all' || districts.includes(lot.district)).map((lot, index) => ({
    time,
    district: lot.district,
    lot_name: lot.lot_name,
    occupancy_rate: 50 + index,
    traffic_density: 40 + index,
    pm25: 30 + index,
    cruising_minutes: 5 + index / 10,
  }));
}

function defaultHistory(message: ClientMessage): Observation[] {
  const { fromMs, toMs } = message.history!;
  const rows: Observation[] = [];
  const firstMinute = Math.ceil(Math.max(fromMs, toMs - 5 * 60_000) / 60_000) * 60_000;
  for (let t = firstMinute; t <= toMs; t += 60_000) {
    rows.push(...observationsAt(t, message.districts ?? 'all'));
  }
  return rows;
}

/** Polls `predicate` until it returns a truthy value or the timeout expires. */
export async function eventually<T>(
  predicate: () => T,
  timeoutMs = 4000,
  label = 'condition'
): Promise<NonNullable<T>> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = predicate();
    if (value) {
      return value as NonNullable<T>;
    }
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for ${label}`);
    }
    await delay(20);
  }
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Returns a TCP port on 127.0.0.1 that is currently free (nothing listens on it). */
export async function freePort(): Promise<number> {
  const { createServer } = await import('net');
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });
}
