/**
 * @jest-environment node
 */
import { CoreApp, FieldType, LoadingState, type DataFrame, type DataQueryResponse } from '@grafana/data';

import { DataSource } from './datasource';
import { NOT_AI_COMPATIBLE_NOTICE, SIMULATED_DATA_NOTICE, type ConnectionMeta } from './query/runQuery';
import { eventually, FakeMobilityServer, freePort, observationsAt } from './test-utils/fakeServer';
import { instanceSettings, queryRequest, ResponseRecorder } from './test-utils/requests';
import type { MobilityDataSourceOptions, MobilityQuery } from './types';

jest.setTimeout(20_000);

const HOUR = 3_600_000;
const servers: FakeMobilityServer[] = [];
const recorders: ResponseRecorder[] = [];
const dataSources: DataSource[] = [];

afterEach(async () => {
  recorders.splice(0).forEach((r) => r.subscription.unsubscribe());
  dataSources.splice(0).forEach((ds) => ds.getConnection()?.dispose());
  await Promise.all(servers.splice(0).map((s) => s.stop()));
});

async function startServer(options?: Parameters<typeof FakeMobilityServer.start>[0]) {
  const server = await FakeMobilityServer.start(options);
  servers.push(server);
  return server;
}

function dataSource(jsonData: MobilityDataSourceOptions) {
  const ds = new DataSource(instanceSettings({ connectTimeoutMs: 1000, maxReconnectDelayMs: 1000, ...jsonData }));
  dataSources.push(ds);
  return ds;
}

function run(ds: DataSource, target: Partial<MobilityQuery>, range = { fromMs: Date.now() - HOUR, toMs: Date.now() }) {
  const recorder = new ResponseRecorder(ds.query(queryRequest([{ refId: 'A', ...target }], range)));
  recorders.push(recorder);
  return recorder;
}

const frameOf = (response: DataQueryResponse | undefined) => response?.data[0] as DataFrame;
const connectionOf = (response: DataQueryResponse | undefined) =>
  frameOf(response).meta?.custom?.connection as ConnectionMeta;
const noticeTexts = (response: DataQueryResponse | undefined) =>
  (frameOf(response).meta?.notices ?? []).map((n) => n.text);

