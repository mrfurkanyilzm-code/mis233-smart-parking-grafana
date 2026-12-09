/**
 * Audit finding F2: every subscribe is paced below the server's rate limit and must be acknowledged
 * in bounded time; otherwise it is re-sent a bounded number of times and the query then fails.
 *
 * @jest-environment node
 */
import { LoadingState } from '@grafana/data';
import type { Subscription } from 'rxjs';

import { DataSource } from '../datasource';
import { delay, eventually, FakeMobilityServer } from '../test-utils/fakeServer';
import { instanceSettings, queryRequest, ResponseRecorder } from '../test-utils/requests';
import { MobilityConnection, type ConnectionOptions, type StreamEvent, type StreamRequest } from './MobilityConnection';

jest.setTimeout(20_000);

const servers: FakeMobilityServer[] = [];
const connections: MobilityConnection[] = [];
const cleanups: Array<() => void> = [];

afterEach(async () => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  connections.splice(0).forEach((c) => c.dispose());
  await Promise.all(servers.splice(0).map((s) => s.stop()));
});

async function startServer(options?: Parameters<typeof FakeMobilityServer.start>[0]) {
  const server = await FakeMobilityServer.start(options);
  servers.push(server);
  return server;
}

function connect(url: string, overrides: Partial<ConnectionOptions> = {}) {
  const connection = new MobilityConnection({
    wsUrl: url,
    connectTimeoutMs: 1000,
    autoReconnect: true,
    maxReconnectDelayMs: 1000,
    maxReconnectAttempts: 0,
    idleCloseMs: 100,
    ackTimeoutMs: 300,
    maxSubscribeAttempts: 3,
    ...overrides,
  });
  connections.push(connection);
  return connection;
}

const liveRequest = (overrides: Partial<StreamRequest> = {}): StreamRequest => ({
  mode: 'live',
  districts: 'all',
  intervalMs: 1000,
  history: () => ({ fromMs: Date.now() - 5 * 60_000, toMs: Date.now(), maxRows: 2000 }),
  ...overrides,
});

class EventLog {
  readonly events: StreamEvent[] = [];
  completed = false;
  readonly subscription: Subscription;
  constructor(connection: MobilityConnection, request: StreamRequest) {
    this.subscription = connection.stream(request).subscribe({
      next: (event) => this.events.push(event),
      complete: () => (this.completed = true),
    });
    cleanups.push(() => this.subscription.unsubscribe());
  }
  of<T extends StreamEvent['type']>(type: T): Array<Extract<StreamEvent, { type: T }>> {
    return this.events.filter((e): e is Extract<StreamEvent, { type: T }> => e.type === type);
  }
}

