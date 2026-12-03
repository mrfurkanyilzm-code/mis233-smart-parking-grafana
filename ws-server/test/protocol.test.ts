import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { parseClientMessage, type ParseResult } from '../src/protocol/parse.ts';

const LIMITS = { maxHistoryRows: 10_000 };

function parse(message: unknown): ParseResult {
  return parseClientMessage(typeof message === 'string' ? message : JSON.stringify(message), LIMITS);
}

function expectError(result: ParseResult, code: string): void {
  assert.equal(result.ok, false, JSON.stringify(result));
  if (!result.ok) {
    assert.equal(result.code, code, result.message);
  }
}

const LIVE = { v: 1, type: 'subscribe', id: 'panel-A.1', mode: 'live', districts: 'all', intervalMs: 5000 };

describe('parseClientMessage', () => {
  it('accepts a live subscription with optional history', () => {
    const result = parse({ ...LIVE, history: { fromMs: 1000, toMs: 2000, maxRows: 50 } });
    assert.deepEqual(result, {
      ok: true,
      message: { ...LIVE, history: { fromMs: 1000, toMs: 2000, maxRows: 50 } },
    });
    assert.ok(parse({ ...LIVE, history: null }).ok);
    assert.ok(parse(LIVE).ok);
  });

  it('accepts a snapshot subscription without an interval', () => {
    const result = parse({ v: 1, type: 'subscribe', id: 's', mode: 'snapshot', districts: ['Levent'], history: { fromMs: 0, toMs: 1 } });
    assert.ok(result.ok);
  });

  it('normalises district names to NFC and accepts a list', () => {
    const result = parse({ ...LIVE, districts: ['Şişli', 'Kadıköy'] });
    assert.ok(result.ok);
    if (result.ok && result.message.type === 'subscribe') {
      assert.deepEqual(result.message.districts, ['Şişli', 'Kadıköy']);
    }
  });

  it('accepts ping and unsubscribe', () => {
    assert.deepEqual(parse({ v: 1, type: 'ping', nonce: 'n1' }), { ok: true, message: { v: 1, type: 'ping', nonce: 'n1' } });
    assert.deepEqual(parse({ v: 1, type: 'unsubscribe', id: 'a' }), { ok: true, message: { v: 1, type: 'unsubscribe', id: 'a' } });
  });

  it('rejects malformed JSON and non-objects', () => {
    expectError(parse('{not json'), 'BAD_JSON');
    expectError(parse('[1,2]'), 'BAD_MESSAGE');
    expectError(parse('null'), 'BAD_MESSAGE');
  });

  it('rejects other protocol versions', () => {
    expectError(parse({ ...LIVE, v: 2 }), 'UNSUPPORTED_VERSION');
    expectError(parse({ type: 'ping', nonce: 'x' }), 'UNSUPPORTED_VERSION');
  });

  it('rejects unknown types and unknown fields', () => {
    expectError(parse({ v: 1, type: 'publish' }), 'BAD_MESSAGE');
    expectError(parse({ ...LIVE, extra: true }), 'BAD_MESSAGE');
    expectError(parse({ ...LIVE, history: { fromMs: 0, toMs: 1, limit: 5 } }), 'BAD_MESSAGE');
  });

  it('validates subscription ids', () => {
    expectError(parse({ ...LIVE, id: '' }), 'BAD_MESSAGE');
    expectError(parse({ ...LIVE, id: 'has space' }), 'BAD_MESSAGE');
    expectError(parse({ ...LIVE, id: 'x'.repeat(65) }), 'BAD_MESSAGE');
    expectError(parse({ v: 1, type: 'unsubscribe', id: 7 }), 'BAD_MESSAGE');
  });

  it('validates the interval and requires it for live mode', () => {
    for (const intervalMs of [0, 999, 1500, 120_000, '5000']) {
      expectError(parse({ ...LIVE, intervalMs }), 'INTERVAL_OUT_OF_RANGE');
    }
    const { intervalMs: _omit, ...withoutInterval } = LIVE;
    expectError(parse(withoutInterval), 'INTERVAL_OUT_OF_RANGE');
  });

  it('validates districts', () => {
    expectError(parse({ ...LIVE, districts: [] }), 'BAD_MESSAGE');
    expectError(parse({ ...LIVE, districts: ['Üsküdar'] }), 'BAD_MESSAGE');
    expectError(parse({ ...LIVE, districts: ['Levent', 'Levent'] }), 'BAD_MESSAGE');
    expectError(parse({ ...LIVE, districts: 'Levent' }), 'BAD_MESSAGE');
  });

  it('validates history ranges and row limits', () => {
    expectError(parse({ ...LIVE, history: { fromMs: 2000, toMs: 1000 } }), 'BAD_MESSAGE');
    expectError(parse({ ...LIVE, history: { fromMs: -1, toMs: 1000 } }), 'BAD_MESSAGE');
    expectError(parse({ ...LIVE, history: { fromMs: 1.5, toMs: 1000 } }), 'BAD_MESSAGE');
    expectError(parse({ ...LIVE, history: { fromMs: 0, toMs: 1, maxRows: 0 } }), 'BAD_MESSAGE');
    expectError(parse({ ...LIVE, history: { fromMs: 0, toMs: 1, maxRows: 10_001 } }), 'BAD_MESSAGE');
    expectError(parse({ v: 1, type: 'subscribe', id: 's', mode: 'snapshot', districts: 'all' }), 'BAD_MESSAGE');
  });

  it('echoes the subscription id in subscription errors', () => {
    const result = parse({ ...LIVE, id: 'sub-9', intervalMs: 3 });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.subscriptionId, 'sub-9');
    }
  });

  it('validates ping nonces', () => {
    expectError(parse({ v: 1, type: 'ping' }), 'BAD_MESSAGE');
    expectError(parse({ v: 1, type: 'ping', nonce: 'n'.repeat(65) }), 'BAD_MESSAGE');
  });
});
