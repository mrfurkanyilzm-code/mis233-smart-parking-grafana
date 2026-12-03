/**
 * Token-bucket rate limiter for incoming client messages.
 * Allows short bursts up to `capacity` while limiting the sustained rate to `refillPerSecond`.
 */
export class TokenBucket {
  private tokens: number;
  private last: number;
  private readonly capacity: number;
  private readonly refillPerMs: number;
  private readonly now: () => number;

  constructor(capacity: number, refillPerSecond: number, now: () => number = Date.now) {
    if (!(capacity > 0) || !(refillPerSecond > 0)) {
      throw new Error('Token bucket capacity and refill rate must be positive');
    }
    this.capacity = capacity;
    this.refillPerMs = refillPerSecond / 1000;
    this.now = now;
    this.tokens = capacity;
    this.last = now();
  }

  /** Consumes one token if available. Returns false when the caller is over the limit. */
  tryRemove(): boolean {
    const current = this.now();
    const elapsed = Math.max(0, current - this.last);
    this.last = current;
    this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.refillPerMs);
    if (this.tokens < 1) {
      return false;
    }
    this.tokens -= 1;
    return true;
  }
}
