/**
 * Integration tests: a real server on an ephemeral loopback port and real WebSocket clients.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { observationKey } from '../src/contract/key.ts';
import { validateObservation } from '../src/contract/validate.ts';
import type { Observation } from '../src/contract/observation.ts';
import type {
  ErrorMessage,
  HelloMessage,
  HistoryMessage,
  ObservationsMessage,
  PongMessage,
  ServerMessage,
} from '../src/protocol/messages.ts';
import { TestClient, delay, eventually, rejectedUpgradeStatus, startTestServer, type TestServer } from './helpers.ts';

const isType =
  (type: ServerMessage['type'], subscriptionId?: string) =>
  (m: ServerMessage): boolean =>
    m.type === type && (subscriptionId === undefined || ('subscriptionId' in m && m.subscriptionId === subscriptionId));

function liveSubscribe(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { v: 1, type: 'subscribe', id, mode: 'live', districts: 'all', intervalMs: 1000, ...extra };
}

function assertValid(observations: readonly Observation[]): void {
  for (const observation of observations) {
    const result = validateObservation(observation);
    assert.ok(result.ok, JSON.stringify(result));
  }
}

describe('HTTP endpoints', () => {
  let ts: TestServer;
  before(async () => {
    ts = await startTestServer();
  });
  after(() => ts.server.stop());

  it('GET /healthz reports status, provenance and bounded history', async () => {
    const res = await fetch(ts.address.healthUrl);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const body = (await res.json()) as Record<string, any>;
    assert.equal(body['status'], 'ok');
    assert.equal(body['provenance'], 'simulated');
    assert.equal(body['protocol'], 'urban-mobility.v1');
    assert.equal(body['clients'], 0);
    assert.equal(body['history'].size, (30 + 1) * 8);
    assert.equal(body['simulation'].lots, 8);
    assert.ok(body['memory'].rssBytes > 0 && body['memory'].heapUsedBytes > 0);
    assert.ok(body['memory'].heapUsedBytes <= body['memory'].heapTotalBytes);
  });

  it('back-fills the full history at the maximum window of 1440 minutes (regression)', async () => {
    const big = await startTestServer({ historyMinutes: 1440 });
    try {
      const body = (await (await fetch(big.address.healthUrl)).json()) as Record<string, any>;
      assert.equal(body['history'].size, (1440 + 1) * 8);
      assert.equal(body['history'].newestMs - body['history'].oldestMs, 1440 * 60_000);
    } finally {
      await big.server.stop();
    }
  });

  it('answers HEAD, rejects other methods and unknown paths', async () => {
    const head = await fetch(ts.address.healthUrl, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
    const post = await fetch(ts.address.healthUrl, { method: 'POST' });
    assert.equal(post.status, 405);
    assert.equal(post.headers.get('allow'), 'GET, HEAD');
    assert.equal((await fetch(`http://127.0.0.1:${ts.address.port}/nope`)).status, 404);
    assert.equal((await fetch(`http://127.0.0.1:${ts.address.port}/v1/stream`)).status, 426);
  });

  it('binds to the loopback interface by default', () => {
    assert.equal(ts.address.host, '127.0.0.1');
    assert.match(ts.address.streamUrl, /^ws:\/\/127\.0\.0\.1:\d+\/v1\/stream$/);
  });
});

describe('connection handling', () => {
  let ts: TestServer;
  before(async () => {
    ts = await startTestServer({ maxClients: 2 });
  });
  after(() => ts.server.stop());

  it('sends hello with protocol, provenance, lots and limits as the first message', async () => {
    const client = await TestClient.connect(ts.address.streamUrl);
    const hello = await client.waitFor<HelloMessage>(isType('hello'));
    assert.equal(client.messages[0]?.type, 'hello');
    assert.equal(hello.protocol, 'urban-mobility.v1');
    assert.equal(hello.provenance, 'simulated');
    assert.deepEqual(hello.districts, ['Beşiktaş', 'Kadıköy', 'Levent', 'Şişli']);
    assert.equal(hello.lots.length, 8);
    assert.deepEqual(hello.limits.allowedIntervalsMs, [1000, 2000, 5000, 10000, 30000, 60000]);
    assert.equal(hello.limits.historyWindowMinutes, 30);
    assert.ok(hello.history.oldestMs !== null && hello.history.newestMs !== null);
    await client.close();
  });

  it('accepts both local Grafana origins and clients without an Origin header', async () => {
    for (const origin of ['http://localhost:3000', 'http://127.0.0.1:3000', null]) {
      const client = await TestClient.connect(ts.address.streamUrl, { origin });
      await client.waitFor(isType('hello'));
      await client.close();
    }
  });

  it('rejects foreign origins (403) and unknown paths (404) before the handshake', async () => {
    assert.equal(await rejectedUpgradeStatus(ts.address.streamUrl, 'https://evil.example'), 403);
    assert.equal(await rejectedUpgradeStatus(ts.address.streamUrl.replace('/v1/stream', '/v2/stream'), 'http://localhost:3000'), 404);
  });

  it('rejects connections beyond maxClients (503) and accepts again after a client leaves', async () => {
    await eventually(() => ts.server.stats().clients === 0);
    const a = await TestClient.connect(ts.address.streamUrl);
    const b = await TestClient.connect(ts.address.streamUrl);
    assert.equal(await rejectedUpgradeStatus(ts.address.streamUrl, 'http://localhost:3000'), 503);
    await a.close();
    await eventually(() => ts.server.stats().clients === 1);
    const c = await TestClient.connect(ts.address.streamUrl);
    await c.waitFor(isType('hello'));
    await Promise.all([b.close(), c.close()]);
  });
});

describe('origin policy without missing-origin allowance', () => {
  it('rejects clients that send no Origin header when ALLOW_MISSING_ORIGIN=false', async () => {
    const ts = await startTestServer({ allowMissingOrigin: false });
    try {
      assert.equal(await rejectedUpgradeStatus(ts.address.streamUrl, null), 403);
    } finally {
      await ts.server.stop();
    }
  });
});

describe('live streaming', () => {
  let ts: TestServer;
  before(async () => {
    ts = await startTestServer();
  });
  after(() => ts.server.stop());

  it('streams multiple live observations for one district with tick timestamps', async () => {
    const client = await TestClient.connect(ts.address.streamUrl);
    client.send(liveSubscribe('kadikoy', { districts: ['Kadıköy'] }));
    await client.waitFor(isType('subscribed', 'kadikoy'));
    await client.waitForCount(isType('observations', 'kadikoy'), 4, 6000);

    const batches = client.ofType('observations', 'kadikoy');
    const times: number[] = [];
    for (const batch of batches) {
      assert.equal(batch.observations.length, 2, 'two Kadıköy facilities per tick');
      assert.ok(batch.observations.every((o) => o.district === 'Kadıköy'));
      assertValid(batch.observations);
      const tick = batch.observations[0]?.time as number;
      assert.ok(batch.observations.every((o) => o.time === tick), 'one tick per batch');
      assert.equal(tick % 1000, 0);
      times.push(tick);
    }
    for (let i = 1; i < times.length; i++) {
      assert.equal((times[i] as number) - (times[i - 1] as number), 1000, `consecutive ticks: ${times.join(',')}`);
    }
    await client.close();
  });

  it('streams all eight facilities in all four districts for "all"', async () => {
    const client = await TestClient.connect(ts.address.streamUrl);
    client.send(liveSubscribe('all'));
    const batch = await client.waitFor<ObservationsMessage>(isType('observations', 'all'));
    assert.equal(batch.observations.length, 8);
    assert.equal(new Set(batch.observations.map((o) => o.district)).size, 4);
    assert.deepEqual(Object.keys(batch.observations[0] ?? {}), [
      'time',
      'district',
      'lot_name',
      'occupancy_rate',
      'traffic_density',
      'pm25',
      'cruising_minutes',
    ]);
    await client.close();
  });

  it('gives clients with different intervals identical values at shared ticks (one shared world)', async () => {
    const fast = await TestClient.connect(ts.address.streamUrl);
    const slow = await TestClient.connect(ts.address.streamUrl);
    fast.send(liveSubscribe('fast', { intervalMs: 1000 }));
    slow.send(liveSubscribe('slow', { intervalMs: 2000 }));
    // The first batch is the immediate current state; wait for two genuinely sampled 2 s ticks.
    await slow.waitForCount(isType('observations', 'slow'), 3, 7000);
    await delay(100);

    const fastByTick = new Map(fast.ofType('observations', 'fast').map((b) => [b.observations[0]?.time, b.observations]));
    const sampled = slow.ofType('observations', 'slow').slice(1);
    assert.ok(sampled.length >= 2);
    for (const batch of sampled) {
      const tick = batch.observations[0]?.time as number;
      assert.equal(tick % 2000, 0, 'slow subscriber only samples even-second ticks');
      assert.deepEqual(batch.observations, fastByTick.get(tick), `values at tick ${tick} differ`);
    }
    await Promise.all([fast.close(), slow.close()]);
  });

  it('back-fills minute-resolution history for live subscriptions within the requested range', async () => {
    const client = await TestClient.connect(ts.address.streamUrl);
    const toMs = Date.now();
    const fromMs = toMs - 10 * 60_000;
    client.send(liveSubscribe('hist', { districts: ['Levent', 'Şişli'], history: { fromMs, toMs, maxRows: 1000 } }));
    try {
      const history = await client.waitFor<HistoryMessage>(isType('history', 'hist'));
      // The current state follows the history; wait for it before checking the order (slow runs, e.g. coverage).
      await client.waitFor(isType('observations', 'hist'));

      assert.equal(history.truncated, false);
      assert.ok(history.observations.length >= 9 * 4 && history.observations.length <= 11 * 4, `${history.observations.length}`);
      assert.ok(history.observations.every((o) => o.time >= fromMs && o.time <= toMs && o.time % 60_000 === 0));
      assert.ok(history.observations.every((o) => o.district === 'Levent' || o.district === 'Şişli'));
      assertValid(history.observations);
      const keys = history.observations.map(observationKey);
      assert.equal(new Set(keys).size, keys.length, 'no duplicate (time, district, lot_name)');

      // Order: subscribed → history → current state.
      const order = client.messages.map((m) => m.type);
      assert.deepEqual(order.slice(0, 4), ['hello', 'subscribed', 'history', 'observations']);
    } finally {
      // Close even on failure, so a leaked live subscription cannot fail the following tests.
      await client.close();
    }
  });

  it('keeps the most recent rows when maxRows truncates history', async () => {
    const client = await TestClient.connect(ts.address.streamUrl);
    client.send(liveSubscribe('trunc', { history: { fromMs: 0, toMs: Date.now(), maxRows: 5 } }));
    const history = await client.waitFor<HistoryMessage>(isType('history', 'trunc'));
    assert.equal(history.truncated, true);
    assert.equal(history.observations.length, 5);
    assert.equal(history.matched, 31 * 8);
    assert.equal(history.observations.at(-1)?.time, history.available.toMs);
    await client.close();
  });

  it('answers snapshot subscriptions with history only (no live updates)', async () => {
    const client = await TestClient.connect(ts.address.streamUrl);
    const toMs = Date.now();
    client.send({
      v: 1,
      type: 'subscribe',
      id: 'snap',
      mode: 'snapshot',
      districts: ['Beşiktaş'],
      history: { fromMs: toMs - 5 * 60_000, toMs },
    });
    const history = await client.waitFor<HistoryMessage>(isType('history', 'snap'));
    assert.equal(history.mode, 'snapshot');
    assert.ok(history.observations.length >= 8 && history.observations.length <= 12);
    await delay(1500);
    assert.equal(client.ofType('observations', 'snap').length, 0);
    assert.equal(ts.server.stats().liveSubscriptions, 0);
    await client.close();
  });

  it('returns an empty snapshot with the available range when the request predates history', async () => {
    const client = await TestClient.connect(ts.address.streamUrl);
    client.send({ v: 1, type: 'subscribe', id: 'old', mode: 'snapshot', districts: 'all', history: { fromMs: 0, toMs: 1_000_000 } });
    const history = await client.waitFor<HistoryMessage>(isType('history', 'old'));
    assert.deepEqual(history.observations, []);
    assert.ok(history.available.fromMs !== null && history.available.fromMs > 1_000_000);
    await client.close();
  });

  it('stops streaming after unsubscribe and cleans up when a client disconnects', async () => {
    const client = await TestClient.connect(ts.address.streamUrl);
    client.send(liveSubscribe('a'));
    client.send(liveSubscribe('b', { districts: ['Levent'] }));
    await client.waitFor(isType('observations', 'b'));
    await eventually(() => ts.server.stats().liveSubscriptions === 2);

    client.send({ v: 1, type: 'unsubscribe', id: 'a' });
    await client.waitFor(isType('unsubscribed', 'a'));
    const countAfterUnsubscribe = client.ofType('observations', 'a').length;
    await delay(1500);
    assert.equal(client.ofType('observations', 'a').length, countAfterUnsubscribe, 'no updates after unsubscribe');
    assert.ok(client.ofType('observations', 'b').length >= 2, 'other subscription continues');
    assert.equal(ts.server.stats().liveSubscriptions, 1);

    await client.close();
    await eventually(() => ts.server.stats().clients === 0 && ts.server.stats().liveSubscriptions === 0);
  });
});

describe('message validation and error handling', () => {
  let ts: TestServer;
  before(async () => {
    ts = await startTestServer({ maxSubscriptionsPerClient: 2 });
  });
  after(() => ts.server.stop());

  async function expectError(client: TestClient, payload: string | Buffer, code: ErrorMessage['code']): Promise<ErrorMessage> {
    const before = client.ofType('error').length;
    client.sendRaw(payload);
    await client.waitForCount(isType('error'), before + 1);
    const error = client.ofType('error')[before] as ErrorMessage;
    assert.equal(error.code, code, error.message);
    return error;
  }

  it('reports malformed and invalid messages without closing the connection', async () => {
    const client = await TestClient.connect(ts.address.streamUrl);
    await client.waitFor(isType('hello'));
    await expectError(client, '{"v":1,', 'BAD_JSON');
    await expectError(client, JSON.stringify({ v: 2, type: 'ping', nonce: 'x' }), 'UNSUPPORTED_VERSION');
    await expectError(client, JSON.stringify({ v: 1, type: 'teleport' }), 'BAD_MESSAGE');
    await expectError(client, JSON.stringify(liveSubscribe('bad-district', { districts: ['Üsküdar'] })), 'BAD_MESSAGE');
    const interval = await expectError(client, JSON.stringify(liveSubscribe('bad-interval', { intervalMs: 1500 })), 'INTERVAL_OUT_OF_RANGE');
    assert.equal(interval.subscriptionId, 'bad-interval');
    await expectError(client, JSON.stringify({ v: 1, type: 'unsubscribe', id: 'missing' }), 'UNKNOWN_SUBSCRIPTION');
    await expectError(client, Buffer.from([1, 2, 3]), 'BAD_MESSAGE');

    client.send({ v: 1, type: 'ping', nonce: 'still-alive' });
    const pong = await client.waitFor<PongMessage>(isType('pong'));
    assert.equal(pong.nonce, 'still-alive');
    assert.equal(client.ws.readyState, client.ws.OPEN);
    await client.close();
  });

  it('rejects duplicate ids and subscriptions beyond the per-client limit', async () => {
    const client = await TestClient.connect(ts.address.streamUrl);
    client.send(liveSubscribe('one'));
    await client.waitFor(isType('subscribed', 'one'));
    await expectError(client, JSON.stringify(liveSubscribe('one')), 'DUPLICATE_SUBSCRIPTION');
    client.send(liveSubscribe('two'));
    await client.waitFor(isType('subscribed', 'two'));
    await expectError(client, JSON.stringify(liveSubscribe('three')), 'TOO_MANY_SUBSCRIPTIONS');
    assert.equal(ts.server.stats().liveSubscriptions, 2);
    await client.close();
  });

  it('closes the connection with 1009 when a message exceeds the payload limit', async () => {
    const client = await TestClient.connect(ts.address.streamUrl);
    client.sendRaw(JSON.stringify({ v: 1, type: 'ping', nonce: 'x'.repeat(20 * 1024) }));
    const closed = await client.closed;
    assert.equal(closed.code, 1009);
    await eventually(() => ts.server.stats().clients === 0);
  });
});

describe('rate limiting', () => {
  it('drops messages above the rate limit and reports RATE_LIMITED at most once per second', async () => {
    const ts = await startTestServer({ rateLimit: { capacity: 5, refillPerSecond: 1 } });
    try {
      const client = await TestClient.connect(ts.address.streamUrl);
      await client.waitFor(isType('hello'));
      for (let i = 0; i < 20; i++) {
        client.send({ v: 1, type: 'ping', nonce: `n${i}` });
      }
      await client.waitFor(isType('error'));
      await delay(200);
      const pongs = client.ofType('pong').length;
      assert.ok(pongs >= 5 && pongs <= 6, `pongs: ${pongs}`);
      assert.equal(client.ofType('error').filter((e) => e.code === 'RATE_LIMITED').length, 1);
      assert.equal(client.ws.readyState, client.ws.OPEN);
      await client.close();
    } finally {
      await ts.server.stop();
    }
  });
});

describe('heartbeat', () => {
  it('terminates clients that stop answering pings and keeps responsive ones', async () => {
    const ts = await startTestServer({ heartbeatIntervalMs: 150 });
    try {
      const silent = await TestClient.connect(ts.address.streamUrl, { autoPong: false });
      const healthy = await TestClient.connect(ts.address.streamUrl);
      const closed = await silent.closed;
      assert.equal(closed.code, 1006, 'terminated without a close frame');
      await delay(400);
      assert.equal(healthy.ws.readyState, healthy.ws.OPEN);
      assert.equal(ts.server.stats().clients, 1);
      await healthy.close();
    } finally {
      await ts.server.stop();
    }
  });
});

describe('graceful shutdown', () => {
  it('closes clients with 1001 and releases timers, listeners and the port', async () => {
    const ts = await startTestServer();
    const a = await TestClient.connect(ts.address.streamUrl);
    const b = await TestClient.connect(ts.address.streamUrl);
    a.send(liveSubscribe('x'));
    b.send(liveSubscribe('y', { districts: ['Şişli'] }));
    await Promise.all([a.waitFor(isType('observations', 'x')), b.waitFor(isType('observations', 'y'))]);
    const before = ts.server.stats();
    assert.equal(before.clockRunning, true);
    assert.equal(before.heartbeatRunning, true);
    assert.equal(before.worldListeners, 2, 'history recorder + live fan-out');

    await ts.server.stop();
    const [closedA, closedB] = await Promise.all([a.closed, b.closed]);
    assert.equal(closedA.code, 1001);
    assert.equal(closedB.code, 1001);
    assert.deepEqual(ts.server.stats(), {
      state: 'stopped',
      clients: 0,
      liveSubscriptions: 0,
      droppedMessages: 0,
      overloadDisconnects: 0,
      worldListeners: 0,
      clockRunning: false,
      heartbeatRunning: false,
    });
    await assert.rejects(fetch(ts.address.healthUrl));
    await ts.server.stop(); // idempotent
  });

  it('fails clearly when the port is already in use', async () => {
    const first = await startTestServer();
    try {
      await assert.rejects(startTestServer({ port: first.address.port }), /already in use/);
    } finally {
      await first.server.stop();
    }
  });
});
