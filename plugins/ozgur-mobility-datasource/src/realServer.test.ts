/**
 * End-to-end test against the real ws-server (../../ws-server), started as a child process on a
 * random loopback port. Verifies that real server output passes the plugin's contract validation
 * and becomes the expected Grafana frames.
 *
 * @jest-environment node
 */
import { spawn, type ChildProcess } from 'child_process';
import path from 'path';
import { LoadingState, type DataFrame, type DataQueryResponse } from '@grafana/data';

import { observationKey } from './contract/key';
import { LOTS, type Observation } from './contract/observation';
import { validateObservation } from './contract/validate';
import { DataSource } from './datasource';
import type { ConnectionMeta } from './query/runQuery';
import { eventually } from './test-utils/fakeServer';
import { instanceSettings, queryRequest, ResponseRecorder } from './test-utils/requests';

jest.setTimeout(30_000);

const SERVER_DIR = path.resolve(__dirname, '../../../ws-server');
let child: ChildProcess;
let streamUrl: string;
let exitCode: number | null | undefined;
const dataSources: DataSource[] = [];
const recorders: ResponseRecorder[] = [];

beforeAll(async () => {
  child = spawn(process.execPath, ['src/index.ts'], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      WS_HOST: '127.0.0.1',
      WS_PORT: '0',
      HISTORY_MINUTES: '30',
      SIM_SEED: '233',
      LOG_LEVEL: 'info',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.on('exit', (code) => (exitCode = code));
  let output = '';
  child.stdout!.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stderr!.on('data', (chunk: Buffer) => (output += chunk.toString()));
  const started = await eventually(
    () => output.split('\n').find((line) => line.includes('"server_started"')),
    15_000,
    'ws-server start'
  );
  streamUrl = JSON.parse(started).streamUrl;
});

afterEach(() => {
  recorders.splice(0).forEach((r) => r.subscription.unsubscribe());
  dataSources.splice(0).forEach((ds) => ds.getConnection()?.dispose());
});

afterAll(async () => {
  if (exitCode === undefined) {
    child.kill('SIGINT');
    await eventually(() => exitCode !== undefined, 5000, 'ws-server exit');
  }
});

function dataSource() {
  const ds = new DataSource(instanceSettings({ wsUrl: streamUrl, connectTimeoutMs: 2000, maxReconnectDelayMs: 1000 }));
  dataSources.push(ds);
  return ds;
}

function rowsOf(frame: DataFrame): Array<Record<string, unknown>> {
  return Array.from({ length: frame.length }, (_, i) =>
    Object.fromEntries(frame.fields.map((field) => [field.name, field.values[i]]))
  );
}

const frameOf = (response: DataQueryResponse) => response.data[0] as DataFrame;

describe('plugin ↔ real ws-server', () => {
  it('Save & test succeeds against the real server', async () => {
    const result = await dataSource().testDatasource();
    expect(result.status).toBe('success');
    expect(result.message).toMatch(/Urban Mobility server 0\.1\.0 \(urban-mobility\.v1, contract 1\.0\.0\)/);
    expect(result.message).toContain('8 parking facilities in 4 districts');
  });

  it('live query: history back-fill followed by 1 s updates, every row valid against the contract', async () => {
    const now = Date.now();
    const recorder = new ResponseRecorder(
      dataSource().query(queryRequest([{ refId: 'A', intervalMs: 1000 }], { fromMs: now - 15 * 60_000, toMs: now }))
    );
    recorders.push(recorder);

    await eventually(() => recorder.responses.length >= 4, 10_000, 'history + live updates');
    expect(recorder.responses.every((r) => r.state === LoadingState.Streaming)).toBe(true);
    const frame = frameOf(recorder.last!);
    const rows = rowsOf(frame);

    for (const row of rows) {
      expect(validateObservation(row, { nowMs: Date.now() })).toMatchObject({ ok: true });
    }
    const observations = rows as unknown as Observation[];
    expect(new Set(observations.map(observationKey)).size).toBe(rows.length);
    expect(new Set(observations.map((o) => o.lot_name))).toEqual(new Set(LOTS.map((l) => l.lot_name)));
    const times = observations.map((o) => o.time);
    expect(times).toEqual([...times].sort((a, b) => a - b));

    // ≥ 14 history minutes, plus live ticks on whole seconds.
    const minuteRows = observations.filter((o) => o.time % 60_000 === 0);
    expect(minuteRows.length).toBeGreaterThanOrEqual(14 * 8);
    const liveTimes = [...new Set(times.filter((t) => t > now - 60_000))];
    expect(liveTimes.length).toBeGreaterThanOrEqual(2);
    expect(liveTimes.every((t) => t % 1000 === 0)).toBe(true);
    expect((frame.meta?.custom?.connection as ConnectionMeta).state).toBe('connected');
    expect(frame.meta?.custom?.serverVersion).toBe('0.1.0');
  });

  it('snapshot query for one district returns only that district and completes', async () => {
    const now = Date.now();
    const recorder = new ResponseRecorder(
      dataSource().query(
        queryRequest([{ refId: 'B', mode: 'snapshot', district: 'Levent' }], { fromMs: now - 10 * 60_000, toMs: now })
      )
    );
    recorders.push(recorder);
    await eventually(() => recorder.completed, 5000, 'snapshot completion');
    expect(recorder.last!.state).toBe(LoadingState.Done);
    const rows = rowsOf(frameOf(recorder.last!));
    expect(rows.length).toBeGreaterThanOrEqual(9 * 2);
    expect(new Set(rows.map((r) => r.district))).toEqual(new Set(['Levent']));
    expect(new Set(rows.map((r) => r.lot_name)).size).toBe(2);
  });

  it('runs every visible target of one request over one socket and skips hidden targets', async () => {
    const now = Date.now();
    const recorder = new ResponseRecorder(
      dataSource().query(
        queryRequest(
          [
            { refId: 'A', intervalMs: 1000, district: 'Kadıköy' },
            { refId: 'B', intervalMs: 1000, district: 'Şişli', metric: 'pm25' },
            { refId: 'H', intervalMs: 1000, hide: true },
          ],
          { fromMs: now - 5 * 60_000, toMs: now }
        )
      )
    );
    recorders.push(recorder);

    const latest = (refId: string) => [...recorder.responses].reverse().find((r) => r.key === refId);
    await eventually(() => latest('A') !== undefined && latest('B') !== undefined, 10_000, 'both targets');
    expect(recorder.responses.some((r) => r.key === 'H')).toBe(false);

    const rowsA = rowsOf(frameOf(latest('A')!));
    expect(rowsA.length).toBeGreaterThan(0);
    expect(new Set(rowsA.map((r) => r.district))).toEqual(new Set(['Kadıköy']));
    expect(frameOf(latest('A')!).fields.map((f) => f.name)).toHaveLength(7);

    const frameB = frameOf(latest('B')!);
    expect(new Set(rowsOf(frameB).map((r) => r.district))).toEqual(new Set(['Şişli']));
    expect(frameB.fields.map((f) => f.name)).toEqual(['time', 'district', 'lot_name', 'pm25']);

    // Both targets share one WebSocket: the server sees one client with two live subscriptions.
    const healthUrl = streamUrl.replace(/^ws:/, 'http:').replace(/\/v1\/stream$/, '/healthz');
    // (eventually() takes a synchronous predicate, so the HTTP polling loop is written out.)
    let health: { clients: number; liveSubscriptions: number } | null = null;
    for (const deadline = Date.now() + 5000; Date.now() < deadline; await new Promise((r) => setTimeout(r, 100))) {
      health = (await (await fetch(healthUrl)).json()) as { clients: number; liveSubscriptions: number };
      if (health.clients === 1 && health.liveSubscriptions === 2) {
        break;
      }
    }
    expect(health).toMatchObject({ clients: 1, liveSubscriptions: 2 });
  });

  it('keeps stale data when the real server shuts down (runs last)', async () => {
    const now = Date.now();
    const recorder = new ResponseRecorder(
      dataSource().query(queryRequest([{ refId: 'C', intervalMs: 1000 }], { fromMs: now - 5 * 60_000, toMs: now }))
    );
    recorders.push(recorder);
    await eventually(() => recorder.responses.length >= 2, 5000, 'live data');
    const rowsBefore = frameOf(recorder.last!).length;

    child.kill('SIGINT');
    await eventually(() => exitCode !== undefined, 5000, 'server exit');
    expect(exitCode).toBe(0);

    const stale = await eventually(
      () => recorder.responses.find((r) => (frameOf(r).meta?.custom?.connection as ConnectionMeta).stale),
      5000,
      'stale response'
    );
    expect(stale.state).toBe(LoadingState.Streaming);
    expect(frameOf(stale).length).toBeGreaterThanOrEqual(rowsBefore);
    expect((frameOf(stale).meta?.notices ?? []).map((n) => n.text).join(' ')).toMatch(/shutting down or restarting/);
    expect(recorder.completed).toBe(false);
    expect(recorder.error).toBeUndefined();
  });
});
