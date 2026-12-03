import { FIELD_NAMES } from '../contract/observation';
import { observationsAt } from '../test-utils/fakeServer';
import { DEFAULT_ENDPOINT, DEFAULT_QUERY } from '../types';
import { filterObservations, selectFields, serverDistricts } from './filter';
import { isContractComplete, resolveQuery } from './normalize';
import { facilitiesFor, formatApproxDuration, liveRetentionMs } from './retention';
import { checkEndpoint, resolveConnectionSettings } from './settings';
import { LIVE_TOLERANCE_MS, resolveTimeWindow } from './timeWindow';

describe('resolveQuery', () => {
  it('applies the documented defaults (AI-panel compatible)', () => {
    const result = resolveQuery({ refId: 'A' });
    expect(result).toEqual({ ok: true, query: { refId: 'A', ...DEFAULT_QUERY } });
    expect(DEFAULT_QUERY.metric).toBe('all');
  });

  it('accepts every allowed interval and rejects others', () => {
    for (const intervalMs of [1000, 2000, 5000, 10000, 30000, 60000]) {
      expect(resolveQuery({ refId: 'A', intervalMs }).ok).toBe(true);
    }
    for (const intervalMs of [0, 500, 3000, 120000, 1000.5]) {
      const result = resolveQuery({ refId: 'A', intervalMs });
      expect(result).toEqual({ ok: false, message: expect.stringContaining('Update interval') });
    }
  });

  it('rejects unknown districts, metrics, modes and out-of-range row limits instead of replacing them', () => {
    expect(resolveQuery({ refId: 'A', district: 'Üsküdar' as never })).toMatchObject({ ok: false });
    expect(resolveQuery({ refId: 'A', metric: 'co2' as never })).toMatchObject({ ok: false });
    expect(resolveQuery({ refId: 'A', mode: 'replay' as never })).toMatchObject({ ok: false });
    expect(resolveQuery({ refId: 'A', maxRows: 99 })).toMatchObject({ ok: false });
    expect(resolveQuery({ refId: 'A', maxRows: 10_001 })).toMatchObject({ ok: false });
    expect(resolveQuery({ refId: 'A', maxRows: 100 })).toMatchObject({ ok: true });
  });

  it('NFC-normalises district names (decomposed Turkish characters)', () => {
    const decomposed = 'Şişli'.normalize('NFD');
    expect(decomposed).not.toBe('Şişli');
    expect(resolveQuery({ refId: 'A', district: decomposed as never })).toMatchObject({
      ok: true,
      query: { district: 'Şişli' },
    });
  });

  it('marks only the all-metrics output as contract complete', () => {
    expect(isContractComplete('all')).toBe(true);
    expect(isContractComplete('pm25')).toBe(false);
  });
});

describe('checkEndpoint / resolveConnectionSettings', () => {
  it('accepts ws and wss URLs and flags unencrypted remote hosts', () => {
    expect(checkEndpoint(DEFAULT_ENDPOINT)).toEqual({ ok: true, url: DEFAULT_ENDPOINT, insecureRemote: false });
    expect(checkEndpoint('ws://localhost:8080/v1/stream')).toMatchObject({ ok: true, insecureRemote: false });
    expect(checkEndpoint('ws://[::1]:8080/v1/stream')).toMatchObject({ ok: true, insecureRemote: false });
    expect(checkEndpoint('ws://192.168.1.10:8080/v1/stream')).toMatchObject({ ok: true, insecureRemote: true });
    expect(checkEndpoint('wss://mobility.example.org/v1/stream')).toMatchObject({ ok: true, insecureRemote: false });
  });

  it.each([
    ['', 'required'],
    ['   ', 'required'],
    ['not a url', 'not a valid URL'],
    ['http://127.0.0.1:8080/v1/stream', 'ws:// or wss://'],
    ['ws://user:secret@127.0.0.1:8080/v1/stream', 'Credentials'],
    ['ws://127.0.0.1:8080/v1/stream#x', 'fragment'],
  ])('rejects %j', (url, message) => {
    expect(checkEndpoint(url)).toEqual({ ok: false, message: expect.stringContaining(message) });
  });

  it('uses defaults when nothing is configured', () => {
    expect(resolveConnectionSettings(undefined)).toEqual({
      ok: true,
      settings: {
        wsUrl: DEFAULT_ENDPOINT,
        connectTimeoutMs: 5000,
        autoReconnect: true,
        maxReconnectDelayMs: 30_000,
        maxReconnectAttempts: 0,
      },
    });
  });

  it('reports every invalid numeric setting', () => {
    const result = resolveConnectionSettings({
      connectTimeoutMs: 10,
      maxReconnectDelayMs: 1e9,
      maxReconnectAttempts: -1,
    });
    expect(result.ok).toBe(false);
    const message = (result as { message: string }).message;
    expect(message).toContain('Connection timeout');
    expect(message).toContain('Maximum reconnect delay');
    expect(message).toContain('Maximum reconnect attempts');
  });
});

