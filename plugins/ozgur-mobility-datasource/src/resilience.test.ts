/**
 * Phase F: reconnection, cleanup and memory bounds.
 *
 * @jest-environment node
 */
import { LoadingState, type DataFrame, type DataQueryResponse } from '@grafana/data';

import { observationKey } from './contract/key';
import type { Observation } from './contract/observation';
import { DataSource } from './datasource';
import type { ConnectionMeta } from './query/runQuery';
import { eventually, FakeMobilityServer, freePort, observationsAt } from './test-utils/fakeServer';
import { startRealServer, type RealServer } from './test-utils/realServer';
import { instanceSettings, queryRequest, ResponseRecorder } from './test-utils/requests';
import type { MobilityQuery } from './types';

jest.setTimeout(40_000);

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

function dataSource(wsUrl: string, idleCloseMs = 200) {
  const ds = new DataSource(instanceSettings({ wsUrl, connectTimeoutMs: 2000, maxReconnectDelayMs: 1000 }), {
    timing: { idleCloseMs },
  });
  cleanups.push(() => ds.getConnection()?.dispose());
  return ds;
}

function run(ds: DataSource, target: Partial<MobilityQuery>, rangeMs = 3_600_000) {
  const now = Date.now();
  const recorder = new ResponseRecorder(
    ds.query(queryRequest([{ refId: 'A', ...target }], { fromMs: now - rangeMs, toMs: now }))
  );
  cleanups.push(() => recorder.subscription.unsubscribe());
  return recorder;
}

const frameOf = (response: DataQueryResponse) => response.data[0] as DataFrame;
const connectionOf = (response: DataQueryResponse) => frameOf(response).meta?.custom?.connection as ConnectionMeta;
const rowsOf = (frame: DataFrame) =>
  Array.from({ length: frame.length }, (_, i) =>
    Object.fromEntries(frame.fields.map((field) => [field.name, field.values[i]]))
  ) as unknown as Observation[];

describe('reconnection against the real ws-server', () => {
  it('survives a server restart: stale while down, then resumes without duplicate or unordered rows', async () => {
    const port = await freePort();
    let server: RealServer = await startRealServer(port);
    cleanups.push(() => server.stop());

    const recorder = run(dataSource(server.url), { intervalMs: 1000 }, 10 * 60_000);
    await eventually(() => recorder.responses.length >= 3, 10_000, 'live data');
    const newestBefore = connectionOf(recorder.last!).lastObservationTime!;

    expect(await server.stop()).toBe(0);
    const stale = await eventually(() => recorder.responses.find((r) => connectionOf(r).stale), 5000, 'stale');
    expect(stale.state).toBe(LoadingState.Streaming);

    server = await startRealServer(port);
    const recovered = await eventually(
      () => {
        const last = recorder.last!;
        const meta = connectionOf(last);
        return meta.state === 'connected' && meta.lastObservationTime! > newestBefore + 2000 ? last : undefined;
      },
      15_000,
      'recovery with new live data'
    );

    const rows = rowsOf(frameOf(recovered));
    expect(new Set(rows.map(observationKey)).size).toBe(rows.length);
    const times = rows.map((r) => r.time);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(connectionOf(recovered)).toMatchObject({ state: 'connected', stale: false, reconnectAttempt: 0 });
    expect(recorder.completed).toBe(false);
    expect(recorder.error).toBeUndefined();
    expect(recorder.responses.some((r) => r.errors !== undefined)).toBe(false);
  });

  it('cleans up server-side subscriptions when queries end, and the idle socket closes', async () => {
    const port = await freePort();
    const server = await startRealServer(port);
    cleanups.push(() => server.stop());
    const health = async () =>
      (await (await fetch(server.healthUrl)).json()) as { clients: number; liveSubscriptions: number };

    const ds = dataSource(server.url);
    const a = run(ds, { district: 'Levent', intervalMs: 1000 });
    const b = run(ds, { district: 'Kadıköy', intervalMs: 2000 });
    await eventually(() => a.responses.length && b.responses.length, 10_000, 'both queries streaming');
    expect(await health()).toMatchObject({ clients: 1, liveSubscriptions: 2 });

    a.subscription.unsubscribe();
    expect(await waitForHealth(health, (h) => h.liveSubscriptions === 1)).toMatchObject({ clients: 1 });
    b.subscription.unsubscribe();
    await waitForHealth(health, (h) => h.clients === 0 && h.liveSubscriptions === 0);
    expect(ds.getConnection()!.hasSocket).toBe(false);
    expect(ds.getConnection()!.hasPendingTimers).toBe(false);
  });
});

async function waitForHealth<T>(
  read: () => Promise<T>,
  predicate: (value: T) => boolean,
  timeoutMs = 5000
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (predicate(value)) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error(`health condition not met: ${JSON.stringify(value)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describe('cleanup under query churn (editing a query rapidly)', () => {
  it('uses one socket for 100 query replacements and leaves no subscription, stream or timer behind', async () => {
    const server = await FakeMobilityServer.start();
    cleanups.push(() => server.stop());
    const ds = dataSource(server.url);

    for (let i = 0; i < 100; i++) {
      const recorder = new ResponseRecorder(
        ds.query(
          queryRequest([{ refId: 'A', intervalMs: i % 2 === 0 ? 1000 : 5000 }], {
            fromMs: Date.now() - 600_000,
            toMs: Date.now(),
          })
        )
      );
      if (i % 2 === 0) {
        // Half of the queries are cancelled only after data arrived, half immediately.
        await eventually(() => recorder.responses.length > 0, 4000, `response ${i}`);
      }
      recorder.subscription.unsubscribe();
    }

    const connection = ds.getConnection()!;
    expect(connection.activeStreams).toBe(0);
    await eventually(() => server.sockets.size === 0, 3000, 'idle close');
    expect(server.connectionCount).toBe(1);
    const subscribed = server.subscribes().map((m) => m.id);
    const unsubscribed = new Set(server.received.filter((m) => m.type === 'unsubscribe').map((m) => m.id));
    expect(subscribed.length).toBeGreaterThanOrEqual(50);
    expect(subscribed.filter((id) => !unsubscribed.has(id))).toEqual([]);
    expect(connection.hasSocket).toBe(false);
    expect(connection.hasPendingTimers).toBe(false);
  });
});

describe('memory bounds on the client', () => {
  it('keeps at most maxRows rows during a long, fast stream and processes every update', async () => {
    const server = await FakeMobilityServer.start({ historyRows: () => [] });
    cleanups.push(() => server.stop());
    const recorder = run(dataSource(server.url), { intervalMs: 1000, maxRows: 500 });
    await eventually(() => recorder.responses.length >= 1, 4000, 'history');
    const id = server.subscribes()[0]!.id!;

    const messages = 2000; // 16 000 observations, 32× the row limit
    const start = Date.now() - messages * 1000;
    for (let i = 0; i < messages; i++) {
      server.pushObservations(id, observationsAt(start + i * 1000));
    }
    await eventually(() => recorder.responses.length >= 1 + messages, 20_000, 'all updates');

    const lengths = recorder.responses.map((r) => frameOf(r).length);
    expect(Math.max(...lengths)).toBe(500);
    const rows = rowsOf(frameOf(recorder.last!));
    expect(rows).toHaveLength(500);
    // The newest rows are kept: the last tick sent is present, the oldest ticks were evicted.
    expect(rows[rows.length - 1]!.time).toBe(start + (messages - 1) * 1000);
    expect(rows[0]!.time).toBeGreaterThan(start);
    expect(new Set(rows.map(observationKey)).size).toBe(500);
  });
});
