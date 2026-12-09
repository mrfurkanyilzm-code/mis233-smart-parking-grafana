/**
 * Server configuration: defaults, environment-variable parsing and validation.
 *
 * Defaults are safe for local development: the server binds to the IPv4 loopback interface only
 * and accepts browser connections from the local Grafana origins.
 */
import { isIP } from 'node:net';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface ServerConfig {
  /** Interface to bind. Default 127.0.0.1 (loopback only). */
  host: string;
  /** TCP port. 0 selects a free ephemeral port (used by tests). */
  port: number;
  /** Seed of the deterministic simulation. */
  seed: number;
  /** Minutes of minute-resolution history kept in memory and back-filled at start-up. */
  historyMinutes: number;
  /** Browser origins allowed to open a WebSocket connection. */
  allowedOrigins: readonly string[];
  /**
   * Accept connections without an Origin header. Browsers always send Origin, so this only
   * affects non-browser local tools (Node scripts, CLI clients).
   */
  allowMissingOrigin: boolean;
  maxClients: number;
  maxSubscriptionsPerClient: number;
  /** Upper bound for rows returned in one history response. */
  maxHistoryRows: number;
  /** Default rows returned in a history response when the client does not specify maxRows. */
  defaultHistoryRows: number;
  /** Maximum size of one incoming WebSocket message in bytes. */
  maxPayloadBytes: number;
  /** Interval of protocol-level ping/pong checks used to drop dead connections. */
  heartbeatIntervalMs: number;
  /** Token-bucket rate limit for incoming client messages. */
  rateLimit: { capacity: number; refillPerSecond: number };
  /** Outgoing buffer size above which live updates to a slow client are skipped. */
  backpressureBytes: number;
  /**
   * Hard limit for one client's unsent data. A message that is never skipped (history, snapshot,
   * acknowledgements) and would take the buffer above this limit closes the connection instead.
   */
  maxBufferedBytes: number;
  /** Time allowed for clients to close during shutdown before they are terminated. */
  shutdownTimeoutMs: number;
  logLevel: LogLevel;
}

export const WS_PATH = '/v1/stream';
export const HEALTH_PATH = '/healthz';

export const DEFAULT_CONFIG: Readonly<ServerConfig> = Object.freeze({
  host: '127.0.0.1',
  port: 8080,
  seed: 233,
  historyMinutes: 360,
  allowedOrigins: Object.freeze(['http://localhost:3000', 'http://127.0.0.1:3000']),
  allowMissingOrigin: true,
  maxClients: 50,
  maxSubscriptionsPerClient: 10,
  maxHistoryRows: 10_000,
  defaultHistoryRows: 2_000,
  maxPayloadBytes: 16 * 1024,
  heartbeatIntervalMs: 30_000,
  rateLimit: Object.freeze({ capacity: 20, refillPerSecond: 5 }),
  backpressureBytes: 1024 * 1024,
  // Above the largest legitimate burst: a full rate-limit burst (20 messages) of maximum-size history
  // replies (10 000 rows ≈ 1.7 MB each) is about 35 MB.
  maxBufferedBytes: 48 * 1024 * 1024,
  shutdownTimeoutMs: 3_000,
  logLevel: 'info',
});

export const LIMITS = Object.freeze({
  historyMinutes: { min: 1, max: 1440 },
  maxClients: { min: 1, max: 500 },
  maxSubscriptionsPerClient: { min: 1, max: 50 },
});

