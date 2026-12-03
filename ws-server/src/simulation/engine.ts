/**
 * Deterministic urban mobility simulation: one shared "world" advanced in fixed 1-second ticks.
 *
 * Determinism: for the same seed, start time and sequence of advanceTo() targets, the produced
 * observations are identical on every platform. History back-fill and live streaming are the
 * same continuous process (the world is simply advanced faster during back-fill).
 */
import { LOTS, METRIC_RANGES, type District, type LotDefinition, type Observation } from '../contract/observation.ts';
import {
  CRUISING,
  CRUISING_TRAFFIC_COUPLING,
  DEFAULT_MAX_CATCH_UP_STEPS,
  DISTRICT_PROFILES,
  DYNAMICS,
  LOT_PROFILES,
  OUTPUT_DECIMALS,
  PM25,
  type LotProfile,
  type MeanRevertingProcess,
} from './config.ts';
import { createRng, deriveSeed, type Rng } from './prng.ts';
import { clamp, demandIndex, istanbulLocalTime, lerp, logistic } from './profiles.ts';
import { TICK_MS, alignToTick } from './schedule.ts';

export interface SimulationOptions {
  /** 32-bit seed; identical seeds and start times reproduce identical worlds. */
  seed: number;
  /** Start of the simulated timeline (epoch ms). Floored to the tick grid. */
  startMs: number;
  /** Facilities to simulate. Defaults to the lots defined in the shared contract. */
  lots?: readonly LotDefinition[];
  /** Gaps longer than this many ticks re-anchor the world instead of replaying every tick. */
  maxCatchUpSteps?: number;
}

export interface AdvanceResult {
  /** Number of ticks simulated. */
  steps: number;
  /** True when the gap was too large and the world was re-anchored at the target time. */
  reanchored: boolean;
}

export type TickListener = (tickMs: number, observations: readonly Observation[]) => void;

interface LotState {
  readonly definition: LotDefinition;
  readonly profile: LotProfile;
  readonly rng: Rng;
  occupancy: number;
  traffic: number;
  cruisingNoise: number;
  pm25Noise: number;
}

const REGIONAL_STREAM_ID = 0;
const DT_S = TICK_MS / 1000;

export class SimulationWorld {
  readonly seed: number;
  private tick: number;
  private regionalDrift = 0;
  private readonly regionalRng: Rng;
  private readonly lots: LotState[];
  private readonly listeners = new Set<TickListener>();
  private readonly maxCatchUpSteps: number;

  constructor(options: SimulationOptions) {
    if (!Number.isInteger(options.seed)) {
      throw new Error('Simulation seed must be an integer');
    }
    if (!Number.isFinite(options.startMs)) {
      throw new Error('Simulation start time must be a finite epoch-millisecond value');
    }
    this.seed = options.seed >>> 0;
    this.tick = alignToTick(options.startMs);
    this.maxCatchUpSteps = options.maxCatchUpSteps ?? DEFAULT_MAX_CATCH_UP_STEPS;
    this.regionalRng = createRng(deriveSeed(this.seed, REGIONAL_STREAM_ID));

    const definitions = options.lots ?? LOTS;
    this.lots = definitions.map((definition, index) => {
      const profile = LOT_PROFILES[definition.lot_name];
      if (profile === undefined) {
        throw new Error(`No simulation profile configured for lot "${definition.lot_name}"`);
      }
      return {
        definition,
        profile,
        rng: createRng(deriveSeed(this.seed, index + 1)),
        occupancy: 0,
        traffic: 0,
        cruisingNoise: 0,
        pm25Noise: 0,
      };
    });
    this.warmStart();
  }

  /** Timestamp (epoch ms) of the current tick. */
  get currentTime(): number {
    return this.tick;
  }

  get lotCount(): number {
    return this.lots.length;
  }

  get listenerCount(): number {
    return this.listeners.size;
  }

