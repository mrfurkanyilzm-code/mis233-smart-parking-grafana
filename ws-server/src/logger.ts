/**
 * Minimal structured logger: one JSON object per line.
 *
 * Log records describe server events (connections, subscriptions, errors). They never contain
 * observation payloads or secrets.
 */
import type { LogLevel } from './config.ts';

export type LogFields = Readonly<Record<string, unknown>>;

export interface Logger {
  debug(event: string, fields?: LogFields): void;
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
}

export interface LoggerOptions {
  level: LogLevel;
  /** Receives each formatted line (without trailing newline). Defaults to stdout/stderr. */
  write?: (line: string, level: LogLevel) => void;
  now?: () => number;
}

const SEVERITY: Readonly<Record<LogLevel, number>> = { debug: 10, info: 20, warn: 30, error: 40 };

export function createLogger(options: LoggerOptions): Logger {
  const threshold = SEVERITY[options.level];
  const now = options.now ?? Date.now;
  const write =
    options.write ??
    ((line: string, level: LogLevel) => {
      (level === 'warn' || level === 'error' ? process.stderr : process.stdout).write(`${line}\n`);
    });

  const log = (level: LogLevel, event: string, fields: LogFields = {}): void => {
    if (SEVERITY[level] < threshold) {
      return;
    }
    const record: Record<string, unknown> = { time: new Date(now()).toISOString(), level, event };
    for (const [key, value] of Object.entries(fields)) {
      record[key] = value instanceof Error ? { name: value.name, message: value.message } : value;
    }
    write(safeStringify(record), level);
  };

  return {
    debug: (event, fields) => log('debug', event, fields),
    info: (event, fields) => log('info', event, fields),
    warn: (event, fields) => log('warn', event, fields),
    error: (event, fields) => log('error', event, fields),
  };
}

/** A logger that discards everything (used by tests). */
export const silentLogger: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

function safeStringify(record: Record<string, unknown>): string {
  try {
    return JSON.stringify(record);
  } catch {
    return JSON.stringify({ time: record['time'], level: record['level'], event: record['event'], note: 'unserialisable fields' });
  }
}
