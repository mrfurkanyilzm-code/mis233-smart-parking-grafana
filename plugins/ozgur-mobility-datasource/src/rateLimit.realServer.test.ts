/**
 * Audit finding F2 against the real ws-server (rate limit: bursts of 20, then 5 messages/s).
 * Before the fix, 25 simultaneous queries left 5 of them in Loading forever: their subscribes were
 * dropped by the rate limit and the RATE_LIMITED error carries no subscription id.
 *
 * @jest-environment node
 */
import { LoadingState, type DataFrame, type DataQueryResponse } from '@grafana/data';

import { observationKey } from './contract/key';
import type { Observation } from './contract/observation';
import { DataSource, type DataSourceDependencies } from './datasource';
import { delay, eventually, freePort } from './test-utils/fakeServer';
import { startRealServer, type RealServer } from './test-utils/realServer';
import { instanceSettings, queryRequest, ResponseRecorder } from './test-utils/requests';
import type { MobilityQuery } from './types';

jest.setTimeout(60_000);

let server: RealServer;
const cleanups: Array<() => void> = [];

beforeAll(async () => {
  server = await startRealServer(await freePort());
});
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));
afterAll(async () => {
  await server.stop();
});

function dataSource(timing: DataSourceDependencies['timing'] = {}) {
  // A fresh dependency object gives every test its own shared connection.
  const ds = new DataSource(instanceSettings({ wsUrl: server.url, connectTimeoutMs: 2000 }), { timing });
  cleanups.push(() => ds.getConnection()?.dispose());
  return ds;
}

function run(ds: DataSource, targets: MobilityQuery[], rangeMs = 10 * 60_000) {
  const now = Date.now();
  const recorder = new ResponseRecorder(ds.query(queryRequest(targets, { fromMs: now - rangeMs, toMs: now })));
  cleanups.push(() => recorder.subscription.unsubscribe());
  return recorder;
}

/** Last response per refId. */
function lastByKey(recorder: ResponseRecorder): Map<string, DataQueryResponse> {
  const last = new Map<string, DataQueryResponse>();
  recorder.responses.forEach((response) => last.set(response.key!, response));
  return last;
}

const TERMINAL = new Set([LoadingState.Done, LoadingState.Error]);

async function health(): Promise<{ clients: number; liveSubscriptions: number }> {
  return (await fetch(server.healthUrl)).json();
}

async function waitForLiveSubscriptions(count: number, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while ((await health()).liveSubscriptions !== count) {
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for ${count} live subscriptions on the server`);
    }
    await delay(50);
  }
}

function rowsOf(response: DataQueryResponse): Observation[] {
  const frame = response.data[0] as DataFrame;
  return Array.from({ length: frame.length }, (_, i) =>
    Object.fromEntries(frame.fields.map((field) => [field.name, field.values[i]]))
  ) as unknown as Observation[];
}

describe('F2: no query waits in Loading indefinitely (real ws-server)', () => {
  const snapshotTargets = (n: number): MobilityQuery[] =>
    Array.from({ length: n }, (_, i) => ({ refId: `T${i}`, mode: 'snapshot' as const }));

  it('25 simultaneous snapshot queries on one connection all complete (paced below the rate limit)', async () => {
    const ds = dataSource();
    const started = Date.now();
    const recorder = run(ds, snapshotTargets(25));
    await eventually(() => recorder.completed, 15_000, 'all 25 queries finished');
    const last = lastByKey(recorder);
    expect(last.size).toBe(25);
    expect([...last.values()].every((r) => r.state === LoadingState.Done)).toBe(true);
    for (const response of last.values()) {
      const keys = rowsOf(response).map(observationKey);
      expect(keys.length).toBeGreaterThan(0);
      expect(new Set(keys).size).toBe(keys.length);
    }
    // 16 at once, then 4 per second: the last of the 25 is sent after about 2.25 s.
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(ds.getConnection()!.status.lastError).toBeNull(); // the server never reported RATE_LIMITED
  });

  it('when the server does drop subscribes (client budget above the limit), every query still ends in bounded time', async () => {
    // Deliberately exceeds the server limit so that some subscribes are dropped and retried.
    const ds = dataSource({ sendBudget: { capacity: 100, refillPerSecond: 100 }, ackTimeoutMs: 1000 });
    const recorder = run(ds, snapshotTargets(25));
    await eventually(() => recorder.completed, 15_000, 'all 25 queries finished');
    const last = lastByKey(recorder);
    expect(last.size).toBe(25);
    expect([...last.values()].every((r) => TERMINAL.has(r.state!))).toBe(true);
    // Retries happen 1 s later, when the server's budget has refilled, so they succeed.
    expect([...last.values()].filter((r) => r.state === LoadingState.Done)).toHaveLength(25);
    expect(ds.getConnection()!.status.lastError).toMatch(/RATE_LIMITED/); // the drop path was exercised
  });

  it('retry exhaustion under a sustained overload reports errors instead of Loading', async () => {
    // One attempt only, budget far above the limit: dropped queries must fail, not hang.
    const ds = dataSource({
      sendBudget: { capacity: 100, refillPerSecond: 100 },
      ackTimeoutMs: 800,
      maxSubscribeAttempts: 1,
    });
    const recorder = run(ds, snapshotTargets(25));
    await eventually(() => recorder.completed, 10_000, 'all 25 queries finished');
    const last = [...lastByKey(recorder).values()];
    expect(last).toHaveLength(25);
    const failed = last.filter((r) => r.state === LoadingState.Error);
    expect(failed.length).toBeGreaterThan(0);
    expect(last.filter((r) => r.state === LoadingState.Done).length + failed.length).toBe(25);
    expect(failed[0]!.errors?.[0]?.message).toMatch(/did not acknowledge the query after 1 attempt/);
  });

  it('rapid query replacement: the final query streams and no subscription is left on the server', async () => {
    const ds = dataSource();
    for (let i = 0; i < 30; i++) {
      const recorder = run(ds, [{ refId: 'A', intervalMs: i % 2 === 0 ? 1000 : 5000 }]);
      if (i % 3 === 0) {
        await eventually(() => recorder.responses.length > 0, 10_000, `response ${i}`);
      }
      recorder.subscription.unsubscribe();
    }
    const final = run(ds, [{ refId: 'A', intervalMs: 1000 }]);
    await eventually(() => final.responses.length >= 2, 15_000, 'final query streaming');
    expect(final.last!.state).toBe(LoadingState.Streaming);
    expect(final.last!.errors).toBeUndefined();
    await waitForLiveSubscriptions(1, 10_000);
    final.subscription.unsubscribe();
    const connection = ds.getConnection()!;
    await eventually(() => connection.queuedMessages === 0, 5000, 'queued unsubscribes sent');
    await waitForLiveSubscriptions(0, 3000);
  });

  it('a very short acknowledgement timeout (spurious re-sends) never duplicates a live subscription', async () => {
    const ds = dataSource({ ackTimeoutMs: 5, maxSubscribeAttempts: 10 });
    const targets: MobilityQuery[] = Array.from({ length: 8 }, (_, i) => ({ refId: `L${i}`, intervalMs: 1000 }));
    const recorder = run(ds, targets);
    await eventually(
      () => [...lastByKey(recorder).values()].filter((r) => r.state === LoadingState.Streaming).length === 8,
      10_000,
      'all eight streaming'
    );
    await delay(1500);
    expect((await health()).liveSubscriptions).toBe(8);
    const last = [...lastByKey(recorder).values()];
    expect(last.every((r) => r.errors === undefined)).toBe(true);
    for (const response of last) {
      const keys = rowsOf(response).map(observationKey);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});
