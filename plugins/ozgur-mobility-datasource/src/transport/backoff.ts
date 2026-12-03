/**
 * Exponential reconnect backoff with jitter.
 *
 * delay(n) = min(maxMs, initialMs · 2^(n−1)) · (1 − jitter + 2·jitter·r),  r ∈ [0, 1),
 * capped at maxMs. Jitter spreads out the reconnects of many browsers after a server restart.
 */
export interface BackoffOptions {
  initialMs: number;
  maxMs: number;
  /** Relative jitter in [0, 1). 0.2 = ±20 %. */
  jitter: number;
}

export const DEFAULT_BACKOFF: Readonly<Omit<BackoffOptions, 'maxMs'>> = Object.freeze({ initialMs: 1000, jitter: 0.2 });

/** Delay before reconnect attempt `attempt` (1-based). */
export function backoffDelay(attempt: number, options: BackoffOptions, random: () => number = Math.random): number {
  const n = Math.max(1, Math.floor(attempt));
  const base = Math.min(options.maxMs, options.initialMs * 2 ** Math.min(n - 1, 30));
  const factor = 1 - options.jitter + 2 * options.jitter * random();
  return Math.round(Math.min(options.maxMs, Math.max(0, base * factor)));
}
