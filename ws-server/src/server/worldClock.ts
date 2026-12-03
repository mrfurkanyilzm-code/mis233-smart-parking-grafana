/**
 * Drives the shared simulation world in real time.
 *
 * A single self-correcting timer fires just after each wall-clock second boundary and advances
 * the world to "now". If the event loop was delayed, advanceTo() replays every missed tick in
 * order, so timestamps never skip. There is exactly one timer regardless of the client count.
 */
import type { AdvanceResult, SimulationWorld } from '../simulation/engine.ts';
import { TICK_MS } from '../simulation/schedule.ts';

/** Small offset so the timer fires after (never before) the tick boundary. */
const BOUNDARY_SLACK_MS = 5;

export class WorldClock {
  private timer: NodeJS.Timeout | null = null;
  private readonly world: SimulationWorld;
  private readonly onAdvance: (result: AdvanceResult) => void;
  private readonly onError: (error: unknown) => void;
  private readonly now: () => number;

  constructor(
    world: SimulationWorld,
    handlers: { onAdvance: (result: AdvanceResult) => void; onError: (error: unknown) => void },
    now: () => number = Date.now
  ) {
    this.world = world;
    this.onAdvance = handlers.onAdvance;
    this.onError = handlers.onError;
    this.now = now;
  }

  get running(): boolean {
    return this.timer !== null;
  }

  start(): void {
    if (this.timer === null) {
      this.schedule();
    }
  }

  stop(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private schedule(): void {
    const now = this.now();
    const delay = TICK_MS - (now % TICK_MS) + BOUNDARY_SLACK_MS;
    this.timer = setTimeout(() => {
      try {
        this.onAdvance(this.world.advanceTo(this.now()));
      } catch (error) {
        // A failure in one tick must not stop the clock for every other client.
        this.onError(error);
      }
      if (this.timer !== null) {
        this.schedule();
      }
    }, delay);
  }
}