  /**
   * Registers a listener called after every tick with that tick's observations.
   * Returns a function that removes the listener.
   */
  onTick(listener: TickListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Observations describing the world at the current tick (one per lot, contract order). */
  currentObservations(): readonly Observation[] {
    return this.lots.map((lot) => this.observe(lot));
  }

  /**
   * Advances the world tick by tick up to (and including) the last tick at or before `targetMs`.
   * Listeners are notified once per tick, in order. Moving backwards is a no-op.
   */
  advanceTo(targetMs: number): AdvanceResult {
    const targetTick = alignToTick(targetMs);
    const steps = (targetTick - this.tick) / TICK_MS;
    if (steps <= 0) {
      return { steps: 0, reanchored: false };
    }
    if (steps > this.maxCatchUpSteps) {
      this.tick = targetTick;
      this.warmStart();
      this.notify();
      return { steps: 0, reanchored: true };
    }
    for (let i = 0; i < steps; i++) {
      this.tick += TICK_MS;
      this.step();
      this.notify();
    }
    return { steps, reanchored: false };
  }

  /** Initialises every state variable at its target for the current tick (no burn-in transient). */
  private warmStart(): void {
    this.regionalDrift = 0;
    const local = istanbulLocalTime(this.tick);
    for (const lot of this.lots) {
      const demand = this.demandFor(lot.definition.district, local.hour, local.isWeekend);
      lot.occupancy = lerp(lot.profile.occupancyNight, lot.profile.occupancyPeak, demand);
      lot.traffic = lerp(lot.profile.trafficNight, lot.profile.trafficPeak, demand);
      lot.cruisingNoise = 0;
      lot.pm25Noise = 0;
    }
  }

  /** One Δt = 1 s step. The order of random draws is fixed to keep runs reproducible. */
  private step(): void {
    const local = istanbulLocalTime(this.tick);
    this.regionalDrift = ouStep(this.regionalDrift, 0, DYNAMICS.pm25RegionalDrift, this.regionalRng.normal());

    for (const lot of this.lots) {
      const demand = this.demandFor(lot.definition.district, local.hour, local.isWeekend);
      const previousCruising = cruisingMinutes(lot.occupancy, lot.traffic, lot.cruisingNoise);

      const occupancyTarget = lerp(lot.profile.occupancyNight, lot.profile.occupancyPeak, demand);
      const trafficTarget =
        lerp(lot.profile.trafficNight, lot.profile.trafficPeak, demand) +
        CRUISING_TRAFFIC_COUPLING * Math.max(0, previousCruising - CRUISING.base);

      lot.occupancy = clamp(ouStep(lot.occupancy, occupancyTarget, DYNAMICS.occupancy, lot.rng.normal()), 0, 100);
      lot.traffic = clamp(ouStep(lot.traffic, trafficTarget, DYNAMICS.traffic, lot.rng.normal()), 0, 100);
      lot.cruisingNoise = ouStep(lot.cruisingNoise, 0, DYNAMICS.cruisingNoise, lot.rng.normal());
      lot.pm25Noise = ouStep(lot.pm25Noise, 0, DYNAMICS.pm25LocalNoise, lot.rng.normal());
    }
  }

  private notify(): void {
    if (this.listeners.size === 0) {
      return;
    }
    const observations = Object.freeze(this.currentObservations());
    for (const listener of this.listeners) {
      listener(this.tick, observations);
    }
  }

  private demandFor(district: District, hour: number, isWeekend: boolean): number {
    const profile = DISTRICT_PROFILES[district];
    return demandIndex(hour, isWeekend ? profile.weekend : profile.weekday);
  }

  private observe(lot: LotState): Observation {
    const cruising = clamp(cruisingMinutes(lot.occupancy, lot.traffic, lot.cruisingNoise), 2, 25);
    const pm25 =
      DISTRICT_PROFILES[lot.definition.district].pm25Background +
      this.regionalDrift +
      PM25.trafficCoefficient * lot.traffic +
      PM25.cruisingCoefficient * cruising +
      lot.pm25Noise;

    return Object.freeze({
      time: this.tick,
      district: lot.definition.district,
      lot_name: lot.definition.lot_name,
      occupancy_rate: emit(lot.occupancy, 'occupancy_rate'),
      traffic_density: emit(lot.traffic, 'traffic_density'),
      pm25: emit(pm25, 'pm25'),
      cruising_minutes: emit(cruising, 'cruising_minutes'),
    });
  }
}

/** Parking search duration in minutes before clamping. */
export function cruisingMinutes(occupancy: number, traffic: number, noise: number): number {
  return (
    CRUISING.base +
    CRUISING.amplitude * logistic((occupancy - CRUISING.occupancyMidpoint) / CRUISING.occupancyScale) +
    CRUISING.trafficCoefficient * Math.max(0, traffic - CRUISING.trafficThreshold) +
    noise
  );
}

/** One Euler–Maruyama step of an Ornstein–Uhlenbeck process with Δt = 1 tick. */
export function ouStep(value: number, target: number, process: MeanRevertingProcess, epsilon: number): number {
  const rate = DT_S / process.timeConstantS;
  return value + (target - value) * rate + process.stationaryStd * Math.sqrt(2 * rate) * epsilon;
}

const ROUNDING_FACTOR = 10 ** OUTPUT_DECIMALS;

/** Rounds to the output precision, then clamps to the contract range (rounding never escapes it). */
function emit(value: number, field: keyof typeof METRIC_RANGES): number {
  const { min, max } = METRIC_RANGES[field];
  return clamp(Math.round(value * ROUNDING_FACTOR) / ROUNDING_FACTOR, min, max);
}