describe('subscription acknowledgement', () => {
  it('does not re-send a subscribe that is acknowledged before the timeout', async () => {
    const server = await startServer();
    const connection = connect(server.url);
    const log = new EventLog(connection, liveRequest());
    await eventually(() => log.of('history').length, 3000, 'history');
    await delay(1000); // more than three acknowledgement timeouts
    expect(server.subscribes()).toHaveLength(1);
    expect(log.of('failed')).toHaveLength(0);
    log.subscription.unsubscribe();
    await eventually(() => !connection.hasSocket, 2000, 'idle close');
    expect(connection.hasPendingTimers).toBe(false);
  });

  it('re-sends an unacknowledged subscribe (same id) and recovers when the retry is answered', async () => {
    let seen = 0;
    // The first subscribe is lost, as when the server's rate limit drops it.
    const server = await startServer({ onSubscribe: () => (++seen === 1 ? false : undefined) });
    const connection = connect(server.url);
    const log = new EventLog(connection, liveRequest());
    await eventually(() => log.of('history').length, 3000, 'history after retry');
    const ids = server.subscribes().map((m) => m.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(1);
    expect(log.of('subscribed')).toHaveLength(1);
    expect(log.of('failed')).toHaveLength(0);
    expect(log.completed).toBe(false);
  });

  it('fails the query after the last attempt instead of waiting forever, and keeps other queries working', async () => {
    const server = await startServer({ onSubscribe: (message) => (message.intervalMs === 5000 ? false : undefined) });
    const connection = connect(server.url);
    const good = new EventLog(connection, liveRequest());
    const lost = new EventLog(connection, liveRequest({ intervalMs: 5000 }));
    const started = Date.now();
    await eventually(() => lost.of('failed').length, 3000, 'failed event');
    // 3 attempts × 300 ms, plus scheduling slack.
    expect(Date.now() - started).toBeLessThan(2500);
    expect(lost.of('failed')[0]!.message).toMatch(/did not acknowledge the query after 3 attempts/);
    expect(server.subscribes().filter((m) => m.intervalMs === 5000)).toHaveLength(3);
    // No further attempts after exhaustion.
    await delay(1000);
    expect(server.subscribes().filter((m) => m.intervalMs === 5000)).toHaveLength(3);
    expect(good.of('history')).toHaveLength(1);
    expect(good.of('failed')).toHaveLength(0);
    expect(connection.status.state).toBe('connected');
  });

  it('clears the acknowledgement timer when the query is cancelled before the timeout', async () => {
    const server = await startServer({ onSubscribe: () => false });
    const connection = connect(server.url, { ackTimeoutMs: 500 });
    const log = new EventLog(connection, liveRequest());
    await eventually(() => server.subscribes().length === 1, 2000, 'subscribe sent');
    log.subscription.unsubscribe();
    await delay(800);
    expect(server.subscribes()).toHaveLength(1); // no retry for a cancelled query
    expect(log.of('failed')).toHaveLength(0);
    await eventually(() => !connection.hasSocket, 2000, 'idle close');
    expect(connection.hasPendingTimers).toBe(false);
  });

  it('a connection lost while waiting for an acknowledgement re-subscribes once after reconnecting', async () => {
    let swallow = true;
    const server = await startServer({ onSubscribe: () => (swallow ? false : undefined) });
    const connection = connect(server.url, { ackTimeoutMs: 600 });
    const log = new EventLog(connection, liveRequest());
    await eventually(() => server.subscribes().length === 1, 2000, 'first subscribe');
    swallow = false;
    for (const socket of server.sockets) {
      socket.terminate();
    }
    await eventually(() => log.of('history').length, 5000, 'history after reconnect');
    expect(server.connectionCount).toBe(2);
    expect(server.subscribes()).toHaveLength(2); // one per socket, no retry on the dead socket
    expect(log.of('failed')).toHaveLength(0);
    expect(connection.status.state).toBe('connected');
  });

  it('treats DUPLICATE_SUBSCRIPTION for a re-sent subscribe as acknowledged (no duplicate subscription, no error)', async () => {
    let seen = 0;
    const server = await startServer({
      onSubscribe: (message, socket, srv) => {
        seen++;
        if (seen === 1) {
          // Processed, but answered only after the acknowledgement timeout (slow server).
          setTimeout(() => {
            srv.send(socket, {
              v: 1,
              type: 'subscribed',
              subscriptionId: message.id,
              mode: 'live',
              districts: 'all',
              intervalMs: 1000,
            });
          }, 450);
          return false;
        }
        srv.send(socket, {
          v: 1,
          type: 'error',
          code: 'DUPLICATE_SUBSCRIPTION',
          message: 'exists',
          subscriptionId: message.id,
        });
        return false;
      },
    });
    const connection = connect(server.url);
    const log = new EventLog(connection, liveRequest());
    await eventually(() => seen === 2, 2000, 'retry');
    await delay(500);
    expect(log.of('server-error')).toHaveLength(0);
    expect(log.of('failed')).toHaveLength(0);
    expect(log.of('subscribed')).toHaveLength(1);
    expect(log.completed).toBe(false);
  });
});

describe('paced sending', () => {
  it('never sends more subscribes at once than the send budget and delivers every query', async () => {
    const server = await startServer();
    const connection = connect(server.url, { sendBudget: { capacity: 3, refillPerSecond: 10 }, ackTimeoutMs: 2000 });
    const logs = Array.from({ length: 8 }, () => new EventLog(connection, liveRequest()));
    await eventually(() => server.subscribes().length >= 1, 2000, 'first subscribes');
    await delay(30);
    expect(server.subscribes().length).toBeLessThanOrEqual(4);
    await eventually(() => logs.every((log) => log.of('history').length === 1), 4000, 'all histories');
    expect(server.subscribes()).toHaveLength(8);
    expect(connection.queuedMessages).toBe(0);
  });

  it('withdraws a queued subscribe when its query is replaced before it was sent', async () => {
    const server = await startServer();
    const connection = connect(server.url, { sendBudget: { capacity: 1, refillPerSecond: 2 }, ackTimeoutMs: 2000 });
    const first = new EventLog(connection, liveRequest());
    await eventually(() => first.of('history').length, 3000, 'first history');
    // Rapid edits: each query is replaced before the budget allows its subscribe.
    const replaced = Array.from({ length: 5 }, () => new EventLog(connection, liveRequest()));
    replaced.forEach((log) => log.subscription.unsubscribe());
    const final = new EventLog(connection, liveRequest());
    await eventually(() => final.of('history').length, 4000, 'final history');
    // The replaced queries never reached the server, so they need no unsubscribe either.
    expect(server.subscribes().map((m) => m.id)).toEqual(['q1', 'q7']);
    expect(server.received.filter((m) => m.type === 'unsubscribe')).toHaveLength(0);
    expect(connection.activeStreams).toBe(2);
  });
});

describe('DataSource: an unacknowledged query ends with LoadingState.Error', () => {
  it('reports the failure as a query error and completes', async () => {
    const server = await startServer({ onSubscribe: () => false });
    const ds = new DataSource(instanceSettings({ wsUrl: server.url, connectTimeoutMs: 1000 }), {
      timing: { ackTimeoutMs: 200, maxSubscribeAttempts: 2 },
    });
    cleanups.push(() => ds.getConnection()?.dispose());
    const recorder = new ResponseRecorder(
      ds.query(queryRequest([{ refId: 'A', mode: 'snapshot' }], { fromMs: Date.now() - 600_000, toMs: Date.now() }))
    );
    cleanups.push(() => recorder.subscription.unsubscribe());
    await eventually(() => recorder.completed, 3000, 'completion');
    expect(recorder.last!.state).toBe(LoadingState.Error);
    expect(recorder.last!.errors?.[0]?.message).toMatch(/did not acknowledge the query after 2 attempts/);
    expect(server.subscribes()).toHaveLength(2);
  });
});
