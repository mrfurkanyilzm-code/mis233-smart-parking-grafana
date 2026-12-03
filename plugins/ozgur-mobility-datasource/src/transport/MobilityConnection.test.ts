/**
 * @jest-environment node
 */
import type { Subscription } from 'rxjs';

import { delay, eventually, FakeMobilityServer, freePort, observationsAt } from '../test-utils/fakeServer';
import { MobilityConnection, type ConnectionOptions, type StreamEvent, type StreamRequest } from './MobilityConnection';
import { probeServer } from './probe';

jest.setTimeout(20_000);

const servers: FakeMobilityServer[] = [];
const connections: MobilityConnection[] = [];

afterEach(async () => {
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
  errored = false;
  readonly subscription: Subscription;
  constructor(connection: MobilityConnection, request: StreamRequest) {
    this.subscription = connection.stream(request).subscribe({
      next: (event) => this.events.push(event),
      complete: () => (this.completed = true),
      error: () => (this.errored = true),
    });
  }
  of<T extends StreamEvent['type']>(type: T): Array<Extract<StreamEvent, { type: T }>> {
    return this.events.filter((e): e is Extract<StreamEvent, { type: T }> => e.type === type);
  }
}

describe('MobilityConnection', () => {
  it('connects lazily, subscribes with history and forwards history and live observations', async () => {
    const server = await startServer();
    const connection = connect(server.url);
    expect(connection.hasSocket).toBe(false);

    const log = new EventLog(connection, liveRequest());
    await eventually(() => log.of('history').length === 1, 4000, 'history');
    expect(connection.status.state).toBe('connected');
    expect(connection.status.server?.serverVersion).toBe('0.0.0-test');

    const [subscribe] = server.subscribes();
    expect(subscribe).toMatchObject({ v: 1, type: 'subscribe', mode: 'live', districts: 'all', intervalMs: 1000 });
    expect(subscribe!.history).toMatchObject({ maxRows: 2000 });
    expect(log.of('history')[0]!.observations.length).toBeGreaterThan(0);

    server.pushObservations(subscribe!.id!, observationsAt(Date.now()));
    await eventually(() => log.of('observations').length === 1, 2000, 'observations');
    expect(log.of('observations')[0]!.observations).toHaveLength(8);
  });

  it('multiplexes several queries over one socket and unsubscribes on teardown', async () => {
    const server = await startServer();
    const connection = connect(server.url);
    const a = new EventLog(connection, liveRequest({ districts: ['Levent'] }));
    const b = new EventLog(connection, liveRequest({ districts: ['Kadıköy'], intervalMs: 5000 }));
    await eventually(() => a.of('history').length && b.of('history').length, 4000, 'both histories');
    expect(server.connectionCount).toBe(1);
    expect(connection.activeStreams).toBe(2);

    const [subA, subB] = server.subscribes();
    server.pushObservations(subA!.id!, observationsAt(Date.now(), ['Levent']));
    await eventually(() => a.of('observations').length === 1, 2000, 'A observations');
    expect(b.of('observations')).toHaveLength(0);

    a.subscription.unsubscribe();
    await eventually(
      () => server.received.some((m) => m.type === 'unsubscribe' && m.id === subA!.id),
      2000,
      'unsubscribe A'
    );
    expect(connection.hasSocket).toBe(true);

    b.subscription.unsubscribe();
    await eventually(
      () => server.received.some((m) => m.type === 'unsubscribe' && m.id === subB!.id),
      2000,
      'unsubscribe B'
    );
    // The socket stays open briefly (idleCloseMs) so query edits do not reconnect, then closes.
    await eventually(() => server.sockets.size === 0, 2000, 'idle close');
    expect(connection.hasSocket).toBe(false);
    expect(connection.hasPendingTimers).toBe(false);
    expect(connection.status.state).toBe('idle');
  });

  it('reuses the open socket when a query is replaced within the idle period', async () => {
    const server = await startServer();
    const connection = connect(server.url, { idleCloseMs: 1000 });
    const first = new EventLog(connection, liveRequest());
    await eventually(() => first.of('history').length, 4000, 'history');
    first.subscription.unsubscribe();
    const second = new EventLog(connection, liveRequest({ intervalMs: 2000 }));
    await eventually(() => second.of('history').length, 4000, 'second history');
    expect(server.connectionCount).toBe(1);
  });

  it('drops malformed messages and invalid observations, counts them, and keeps streaming', async () => {
    const server = await startServer();
    const connection = connect(server.url);
    const log = new EventLog(connection, liveRequest());
    await eventually(() => log.of('history').length, 4000, 'history');
    const id = server.subscribes()[0]!.id!;

    server.broadcast('not json');
    server.broadcast({ v: 99, type: 'observations' });
    const [valid] = observationsAt(Date.now());
    server.pushObservations(id, [valid, { ...valid, occupancy_rate: 140 }, { ...valid, lot_name: 'a|b' }]);
    await eventually(() => log.of('observations').length === 1, 2000, 'observations');

    expect(connection.status.malformedMessages).toBe(2);
    expect(log.of('observations')[0]).toMatchObject({ observations: [valid], rejected: 2 });
    expect(connection.status.state).toBe('connected');
    expect(log.completed || log.errored).toBe(false);
  });

  it('routes server errors to the matching query only', async () => {
    const server = await startServer({
      onSubscribe: (message, socket, srv) => {
        if (message.intervalMs === 2000) {
          srv.send(socket, {
            v: 1,
            type: 'error',
            code: 'INTERVAL_OUT_OF_RANGE',
            message: 'nope',
            subscriptionId: message.id,
          });
          return false;
        }
        return undefined;
      },
    });
    const connection = connect(server.url);
    const good = new EventLog(connection, liveRequest());
    const bad = new EventLog(connection, liveRequest({ intervalMs: 2000 }));
    await eventually(() => bad.of('server-error').length, 4000, 'server error');
    expect(bad.of('server-error')[0]).toEqual({ type: 'server-error', code: 'INTERVAL_OUT_OF_RANGE', message: 'nope' });
    await eventually(() => good.of('history').length, 2000, 'good history');
    expect(good.of('server-error')).toHaveLength(0);
  });

  it('reconnects after the server restarts and resumes subscriptions with a gap-fill history', async () => {
    const server = await startServer();
    const port = server.port;
    const connection = connect(server.url);
    const resumeFlags: boolean[] = [];
    const log = new EventLog(
      connection,
      liveRequest({
        history: (isResume) => {
          resumeFlags.push(isResume);
          return { fromMs: Date.now() - 60_000, toMs: Date.now(), maxRows: 500 };
        },
      })
    );
    await eventually(() => log.of('history').length === 1, 4000, 'first history');

    await server.stop();
    servers.splice(servers.indexOf(server), 1);
    await eventually(() => connection.status.state === 'reconnecting', 3000, 'reconnecting state');
    expect(connection.status.lastError).toMatch(/lost|closed|code/i);
    expect(connection.status.nextRetryAt).not.toBeNull();
    expect(log.completed || log.errored).toBe(false);

    const restarted = await startServer({ port });
    await eventually(() => log.of('history').length === 2, 8000, 'history after reconnect');
    expect(resumeFlags).toEqual([false, true]);
    expect(connection.status).toMatchObject({ state: 'connected', attempt: 0, lastError: null });
    expect(restarted.subscribes()).toHaveLength(1);
    const states = log.of('status').map((e) => e.status.state);
    expect(states).toEqual(expect.arrayContaining(['connecting', 'connected', 'reconnecting']));
    expect(log.completed || log.errored).toBe(false);
  });

  it('times out when the server never sends a hello', async () => {
    const server = await startServer({ hello: false });
    const connection = connect(server.url, { connectTimeoutMs: 300, maxReconnectAttempts: 1 });
    const log = new EventLog(connection, liveRequest());
    await eventually(() => connection.status.lastError?.includes('No response'), 3000, 'timeout error');
    await eventually(() => connection.status.state === 'failed', 4000, 'failed after retries');
    expect(connection.status.lastError).toMatch(/Gave up after 1 reconnect attempt/);
    expect(log.of('status').some((e) => e.status.state === 'failed')).toBe(true);
    expect(connection.hasPendingTimers).toBe(false);
  });

  it('fails permanently on an unsupported protocol', async () => {
    const server = await startServer({ hello: { protocol: 'urban-mobility.v2' } });
    const connection = connect(server.url);
    new EventLog(connection, liveRequest());
    await eventually(() => connection.status.state === 'failed', 3000, 'failed');
    expect(connection.status.lastError).toMatch(/Unsupported server protocol "urban-mobility.v2"/);
    expect(server.subscribes()).toHaveLength(0);
  });

  it('fails immediately when the port is closed and reconnection is disabled', async () => {
    const port = await freePort();
    const connection = connect(`ws://127.0.0.1:${port}/v1/stream`, { autoReconnect: false });
    new EventLog(connection, liveRequest());
    await eventually(() => connection.status.state === 'failed', 3000, 'failed');
    expect(connection.status.lastError).toMatch(
      /Cannot connect to ws:\/\/127\.0\.0\.1:\d+\/v1\/stream.*Automatic reconnection is disabled/
    );
  });

  it('a new query after a permanent failure retries the connection', async () => {
    const port = await freePort();
    const connection = connect(`ws://127.0.0.1:${port}/v1/stream`, { autoReconnect: false });
    const first = new EventLog(connection, liveRequest());
    await eventually(() => connection.status.state === 'failed', 3000, 'failed');
    first.subscription.unsubscribe();

    await startServer({ port });
    const second = new EventLog(connection, liveRequest());
    await eventually(() => second.of('history').length, 4000, 'history after retry');
    expect(connection.status.state).toBe('connected');
  });

  it('stops retrying when the last query is cancelled during reconnection', async () => {
    const port = await freePort();
    const connection = connect(`ws://127.0.0.1:${port}/v1/stream`, { maxReconnectDelayMs: 5000 });
    const log = new EventLog(connection, liveRequest());
    await eventually(() => connection.status.state === 'reconnecting', 3000, 'reconnecting');
    log.subscription.unsubscribe();
    expect(connection.status.state).toBe('idle');
    expect(connection.hasPendingTimers).toBe(false);
  });

  it('detects a silent server with application-level ping and reconnects', async () => {
    const server = await startServer();
    const connection = connect(server.url, { livenessIntervalMs: 300, pongTimeoutMs: 300 });
    const log = new EventLog(connection, liveRequest());
    await eventually(() => log.of('history').length, 4000, 'history');
    await eventually(() => server.received.some((m) => m.type === 'ping'), 2000, 'client ping');
    expect(connection.status.state).toBe('connected');

    // Stop answering pings: the client must give up on this socket and reconnect.
    for (const socket of server.sockets) {
      socket.removeAllListeners('message');
    }
    await eventually(() => connection.status.lastError?.includes('stopped responding'), 3000, 'ping timeout');
    await eventually(() => log.of('history').length === 2, 5000, 'resubscribed');
    expect(server.connectionCount).toBe(2);
  });

  it('dispose() completes streams, closes the socket and clears every timer', async () => {
    const server = await startServer();
    const connection = connect(server.url);
    const log = new EventLog(connection, liveRequest());
    await eventually(() => log.of('history').length, 4000, 'history');
    connection.dispose();
    expect(log.completed).toBe(true);
    expect(connection.hasSocket).toBe(false);
    expect(connection.hasPendingTimers).toBe(false);
    await eventually(() => server.sockets.size === 0, 2000, 'server side close');
    await delay(50);
    let errored = false;
    connection.stream(liveRequest()).subscribe({ error: () => (errored = true) });
    expect(errored).toBe(true);
  });
});

describe('probeServer (Save & test)', () => {
  it('succeeds only after a hello and a pong', async () => {
    const server = await startServer();
    const result = await probeServer({ url: server.url, timeoutMs: 2000 });
    expect(result).toMatchObject({ ok: true, hello: { protocol: 'urban-mobility.v1', provenance: 'simulated' } });
    expect(server.received.map((m) => m.type)).toEqual(['ping']);
    await eventually(() => server.sockets.size === 0, 2000, 'probe socket closed');
  });

  it('reports a closed port', async () => {
    const port = await freePort();
    const result = await probeServer({ url: `ws://127.0.0.1:${port}/v1/stream`, timeoutMs: 2000 });
    expect(result).toEqual({ ok: false, message: expect.stringContaining('Cannot connect to') });
  });

  it('reports a missing hello as a timeout', async () => {
    const server = await startServer({ hello: false });
    const result = await probeServer({ url: server.url, timeoutMs: 300 });
    expect(result).toEqual({ ok: false, message: expect.stringContaining('No response') });
  });

  it('reports a wrong protocol', async () => {
    const server = await startServer({ hello: { protocol: 'something-else' } });
    const result = await probeServer({ url: server.url, timeoutMs: 2000 });
    expect(result).toEqual({ ok: false, message: expect.stringContaining('Unsupported server protocol') });
  });

  it('reports a non-protocol message', async () => {
    const server = await startServer({ hello: false });
    const pending = probeServer({ url: server.url, timeoutMs: 2000 });
    await eventually(() => server.sockets.size === 1, 2000, 'probe connected');
    server.broadcast('<html>');
    expect(await pending).toEqual({ ok: false, message: expect.stringContaining('invalid message') });
  });
});