describe('resolveTimeWindow (plan R7)', () => {
  const now = 1_796_238_000_000;
  const hour = 3_600_000;

  it('live range that includes now → history up to now, then a sliding window of the range width', () => {
    expect(resolveTimeWindow(now - hour, now, now, 'live')).toEqual({
      kind: 'live',
      historyFromMs: now - hour,
      historyToMs: now,
      windowMs: hour,
    });
  });

  it('treats a range ending within the tolerance as live', () => {
    expect(resolveTimeWindow(now - hour, now - LIVE_TOLERANCE_MS, now, 'live').kind).toBe('live');
    expect(resolveTimeWindow(now - hour, now - LIVE_TOLERANCE_MS - 1, now, 'live')).toEqual({
      kind: 'snapshot',
      fromMs: now - hour,
      toMs: now - LIVE_TOLERANCE_MS - 1,
      reason: 'range-in-past',
    });
  });

  it('snapshot respects the range and clamps its end to now', () => {
    expect(resolveTimeWindow(now - 2 * hour, now - hour, now, 'snapshot')).toEqual({
      kind: 'snapshot',
      fromMs: now - 2 * hour,
      toMs: now - hour,
      reason: 'requested',
    });
    expect(resolveTimeWindow(now - hour, now + hour, now, 'snapshot')).toMatchObject({ toMs: now });
  });

  it('a range starting in the future or an inverted range is empty', () => {
    expect(resolveTimeWindow(now + 1, now + hour, now, 'live')).toEqual({ kind: 'empty', reason: 'range-in-future' });
    expect(resolveTimeWindow(now + 1, now + hour, now, 'snapshot')).toEqual({
      kind: 'empty',
      reason: 'range-in-future',
    });
    expect(resolveTimeWindow(now, now - 1, now, 'live')).toEqual({ kind: 'empty', reason: 'invalid-range' });
    expect(resolveTimeWindow(Number.NaN, now, now, 'live')).toEqual({ kind: 'empty', reason: 'invalid-range' });
  });
});

describe('filter helpers', () => {
  const rows = [...observationsAt(1_000_000), ...observationsAt(1_060_000)];

  it('selects all seven fields, or identity fields plus one metric', () => {
    expect(selectFields('all')).toEqual(FIELD_NAMES);
    expect(selectFields('pm25')).toEqual(['time', 'district', 'lot_name', 'pm25']);
  });

  it('filters by district and inclusive time bounds', () => {
    expect(filterObservations(rows, { district: 'all' })).toHaveLength(16);
    const levent = filterObservations(rows, { district: 'Levent' });
    expect(levent).toHaveLength(4);
    expect(levent.every((o) => o.district === 'Levent')).toBe(true);
    expect(filterObservations(rows, { district: 'all', fromMs: 1_060_000 })).toHaveLength(8);
    expect(filterObservations(rows, { district: 'all', toMs: 1_000_000 })).toHaveLength(8);
    expect(filterObservations(rows, { district: 'Kadıköy', fromMs: 2_000_000 })).toEqual([]);
  });

  it('maps a district selection to the server subscription format', () => {
    expect(serverDistricts('all')).toBe('all');
    expect(serverDistricts('Şişli')).toEqual(['Şişli']);
  });
});

describe('live retention hint', () => {
  it('counts the facilities per update from the contract', () => {
    expect(facilitiesFor('all')).toBe(8);
    expect(facilitiesFor('Levent')).toBe(2);
  });

  it('converts Max rows into the duration of live updates it can hold', () => {
    expect(liveRetentionMs(2000, 'all', 5000)).toBe(250 * 5000);
    expect(liveRetentionMs(10000, 'all', 1000)).toBe(1250 * 1000);
    expect(liveRetentionMs(101, 'Şişli', 60000)).toBe(50 * 60000);
    expect(liveRetentionMs(7, 'all', 1000)).toBeNull();
  });

  it('formats approximate durations', () => {
    expect(formatApproxDuration(45_000)).toBe('45 s');
    expect(formatApproxDuration(119_000)).toBe('119 s');
    expect(formatApproxDuration(1_250_000)).toBe('21 min');
    expect(formatApproxDuration(2 * 3_600_000)).toBe('2 h');
    expect(formatApproxDuration(5_000 * 60_000)).toBe('3.5 d');
  });
});