describe('DataSource.query — live', () => {
  it('streams history then live updates as the seven-field contract frame', async () => {
    const server = await startServer();
    const ds = dataSource({ wsUrl: server.url });
    const recorder = run(ds, { intervalMs: 1000 });

    await eventually(() => recorder.responses.length >= 1, 4000, 'first response');
    const first = recorder.last!;
    expect(first.state).toBe(LoadingState.Streaming);
    expect(first.key).toBe('A');
    const frame = frameOf(first);
    expect(frame.refId).toBe('A');
    expect(frame.fields.map((f) => f.name)).toEqual([
      'time',
      'district',
      'lot_name',
      'occupancy_rate',
      'traffic_density',
      'pm25',
      'cruising_minutes',
    ]);
    expect(frame.fields[0]!.type).toBe(FieldType.time);
    expect(frame.length).toBeGreaterThan(0);
    expect(frame.length % 8).toBe(0);
    expect(frame.meta?.custom).toMatchObject({
      provenance: 'simulated',
      protocol: 'urban-mobility.v1',
      contractComplete: true,
      query: { mode: 'live', district: 'all', metric: 'all', intervalMs: 1000 },
      connection: { state: 'connected', stale: false, reconnectAttempt: 0 },
    });
    expect(noticeTexts(first)).toEqual([SIMULATED_DATA_NOTICE]);

    const before = frame.length;
    const id = server.subscribes()[0]!.id!;
    const tick = Date.now();
    server.pushObservations(id, observationsAt(tick));
    server.pushObservations(id, observationsAt(tick)); // duplicate delivery
    await eventually(() => recorder.responses.length >= 3, 2000, 'live updates');
    expect(frameOf(recorder.last).length).toBe(before + 8);
    expect(recorder.completed).toBe(false);
  });

  it('requests only the selected district and outputs one metric with an AI-compatibility warning', async () => {
    const server = await startServer();
    const ds = dataSource({ wsUrl: server.url });
    const recorder = run(ds, { district: 'Şişli', metric: 'pm25' });
    await eventually(() => recorder.responses.length, 4000, 'response');
    expect(server.subscribes()[0]).toMatchObject({ districts: ['Şişli'], intervalMs: 5000 });
    const frame = frameOf(recorder.last);
    expect(frame.fields.map((f) => f.name)).toEqual(['time', 'district', 'lot_name', 'pm25']);
    expect(new Set(frame.fields[1]!.values)).toEqual(new Set(['Şişli']));
    expect(frame.meta?.custom?.contractComplete).toBe(false);
    expect(noticeTexts(recorder.last)).toContain(NOT_AI_COMPATIBLE_NOTICE);
  });

  it('limits rows to maxRows and drops rows that leave the sliding window', async () => {
    const server = await startServer();
    const ds = dataSource({ wsUrl: server.url });
    const recorder = run(ds, { maxRows: 100 }, { fromMs: Date.now() - 2 * 60_000, toMs: Date.now() });
    await eventually(() => recorder.responses.length, 4000, 'response');
    const id = server.subscribes()[0]!.id!;
    // 20 ticks × 8 facilities = 160 rows > maxRows
    for (let i = 20; i > 0; i--) {
      server.pushObservations(id, observationsAt(Date.now() - i * 1000));
    }
    // A row older than the 2-minute window is pruned on the next emit.
    server.pushObservations(id, observationsAt(Date.now() - 10 * 60_000));
    await eventually(() => recorder.responses.length >= 22, 3000, 'all updates');
    const frame = frameOf(recorder.last);
    expect(frame.length).toBeLessThanOrEqual(100);
    const times = frame.fields[0]!.values as number[];
    expect(Math.min(...times)).toBeGreaterThanOrEqual(Date.now() - 2 * 60_000 - 1000);
  });

  it('keeps stale data and the Observable open while the server is down, then recovers (R3)', async () => {
    const server = await startServer();
    const port = server.port;
    const ds = dataSource({ wsUrl: server.url });
    const recorder = run(ds, {});
    await eventually(() => recorder.responses.length, 4000, 'response');
    const rowsBefore = frameOf(recorder.last).length;

    await server.stop();
    servers.splice(0);
    const stale = await eventually(() => recorder.responses.find((r) => connectionOf(r).stale), 4000, 'stale response');
    expect(stale.state).toBe(LoadingState.Streaming);
    expect(stale.errors).toBeUndefined();
    expect(frameOf(stale).length).toBe(rowsBefore);
    expect(connectionOf(stale)).toMatchObject({ state: 'reconnecting', stale: true, reconnectAttempt: 1 });
    expect(connectionOf(stale).lastObservationTime).not.toBeNull();
    expect(noticeTexts(stale).some((t) => t.startsWith('Stale data: connection lost'))).toBe(true);
    expect(recorder.completed).toBe(false);
    expect(recorder.error).toBeUndefined();

    const restarted = await startServer({ port });
    await eventually(() => restarted.subscribes().length === 1, 8000, 'resubscribe');
    // Gap fill: the resumed history starts at the newest row already shown, not at the range start.
    const resumed = restarted.subscribes()[0]!.history!;
    expect(resumed.fromMs).toBe(connectionOf(stale).lastObservationTime);
    await eventually(() => connectionOf(recorder.last).state === 'connected', 4000, 'recovered');
    expect(connectionOf(recorder.last).stale).toBe(false);
    expect(recorder.subscription.closed).toBe(false);
  });

  it('reports a permanent failure with errors and LoadingState.Error, then completes', async () => {
    const port = await freePort();
    const ds = dataSource({ wsUrl: `ws://127.0.0.1:${port}/v1/stream`, maxReconnectAttempts: 1 });
    const recorder = run(ds, {});
    await eventually(() => recorder.completed, 6000, 'completion');
    expect(recorder.last!.state).toBe(LoadingState.Error);
    expect(recorder.last!.errors?.[0]?.message).toMatch(/Gave up after 1 reconnect attempt/);
    // While still retrying it was a recoverable state reported with notices only.
    const retrying = recorder.responses.filter((r) => r.state !== LoadingState.Error);
    expect(retrying.length).toBeGreaterThan(0);
    expect(retrying.every((r) => r.errors === undefined)).toBe(true);
  });

  it('reports a rejected subscription as a query error', async () => {
    const server = await startServer({
      onSubscribe: (message, socket, srv) => {
        srv.send(socket, {
          v: 1,
          type: 'error',
          code: 'TOO_MANY_SUBSCRIPTIONS',
          message: 'limit 10',
          subscriptionId: message.id,
        });
        return false;
      },
    });
    const recorder = run(dataSource({ wsUrl: server.url }), {});
    await eventually(() => recorder.completed, 4000, 'completion');
    expect(recorder.last!.state).toBe(LoadingState.Error);
    expect(recorder.last!.errors?.[0]?.message).toContain('TOO_MANY_SUBSCRIPTIONS');
  });

  it('sends unsubscribe when the query is cancelled and closes the idle socket', async () => {
    const server = await startServer();
    const ds = dataSource({ wsUrl: server.url });
    const recorder = run(ds, {});
    await eventually(() => recorder.responses.length, 4000, 'response');
    recorder.subscription.unsubscribe();
    await eventually(() => server.received.some((m) => m.type === 'unsubscribe'), 2000, 'unsubscribe');
    expect(ds.getConnection()!.activeStreams).toBe(0);
  });
});

