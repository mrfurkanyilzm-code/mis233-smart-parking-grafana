import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';

import { ConfigError, DEFAULT_CONFIG, isLoopback, loadConfig } from '../src/config.ts';
import { SERVER_VERSION } from '../src/version.ts';

describe('loadConfig', () => {
  it('uses safe local defaults when no variables are set', () => {
    const { config, warnings } = loadConfig({});
    assert.equal(config.host, '127.0.0.1');
    assert.equal(config.port, 8080);
    assert.deepEqual(config.allowedOrigins, ['http://localhost:3000', 'http://127.0.0.1:3000']);
    assert.equal(config.historyMinutes, 360);
    assert.equal(config.maxPayloadBytes, 16 * 1024);
    assert.deepEqual(warnings, []);
  });

  it('reads valid overrides from the environment', () => {
    const { config } = loadConfig({
      WS_HOST: '127.0.0.1',
      WS_PORT: '9090',
      SIM_SEED: '42',
      HISTORY_MINUTES: '1440',
      ALLOWED_ORIGINS: ' http://localhost:3000 , https://grafana.example.org ',
      ALLOW_MISSING_ORIGIN: 'false',
      MAX_CLIENTS: '5',
      MAX_SUBSCRIPTIONS_PER_CLIENT: '3',
      LOG_LEVEL: 'debug',
    });
    assert.equal(config.port, 9090);
    assert.equal(config.seed, 42);
    assert.equal(config.historyMinutes, 1440);
    assert.deepEqual(config.allowedOrigins, ['http://localhost:3000', 'https://grafana.example.org']);
    assert.equal(config.allowMissingOrigin, false);
    assert.equal(config.maxClients, 5);
    assert.equal(config.maxSubscriptionsPerClient, 3);
    assert.equal(config.logLevel, 'debug');
  });

  it('reports every invalid value at once', () => {
    try {
      loadConfig({
        WS_PORT: 'abc',
        HISTORY_MINUTES: '5000',
        SIM_SEED: '-1',
        LOG_LEVEL: 'loud',
        ALLOWED_ORIGINS: 'localhost:3000',
        ALLOW_MISSING_ORIGIN: 'yes',
        MAX_CLIENTS: '0',
      });
      assert.fail('expected ConfigError');
    } catch (error) {
      assert.ok(error instanceof ConfigError);
      assert.equal(error.issues.length, 7);
      assert.match(error.message, /WS_PORT/);
      assert.match(error.message, /HISTORY_MINUTES/);
    }
  });

  it('rejects host names other than localhost and warns about non-loopback binding', () => {
    assert.throws(() => loadConfig({ WS_HOST: 'example.com' }), ConfigError);
    const { warnings } = loadConfig({ WS_HOST: '0.0.0.0' });
    assert.equal(warnings.length, 1);
    assert.match(warnings[0] ?? '', /not a loopback address/);
  });

  it('accepts port 0 (ephemeral) and fractional values are rejected', () => {
    assert.equal(loadConfig({ WS_PORT: '0' }).config.port, 0);
    assert.throws(() => loadConfig({ WS_PORT: '80.5' }), ConfigError);
  });

  it('recognises loopback addresses', () => {
    assert.ok(isLoopback('127.0.0.1'));
    assert.ok(isLoopback('::1'));
    assert.ok(isLoopback('localhost'));
    assert.equal(isLoopback('0.0.0.0'), false);
    assert.equal(isLoopback('192.168.1.10'), false);
  });

  it('keeps the default configuration immutable', () => {
    assert.ok(Object.isFrozen(DEFAULT_CONFIG));
  });
});

describe('version', () => {
  it('matches package.json', () => {
    const pkg = JSON.parse(readFileSync(resolve(import.meta.dirname, '../package.json'), 'utf8')) as { version: string };
    assert.equal(SERVER_VERSION, pkg.version);
  });
});
