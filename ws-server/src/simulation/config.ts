/**
 * Simulation coefficients — the single place where every model assumption is defined.
 *
 * IMPORTANT: these values are illustrative design assumptions chosen to produce plausible,
 * internally consistent synthetic data. They are NOT calibrated against real Istanbul parking,
 * traffic or air-quality measurements and must not be presented as empirical findings.
 * See docs/SIMULATION.md for the rationale and limitations of each coefficient.
 */
import type { District } from '../contract/observation.ts';

/** Turkey has used a fixed UTC+3 offset (no daylight saving time) since 2016. */
export const ISTANBUL_UTC_OFFSET_MS = 3 * 60 * 60 * 1000;

export interface DemandWeights {
  /** Weight of the morning commuting peak. */
  morning: number;
  /** Weight of the broad midday activity plateau. */
  midday: number;
  /** Weight of the evening peak. */
  evening: number;
}

export interface DemandPeak {
  /** Local (Istanbul) hour of the peak centre, 0-24. */
  centerHour: number;
  /** Gaussian width (standard deviation) in hours. */
  widthHours: number;
}

/** Shapes of the daily demand curve shared by all districts. */
export const DEMAND_PEAKS: Readonly<Record<keyof DemandWeights, DemandPeak>> = {
  morning: { centerHour: 8.5, widthHours: 1.2 },
  midday: { centerHour: 13.0, widthHours: 3.0 },
  evening: { centerHour: 18.0, widthHours: 1.5 },
};

export interface DistrictProfile {
  weekday: DemandWeights;
  weekend: DemandWeights;
  /** Background PM2.5 level in µg/m³ before traffic-related terms. */
  pm25Background: number;
}

/**
 * District character (qualitative assumptions):
 * - Beşiktaş: mixed commercial/residential, strong evening activity all week.
 * - Kadıköy: leisure and residential hub, evening- and weekend-oriented.
 * - Levent: business district, high weekday daytime demand, quiet weekends.
 * - Şişli: dense commercial area, busy on weekdays and weekends.
 */
export const DISTRICT_PROFILES: Readonly<Record<District, DistrictProfile>> = {
  Beşiktaş: {
    weekday: { morning: 0.8, midday: 0.7, evening: 0.95 },
    weekend: { morning: 0.35, midday: 0.75, evening: 0.9 },
    pm25Background: 24,
  },
  Kadıköy: {
    weekday: { morning: 0.6, midday: 0.6, evening: 1.0 },
    weekend: { morning: 0.3, midday: 0.8, evening: 1.0 },
    pm25Background: 22,
  },
  Levent: {
    weekday: { morning: 1.0, midday: 0.9, evening: 0.8 },
    weekend: { morning: 0.15, midday: 0.3, evening: 0.25 },
    pm25Background: 25,
  },
  Şişli: {
    weekday: { morning: 0.9, midday: 0.8, evening: 0.95 },
    weekend: { morning: 0.4, midday: 0.75, evening: 0.8 },
    pm25Background: 27,
  },
};

export interface LotProfile {
  /** Occupancy target (%) at zero demand (night). */
  occupancyNight: number;
  /** Occupancy target (%) at full demand. */
  occupancyPeak: number;
  /** Traffic density target (%) at zero demand. */
  trafficNight: number;
  /** Traffic density target (%) at full demand. */
  trafficPeak: number;
}

/** Facility-level differences. Keys must match the lot names in mobility-contract.json. */
export const LOT_PROFILES: Readonly<Record<string, LotProfile>> = {
  'Beşiktaş Çarşı Katlı Otoparkı': { occupancyNight: 35, occupancyPeak: 94, trafficNight: 20, trafficPeak: 88 },
  'Beşiktaş İskele Açık Otoparkı': { occupancyNight: 25, occupancyPeak: 86, trafficNight: 18, trafficPeak: 84 },
  'Kadıköy Rıhtım İSPARK': { occupancyNight: 30, occupancyPeak: 92, trafficNight: 18, trafficPeak: 85 },
  'Kadıköy Bahariye Katlı Otoparkı': { occupancyNight: 28, occupancyPeak: 88, trafficNight: 15, trafficPeak: 80 },
  'Levent Metro & Plaza Garajı': { occupancyNight: 12, occupancyPeak: 90, trafficNight: 12, trafficPeak: 90 },
  'Levent Büyükdere Ofis Otoparkı': { occupancyNight: 10, occupancyPeak: 95, trafficNight: 12, trafficPeak: 92 },
  'Nişantaşı Valikonağı Otoparkı': { occupancyNight: 32, occupancyPeak: 96, trafficNight: 22, trafficPeak: 90 },
  'Şişli Mecidiyeköy Katlı Otoparkı': { occupancyNight: 30, occupancyPeak: 93, trafficNight: 25, trafficPeak: 93 },
};

export interface MeanRevertingProcess {
  /** Time constant τ in seconds: how quickly the value relaxes towards its target. */
  timeConstantS: number;
  /** Long-run standard deviation of the random component (same unit as the variable). */
  stationaryStd: number;
}

/**
 * Ornstein–Uhlenbeck style dynamics, stepped once per simulation tick (1 s):
 *   x ← x + (target − x)·Δt/τ + stationaryStd·√(2Δt/τ)·ε,  ε ~ N(0, 1)
 */
export const DYNAMICS: Readonly<{
  occupancy: MeanRevertingProcess;
  traffic: MeanRevertingProcess;
  cruisingNoise: MeanRevertingProcess;
  pm25LocalNoise: MeanRevertingProcess;
  pm25RegionalDrift: MeanRevertingProcess;
}> = {
  occupancy: { timeConstantS: 1200, stationaryStd: 2.5 },
  traffic: { timeConstantS: 480, stationaryStd: 4.0 },
  cruisingNoise: { timeConstantS: 300, stationaryStd: 0.5 },
  pm25LocalNoise: { timeConstantS: 600, stationaryStd: 2.0 },
  pm25RegionalDrift: { timeConstantS: 10800, stationaryStd: 6.0 },
};

/**
 * Parking search duration (minutes):
 *   cruising = base + amplitude·logistic((occupancy − midpoint)/scale)
 *            + trafficCoefficient·max(0, traffic − trafficThreshold) + noise
 * The steep rise near capacity is a qualitative modelling assumption, not a fitted curve.
 */
export const CRUISING = {
  base: 3,
  amplitude: 19,
  occupancyMidpoint: 85,
  occupancyScale: 4,
  trafficCoefficient: 0.04,
  trafficThreshold: 50,
} as const;

/** Vehicles searching for parking are assumed to add to local traffic (percentage points per minute). */
export const CRUISING_TRAFFIC_COUPLING = 0.3;

/**
 * PM2.5 concentration (µg/m³):
 *   pm25 = districtBackground + regionalDrift + trafficCoefficient·traffic
 *        + cruisingCoefficient·cruising + localNoise
 * A designed correlation for demonstration only — it is not a causal or emission model.
 */
export const PM25 = {
  trafficCoefficient: 0.25,
  cruisingCoefficient: 0.6,
} as const;

/** Maximum ticks replayed in one advance (24 h). Larger gaps (e.g. laptop sleep) re-anchor the world. */
export const DEFAULT_MAX_CATCH_UP_STEPS = 24 * 60 * 60;

/** Decimal places used when emitting observation values. */
export const OUTPUT_DECIMALS = 1;