export class ConfigError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Invalid server configuration:\n  - ${issues.join('\n  - ')}`);
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

export interface LoadedConfig {
  config: ServerConfig;
  /** Non-fatal observations about the configuration (e.g. non-loopback binding). */
  warnings: string[];
}

type Env = Readonly<Record<string, string | undefined>>;

/**
 * Builds the configuration from environment variables:
 * WS_HOST, WS_PORT, SIM_SEED, HISTORY_MINUTES, ALLOWED_ORIGINS (comma separated),
 * ALLOW_MISSING_ORIGIN (true/false), MAX_CLIENTS, MAX_SUBSCRIPTIONS_PER_CLIENT, LOG_LEVEL.
 * Throws ConfigError listing every invalid value.
 */
export function loadConfig(env: Env = process.env): LoadedConfig {
  const issues: string[] = [];
  const warnings: string[] = [];

  const host = readString(env, 'WS_HOST') ?? DEFAULT_CONFIG.host;
  if (isIP(host) === 0 && host !== 'localhost') {
    issues.push(`WS_HOST must be an IP address or "localhost" (got "${host}")`);
  } else if (!isLoopback(host)) {
    warnings.push(
      `WS_HOST=${host} is not a loopback address. The server has no authentication; do not expose it to untrusted networks.`
    );
  }

  const port = readInteger(env, 'WS_PORT', DEFAULT_CONFIG.port, 0, 65_535, issues);
  const seed = readInteger(env, 'SIM_SEED', DEFAULT_CONFIG.seed, 0, 0xffffffff, issues);
  const historyMinutes = readInteger(
    env,
    'HISTORY_MINUTES',
    DEFAULT_CONFIG.historyMinutes,
    LIMITS.historyMinutes.min,
    LIMITS.historyMinutes.max,
    issues
  );
  const maxClients = readInteger(
    env,
    'MAX_CLIENTS',
    DEFAULT_CONFIG.maxClients,
    LIMITS.maxClients.min,
    LIMITS.maxClients.max,
    issues
  );
  const maxSubscriptionsPerClient = readInteger(
    env,
    'MAX_SUBSCRIPTIONS_PER_CLIENT',
    DEFAULT_CONFIG.maxSubscriptionsPerClient,
    LIMITS.maxSubscriptionsPerClient.min,
    LIMITS.maxSubscriptionsPerClient.max,
    issues
  );

  let allowedOrigins = DEFAULT_CONFIG.allowedOrigins;
  const rawOrigins = readString(env, 'ALLOWED_ORIGINS');
  if (rawOrigins !== undefined) {
    const list = rawOrigins
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0);
    const invalid = list.filter((origin) => !isValidOrigin(origin));
    if (list.length === 0) {
      issues.push('ALLOWED_ORIGINS must contain at least one origin');
    } else if (invalid.length > 0) {
      issues.push(`ALLOWED_ORIGINS contains invalid origins (expected e.g. http://localhost:3000): ${invalid.join(', ')}`);
    } else {
      allowedOrigins = Object.freeze([...new Set(list)]);
    }
  }

  let allowMissingOrigin = DEFAULT_CONFIG.allowMissingOrigin;
  const rawAllowMissing = readString(env, 'ALLOW_MISSING_ORIGIN');
  if (rawAllowMissing !== undefined) {
    if (rawAllowMissing === 'true' || rawAllowMissing === 'false') {
      allowMissingOrigin = rawAllowMissing === 'true';
    } else {
      issues.push('ALLOW_MISSING_ORIGIN must be "true" or "false"');
    }
  }

  let logLevel = DEFAULT_CONFIG.logLevel;
  const rawLevel = readString(env, 'LOG_LEVEL');
  if (rawLevel !== undefined) {
    if (isLogLevel(rawLevel)) {
      logLevel = rawLevel;
    } else {
      issues.push('LOG_LEVEL must be one of: debug, info, warn, error');
    }
  }

  if (issues.length > 0) {
    throw new ConfigError(issues);
  }

  return {
    config: {
      ...DEFAULT_CONFIG,
      host,
      port,
      seed,
      historyMinutes,
      allowedOrigins,
      allowMissingOrigin,
      maxClients,
      maxSubscriptionsPerClient,
      logLevel,
    },
    warnings,
  };
}

export function isLoopback(host: string): boolean {
  return host === 'localhost' || host === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

function isValidOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === origin;
  } catch {
    return false;
  }
}

function isLogLevel(value: string): value is LogLevel {
  return value === 'debug' || value === 'info' || value === 'warn' || value === 'error';
}

function readString(env: Env, name: string): string | undefined {
  const value = env[name]?.trim();
  return value === undefined || value === '' ? undefined : value;
}

function readInteger(env: Env, name: string, fallback: number, min: number, max: number, issues: string[]): number {
  const raw = readString(env, name);
  if (raw === undefined) {
    return fallback;
  }
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < min || value > max) {
    issues.push(`${name} must be an integer between ${min} and ${max} (got "${raw}")`);
    return fallback;
  }
  return value;
}
