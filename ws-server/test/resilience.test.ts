/**
 * Phase F: cleanup and resource bounds under churn and slow consumers.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { Socket } from 'node:net';
import { WebSocket } from 'ws';

import { delay, eventually, startTestServer, TestClient, type TestServer } from './helpers.ts';

const liveSubscribe = (id: string, extra: Record<string, unknown> = {}) => ({
  v: 1,
  type: 'subscribe',
  id,
  mode: 'live',
  districts: 'all',
  intervalMs: 1000,
  ...extra,
});

describe('cleanup under connection churn', () => {
  let ts: TestServer;
  before(async () => {
    ts = await startTestServer({ maxClients: 500 });
  });
  after(() => ts.server.stop());

  it('returns to the idle baseline after 120 connect / subscribe / disconnect cycles', async () => {
    const baseline = ts.server.stats();
    assert.equal(baseline.clients, 0);

    for (let batch = 0; batch < 6; batch++) {
      const clients = await Promise.all(Array.from({ length: 20 }, () => TestClient.connect(ts.address.streamUrl)));
      clients.forEach((client, i) =>
        client.send(liveSubscribe(`c${i}`, { history: { fromMs: Date.now() - 600_000, toMs: Date.now() } }))
      );
      await Promise.all(clients.map((client) => client.waitFor((m) => m.type === 'history')));
      assert.equal(ts.server.stats().liveSubscriptions, 20);
      // Half close cleanly, half drop the TCP connection without a close handshake.
      await Promise.all(
        clients.map((client, i) => {
          if (i % 2 === 0) {
            return client.close();
          }
          client.ws.terminate();
          return client.closed;
        })
      );
      await eventually(() => ts.server.stats().clients === 0, 3000);
    }

    const final = ts.server.stats();
    assert.deepEqual(
      { clients: final.clients, liveSubscriptions: final.liveSubscriptions, worldListeners: final.worldListeners },
      { clients: 0, liveSubscriptions: 0, worldListeners: baseline.worldListeners }
    );
    assert.equal(final.clockRunning, true);
  });
});

describe('cleanup under subscription churn on one connection', () => {
  let ts: TestServer;
  before(async () => {
    ts = await startTestServer({ rateLimit: { capacity: 1000, refillPerSecond: 1000 } });
  });
  after(() => ts.server.stop());

  it('keeps no subscription after 200 subscribe / unsubscribe cycles', async () => {
    const client = await TestClient.connect(ts.address.streamUrl);
    for (let i = 0; i < 200; i++) {
      client.send(liveSubscribe(`s${i}`, { districts: i % 2 === 0 ? 'all' : ['Levent'] }));
      client.send({ v: 1, type: 'unsubscribe', id: `s${i}` });
    }
    await client.waitForCount((m) => m.type === 'unsubscribed', 200, 10_000);
    assert.equal(client.ofType('error').length, 0);
    assert.equal(ts.server.stats().liveSubscriptions, 0);
    // No further live updates arrive for any of the removed subscriptions.
    const before = client.ofType('observations').length;
    await delay(1500);
    assert.equal(client.ofType('observations').length, before);
    await client.close();
  });
});

describe('backpressure (slow consumer)', () => {
  let ts: TestServer;
  before(async () => {
    // A full day of history makes large snapshot replies that fill the TCP buffers quickly.
    ts = await startTestServer({ historyMinutes: 1440, backpressureBytes: 64 * 1024 });
  });
  after(() => ts.server.stop());

  it('skips live updates for a client that stops reading, without affecting other clients', async () => {
    const slow = await TestClient.connect(ts.address.streamUrl);
    const healthy = await TestClient.connect(ts.address.streamUrl);
    healthy.send(liveSubscribe('h'));
    slow.send(liveSubscribe('live'));
    await slow.waitFor((m) => m.type === 'observations');

    // Stop reading on the slow client's TCP socket, then request large snapshots (never dropped).
    const socket = (slow.ws as unknown as { _socket: Socket })._socket;
    socket.pause();
    const now = Date.now();
    for (let i = 0; i < 5; i++) {
      slow.send({
        v: 1,
        type: 'subscribe',
        id: `snap${i}`,
        mode: 'snapshot',
        districts: 'all',
        history: { fromMs: now - 86_400_000, toMs: now, maxRows: 10_000 },
      });
    }

    await eventually(() => ts.server.stats().droppedMessages > 0, 8000);
    const health = (await (await fetch(ts.address.healthUrl)).json()) as { droppedMessages: number };
    assert.ok(health.droppedMessages > 0);

    // The healthy client keeps receiving every tick meanwhile.
    const received = healthy.ofType('observations').length;
    await delay(2200);
    assert.ok(healthy.ofType('observations').length >= received + 2);

    // Once the slow client reads again it receives the queued snapshots and live updates resume.
    socket.resume();
    await slow.waitForCount((m) => m.type === 'history', 5, 20_000);
    const liveBefore = slow.ofType('observations').length;
    await eventually(() => slow.ofType('observations').length > liveBefore, 5000);
    assert.equal(slow.ws.readyState, WebSocket.OPEN);

    await Promise.all([slow.close(), healthy.close()]);
  });
});