describe('DataSource — one connection per data source, shared by its instances', () => {
  // Grafana 13.3 gives the panel editor's query editor and the panel's query runner different
  // DataSource instances of the same data source (found in the Phase G e2e tests).
  it('shares one socket and one status between instances of the same data source', async () => {
    const server = await startServer();
    const runner = dataSource({ wsUrl: server.url });
    const editor = dataSource({ wsUrl: server.url });
    expect(editor.getConnection()).toBe(runner.getConnection());

    const states: string[] = [];
    const status = editor.getConnection()!.status$.subscribe((s) => states.push(s.state));
    const first = run(runner, {});
    await eventually(() => first.responses.length >= 1, 4000, 'first response');
    run(editor, { district: 'Kadıköy' });
    await eventually(() => server.subscribes().length === 2, 2000, 'second subscribe');
    status.unsubscribe();

    expect(server.sockets.size).toBe(1);
    expect(states).toContain('connected');
  });

  it('uses separate connections for different data sources', async () => {
    const server = await startServer();
    const a = dataSource({ wsUrl: server.url });
    const b = new DataSource({ ...instanceSettings({ wsUrl: server.url }), uid: 'mobility-other' });
    dataSources.push(b);
    expect(b.getConnection()).not.toBe(a.getConnection());
  });

  it('opens a new connection when the settings change and releases the unused old one', async () => {
    const server = await startServer();
    const other = await startServer();
    const old = dataSource({ wsUrl: server.url }).getConnection()!;
    const changed = dataSource({ wsUrl: other.url }).getConnection()!;
    expect(changed).not.toBe(old);
    expect(changed.endpoint).toBe(other.url);
    expect(old.isDisposed).toBe(true);
  });

  it('keeps an old connection running while a query still uses it', async () => {
    const server = await startServer();
    const other = await startServer();
    const before = dataSource({ wsUrl: server.url });
    const recorder = run(before, {});
    await eventually(() => recorder.responses.length >= 1, 4000, 'response');

    dataSource({ wsUrl: other.url }).getConnection();
    expect(before.getConnection()!.isDisposed).toBe(false);
    expect(recorder.completed).toBe(false);
    expect(recorder.error).toBeUndefined();
  });

  it('replaces a disposed shared connection', async () => {
    const server = await startServer();
    const a = dataSource({ wsUrl: server.url });
    const disposed = a.getConnection()!;
    disposed.dispose();
    const b = dataSource({ wsUrl: server.url });
    expect(b.getConnection()).not.toBe(disposed);
    expect(a.getConnection()).toBe(b.getConnection());
  });
});

