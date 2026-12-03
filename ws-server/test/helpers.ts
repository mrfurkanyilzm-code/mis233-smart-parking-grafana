/**
 * Shared helpers for integration tests: real servers on ephemeral ports and real WebSocket clients.
 */
import WebSocket from 'ws';

import { DEFAULT_CONFIG, type ServerConfig } from '../src/config.ts';
import { silentLogger } from '../src/logger.ts';
import type { ServerMessage } from '../src/protocol/messages.ts';
import { createMobilityServer, type MobilityServer, type ServerAddress } from '../src/server/app.ts';

export const GRAFANA_ORIGIN = 'http://localhost:3000';

export interface TestServer {
  server: MobilityServer;
  address: ServerAddress;
  config: ServerConfig;
}

export async function startTestServer(overrides: Partial<ServerConfig> = {}): Promise<TestServer> {
  const config: ServerConfig = { ...DEFAULT_CONFIG, port: 0, historyMinutes: 30, ...overrides };
  const server = createMobilityServer(config, { logger: silentLogger });
  const address = await server.start();
  return { server, address, config };
}

export interface CloseEvent {
  code: number;
  reason: string;
}

export interface ConnectOptions {
  /** Origin header; null sends none. Default: the local Grafana origin. */
  origin?: string | null;
  /** Automatically answer protocol pings (default true). */
  autoPong?: boolean;
  path?: string;
}

/** A WebSocket client that records every received message. */
export class TestClient {
  readonly ws: WebSocket;
  readonly messages: ServerMessage[] = [];
  readonly closed: Promise<CloseEvent>;
  private listeners: Array<() => void> = [];

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on('message', (data) => {
      this.messages.push(JSON.parse(data.toString()) as ServerMessage);
      for (const listener of this.listeners) {
        listener();
      }
    });
    this.closed = new Promise((resolve) => {
      ws.on('close', (code, reason) => resolve({ code, reason: reason.toString() }));
    });
  }

  static connect(url: string, options: ConnectOptions = {}): Promise<TestClient> {
    const origin = options.origin === undefined ? GRAFANA_ORIGIN : options.origin;
    const ws = new WebSocket(url, {
      ...(origin === null ? {} : { origin }),
      autoPong: options.autoPong ?? true,
    });
    const client = new TestClient(ws);
    return new Promise((resolve, reject) => {
      ws.once('open', () => resolve(client));
      ws.once('error', reject);
    });
  }

  send(message: unknown): void {
    this.ws.send(JSON.stringify(message));
  }

  sendRaw(text: string | Buffer): void {
    this.ws.send(text);
  }

  /** All received messages of one type (optionally for one subscription). */
  ofType<T extends ServerMessage['type']>(type: T, subscriptionId?: string): Array<Extract<ServerMessage, { type: T }>> {
    return this.messages.filter(
      (m): m is Extract<ServerMessage, { type: T }> =>
        m.type === type && (subscriptionId === undefined || ('subscriptionId' in m && m.subscriptionId === subscriptionId))
    );
  }

  /** Resolves with the first message (already received or future) that satisfies the predicate. */
  waitFor<T extends ServerMessage = ServerMessage>(
    predicate: (message: ServerMessage) => boolean,
    timeoutMs = 3000
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const check = (): boolean => {
        const found = this.messages.find(predicate);
        if (found !== undefined) {
          cleanup();
          resolve(found as T);
          return true;
        }
        return false;
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`Timed out after ${timeoutMs} ms waiting for a message`));
      }, timeoutMs);
      const cleanup = (): void => {
        clearTimeout(timer);
        this.listeners = this.listeners.filter((l) => l !== onMessage);
      };
      const onMessage = (): void => {
        check();
      };
      if (!check()) {
        this.listeners.push(onMessage);
      }
    });
  }

  /** Waits until `count` messages match the predicate. */
  async waitForCount(predicate: (message: ServerMessage) => boolean, count: number, timeoutMs = 5000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (this.messages.filter(predicate).length < count) {
      if (Date.now() > deadline) {
        throw new Error(`Timed out waiting for ${count} matching messages`);
      }
      await delay(25);
    }
  }

  async close(): Promise<CloseEvent> {
    if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
      this.ws.close(1000, 'test done');
    }
    return this.closed;
  }
}

/** Attempts a WebSocket upgrade and resolves with the HTTP status the server rejected it with. */
export function rejectedUpgradeStatus(url: string, origin: string | null): Promise<number> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, origin === null ? {} : { origin });
    ws.once('unexpected-response', (_req, res) => {
      resolve(res.statusCode ?? 0);
      res.resume();
      ws.terminate();
    });
    ws.once('open', () => {
      ws.terminate();
      reject(new Error('Upgrade unexpectedly succeeded'));
    });
    ws.once('error', () => undefined);
  });
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Polls until the condition holds or the timeout elapses. */
export async function eventually(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error('Condition not met in time');
    }
    await delay(20);
  }
}
