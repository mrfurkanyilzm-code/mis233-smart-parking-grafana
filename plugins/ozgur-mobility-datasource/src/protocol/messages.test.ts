import { helloMessage, observationsAt } from '../test-utils/fakeServer';
import { backoffDelay } from '../transport/backoff';
import { isSupportedProtocol, parseServerMessage, pingMessage, subscribeMessage, unsubscribeMessage } from './messages';

const NOW = 1_796_238_000_000;
const text = (value: unknown) => JSON.stringify(value);

describe('parseServerMessage', () => {
  it('parses a hello and recognises the protocol', () => {
    const result = parseServerMessage(text(helloMessage()), NOW);
    expect(result.ok).toBe(true);
    if (result.ok && result.message.type === 'hello') {
      expect(isSupportedProtocol(result.message.hello)).toBe(true);
      expect(result.message.hello.lots).toHaveLength(8);
      expect(isSupportedProtocol({ ...result.message.hello, protocol: 'urban-mobility.v2' })).toBe(false);
    } else {
      throw new Error('expected hello');
    }
  });

  it('validates every observation and counts rejected ones without repairing them', () => {
    const [valid] = observationsAt(NOW - 60_000);
    const result = parseServerMessage(
      text({
        v: 1,
        type: 'observations',
        subscriptionId: 'q1',
        observations: [valid, { ...valid, pm25: 500 }, { ...valid, extra: 1 }, { ...valid, district: 'Üsküdar' }, null],
      }),
      NOW
    );
    expect(result).toEqual({
      ok: true,
      message: { type: 'observations', subscriptionId: 'q1', observations: [valid], rejected: 4 },
    });
  });

  it('parses history metadata', () => {
    const result = parseServerMessage(
      text({
        v: 1,
        type: 'history',
        subscriptionId: 'q1',
        observations: observationsAt(NOW - 60_000),
        truncated: true,
        available: { fromMs: NOW - 3_600_000, toMs: NOW },
      }),
      NOW
    );
    expect(result).toMatchObject({
      ok: true,
      message: { type: 'history', rejected: 0, truncated: true, available: { fromMs: NOW - 3_600_000, toMs: NOW } },
    });
  });

  it('parses error, pong and acknowledgement messages', () => {
    expect(
      parseServerMessage(text({ v: 1, type: 'error', code: 'BAD_MESSAGE', message: 'x', subscriptionId: 'q1' }))
    ).toEqual({
      ok: true,
      message: { type: 'error', code: 'BAD_MESSAGE', message: 'x', subscriptionId: 'q1' },
    });
    expect(parseServerMessage(text({ v: 1, type: 'pong', nonce: 'n', serverTime: 5 }))).toMatchObject({ ok: true });
    expect(parseServerMessage(text({ v: 1, type: 'subscribed', subscriptionId: 'q1' }))).toMatchObject({ ok: true });
  });

  it.each([
    ['binary frame', new ArrayBuffer(4)],
    ['invalid JSON', '{nope'],
    ['array', '[]'],
    ['wrong version', text({ v: 2, type: 'hello' })],
    ['unknown type', text({ v: 1, type: 'surprise' })],
    ['history without observations', text({ v: 1, type: 'history', subscriptionId: 'q1', available: {} })],
    ['observations without id', text({ v: 1, type: 'observations', observations: [] })],
    ['malformed hello', text({ v: 1, type: 'hello', protocol: 'urban-mobility.v1' })],
    ['malformed error', text({ v: 1, type: 'error', code: 1 })],
  ])('rejects %s', (_label, raw) => {
    expect(parseServerMessage(raw).ok).toBe(false);
  });
});

describe('client messages', () => {
  it('serialises subscribe, unsubscribe and ping', () => {
    expect(
      JSON.parse(subscribeMessage({ id: 'q1', mode: 'live', districts: ['Levent'], intervalMs: 5000, history: null }))
    ).toEqual({
      v: 1,
      type: 'subscribe',
      id: 'q1',
      mode: 'live',
      districts: ['Levent'],
      intervalMs: 5000,
    });
    expect(
      JSON.parse(
        subscribeMessage({
          id: 'q2',
          mode: 'snapshot',
          districts: 'all',
          history: { fromMs: 1, toMs: 2, maxRows: 100 },
        })
      )
    ).toEqual({
      v: 1,
      type: 'subscribe',
      id: 'q2',
      mode: 'snapshot',
      districts: 'all',
      history: { fromMs: 1, toMs: 2, maxRows: 100 },
    });
    expect(JSON.parse(unsubscribeMessage('q1'))).toEqual({ v: 1, type: 'unsubscribe', id: 'q1' });
    expect(JSON.parse(pingMessage('n1'))).toEqual({ v: 1, type: 'ping', nonce: 'n1' });
  });
});

describe('backoffDelay', () => {
  const options = { initialMs: 1000, maxMs: 30_000, jitter: 0.2 };

  it('grows exponentially without jitter at the midpoint', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map((n) => backoffDelay(n, options, () => 0.5))).toEqual([
      1000, 2000, 4000, 8000, 16000, 30000, 30000,
    ]);
  });

  it('applies ±20 % jitter and never exceeds the cap', () => {
    expect(backoffDelay(1, options, () => 0)).toBe(800);
    expect(backoffDelay(1, options, () => 0.999999)).toBe(1200);
    expect(backoffDelay(5, options, () => 0.999999)).toBe(19200);
    expect(backoffDelay(100, options, () => 0.999999)).toBe(30000);
    expect(backoffDelay(0, options, () => 0.5)).toBe(1000);
  });
});