describe('DataSource.query — snapshot and time ranges', () => {
  it('snapshot returns the requested range once with LoadingState.Done and completes', async () => {
    const server = await startServer();
    const range = { fromMs: Date.now() - 2 * HOUR, toMs: Date.now() - HOUR };
    const recorder = run(dataSource({ wsUrl: server.url }), { mode: 'snapshot' }, range);
    await eventually(() => recorder.completed, 4000, 'completion');
    expect(recorder.responses).toHaveLength(1);
    expect(recorder.last!.state).toBe(LoadingState.Done);
    expect(server.subscribes()[0]).toMatchObject({
      mode: 'snapshot',
      history: { fromMs: range.fromMs, toMs: range.toMs },
    });
    expect(server.subscribes()[0]!.intervalMs).toBeUndefined();
    expect(server.received.some((m) => m.type === 'unsubscribe')).toBe(false);
  });

  it('live with an absolute past range behaves as a snapshot with a notice', async () => {
    const server = await startServer();
    const range = { fromMs: Date.now() - 3 * HOUR, toMs: Date.now() - 2 * HOUR };
    const recorder = run(dataSource({ wsUrl: server.url }), { mode: 'live' }, range);
    await eventually(() => recorder.completed, 4000, 'completion');
    expect(recorder.last!.state).toBe(LoadingState.Done);
    expect(server.subscribes()[0]!.mode).toBe('snapshot');
    expect(noticeTexts(recorder.last).some((t) => t.includes('live streaming is disabled'))).toBe(true);
  });

  it('a future range returns an empty frame with a notice and opens no socket', async () => {
    const server = await startServer();
    const ds = dataSource({ wsUrl: server.url });
    const recorder = run(ds, {}, { fromMs: Date.now() + HOUR, toMs: Date.now() + 2 * HOUR });
    expect(recorder.completed).toBe(true);
    expect(recorder.last!.state).toBe(LoadingState.Done);
    expect(noticeTexts(recorder.last)[0]).toContain('starts in the future');
    expect(server.connectionCount).toBe(0);
  });

  it('notes when the range starts before the available history', async () => {
    const server = await startServer();
    const recorder = run(dataSource({ wsUrl: server.url }), {}, { fromMs: Date.now() - 24 * HOUR, toMs: Date.now() });
    await eventually(() => recorder.responses.length, 4000, 'response');
    expect(noticeTexts(recorder.last).some((t) => t.includes("starts before the server's available history"))).toBe(
      true
    );
  });
});

describe('DataSource — validation and defaults', () => {
  it('rejects an invalid query without connecting', async () => {
    const server = await startServer();
    const recorder = run(dataSource({ wsUrl: server.url }), { intervalMs: 3000 });
    expect(recorder.completed).toBe(true);
    expect(recorder.last).toMatchObject({
      state: LoadingState.Error,
      errors: [{ refId: 'A', message: expect.stringContaining('Update interval') }],
    });
    expect(server.connectionCount).toBe(0);
  });

  it('rejects invalid settings', async () => {
    const ds = dataSource({ wsUrl: 'http://127.0.0.1:8080/v1/stream' });
    const recorder = run(ds, {});
    expect(recorder.last!.errors?.[0]?.message).toContain('ws:// or wss://');
    expect(await ds.testDatasource()).toEqual({ status: 'error', message: expect.stringContaining('ws:// or wss://') });
  });

  it('returns no data for hidden queries and provides the AI-compatible default query', async () => {
    const ds = dataSource({});
    const recorder = run(ds, { hide: true });
    expect(recorder.last).toEqual({ data: [], state: LoadingState.Done });
    expect(ds.filterQuery({ refId: 'A', hide: true })).toBe(false);
    expect(ds.getDefaultQuery(CoreApp.Dashboard)).toEqual({
      district: 'all',
      metric: 'all',
      mode: 'live',
      intervalMs: 5000,
      maxRows: 2000,
    });
  });
});

describe('DataSource.testDatasource', () => {
  it('reports success with server details from a real hello and ping', async () => {
    const server = await startServer();
    const result = await dataSource({ wsUrl: server.url }).testDatasource();
    expect(result.status).toBe('success');
    expect(result.message).toMatch(/Urban Mobility server 0\.0\.0-test \(urban-mobility\.v1, contract 1\.0\.0\)/);
    expect(result.message).toContain('8 parking facilities in 4 districts');
    expect(result.message).toContain('data provenance: simulated');
  });

  it('reports an error when nothing listens on the endpoint', async () => {
    const port = await freePort();
    const result = await dataSource({ wsUrl: `ws://127.0.0.1:${port}/v1/stream` }).testDatasource();
    expect(result).toEqual({ status: 'error', message: expect.stringContaining('Cannot connect to') });
  });
});
