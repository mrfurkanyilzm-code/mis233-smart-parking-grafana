import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createLogger } from '../src/logger.ts';
import { TokenBucket } from '../src/server/rateLimit.ts';

describe('TokenBucket', () => {
  it('allows a burst up to capacity, then limits', () => {
    let now = 0;
    const bucket = new TokenBucket(3, 1, () => now);
    assert.deepEqual([bucket.tryRemove(), bucket.tryRemove(), bucket.tryRemove(), bucket.tryRemove()], [true, true, true, false]);
    now = 999;
    assert.equal(bucket.tryRemove(), false);
    now = 1000;
    assert.equal(bucket.tryRemove(), true);
  });

  it('never refills above capacity', () => {
    let now = 0;
    const bucket = new TokenBucket(2, 10, () => now);
    now = 60_000;
    assert.deepEqual([bucket.tryRemove(), bucket.tryRemove(), bucket.tryRemove()], [true, true, false]);
  });

  it('rejects invalid parameters', () => {
    assert.throws(() => new TokenBucket(0, 1));
    assert.throws(() => new TokenBucket(1, 0));
  });
});

describe('structured logger', () => {
  it('writes one JSON object per line and filters by level', () => {
    const lines: Array<[string, string]> = [];
    const logger = createLogger({ level: 'info', now: () => 0, write: (line, level) => lines.push([line, level]) });
    logger.debug('hidden');
    logger.info('client_connected', { clientId: 'abc', clients: 1 });
    logger.error('failed', { error: new Error('boom') });
    assert.equal(lines.length, 2);
    assert.deepEqual(JSON.parse(lines[0]?.[0] ?? ''), {
      time: '1970-01-01T00:00:00.000Z',
      level: 'info',
      event: 'client_connected',
      clientId: 'abc',
      clients: 1,
    });
    assert.deepEqual(JSON.parse(lines[1]?.[0] ?? '').error, { name: 'Error', message: 'boom' });
    assert.equal(lines[1]?.[1], 'error');
  });

  it('survives unserialisable fields', () => {
    const lines: string[] = [];
    const logger = createLogger({ level: 'debug', write: (line) => lines.push(line) });
    const circular: Record<string, unknown> = {};
    circular['self'] = circular;
    logger.warn('weird', { circular });
    assert.equal(JSON.parse(lines[0] ?? '').event, 'weird');
  });
});
