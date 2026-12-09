import { DataFrame, FieldType } from '@grafana/data';
import {
  AIModelMode,
  EcoRoutingRecommendation,
  ForecastHorizon,
  ForecastPoint,
  LotAnalysis,
  ModelMetrics,
  ParkingRecord,
} from '../types';

export const CO2_GRAMS_PER_VEHICLE_MINUTE = 132;
const STEP_MINUTES = 5;
const STEP_MS = STEP_MINUTES * 60_000;

const MODEL_FIELDS = {
  ensemble: 'ensemble',
  'holt-winters': 'holtWinters',
  'ridge-regression': 'ridgeRegression',
} as const;

export function forecastValue(point: ForecastPoint, mode: AIModelMode): number {
  return point[MODEL_FIELDS[mode] ?? 'ensemble'];
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function solveLinearSystem(matrix: number[][], rhs: number[]): number[] {
  const n = rhs.length;
  const aug = matrix.map((row, i) => [...row, rhs[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(aug[row][col]) > Math.abs(aug[pivotRow][col])) {
        pivotRow = row;
      }
    }
    const temp = aug[col];
    aug[col] = aug[pivotRow];
    aug[pivotRow] = temp;

    const pivot = aug[col][col];
    if (Math.abs(pivot) < 1e-9) {
      continue;
    }

    for (let j = col; j <= n; j++) {
      aug[col][j] /= pivot;
    }

    for (let row = 0; row < n; row++) {
      if (row !== col) {
        const factor = aug[row][col];
        for (let j = col; j <= n; j++) {
          aug[row][j] -= factor * aug[col][j];
        }
      }
    }
  }

  return aug.map((row) => (Number.isFinite(row[n]) ? row[n] : 0));
}

function computeErrorMetrics(
  actuals: number[],
  predictions: number[],
  modelName: string
): Omit<ModelMetrics, 'weight'> {
  if (actuals.length === 0) {
    return { modelName, mae: null, rmse: null, mape: null };
  }

  let absErrSum = 0;
  let sqErrSum = 0;
  let pctErrSum = 0;

  for (let i = 0; i < actuals.length; i++) {
    const err = actuals[i] - predictions[i];
    absErrSum += Math.abs(err);
    sqErrSum += err * err;
    pctErrSum += Math.abs(err) / Math.max(actuals[i], 5);
  }

  const count = actuals.length;
  return {
    modelName,
    mae: round2(absErrSum / count),
    rmse: round2(Math.sqrt(sqErrSum / count)),
    mape: round2((pctErrSum / count) * 100),
  };
}

export function runHoltWinters(
  history: ParkingRecord[],
  steps: number,
  alpha = 0.45,
  beta = 0.25
): { forecasts: number[]; metrics: Omit<ModelMetrics, 'weight'> } {
  const values = history.map((r) => r.occupancyRate);
  if (values.length === 0) {
    return {
      forecasts: Array(steps).fill(50),
      metrics: computeErrorMetrics([], [], 'Holt-Winters Trend'),
    };
  }

  let level = values[0];
  let trend = 0;

  const actuals: number[] = [];
  const preds: number[] = [];

  for (let t = 1; t < values.length; t++) {
    const oneStepPred = clamp(level + trend, 0, 100);
    actuals.push(values[t]);
    preds.push(oneStepPred);

    const prevLevel = level;
    level = alpha * values[t] + (1 - alpha) * (level + trend);
    trend = beta * (level - prevLevel) + (1 - beta) * trend;
  }

  const forecasts: number[] = [];
  for (let h = 1; h <= steps; h++) {
    forecasts.push(round2(clamp(level + h * trend, 0, 100)));
  }

  return {
    forecasts,
    metrics: computeErrorMetrics(actuals, preds, 'Holt-Winters Trend'),
  };
}

export function runMultivariateRidge(
  history: ParkingRecord[],
  steps: number,
  lambda = 0.08
): { forecasts: number[]; metrics: Omit<ModelMetrics, 'weight'> } {
  const featureCount = 4;
  const xtx: number[][] = Array.from({ length: featureCount }, () => Array(featureCount).fill(0));
  const xty: number[] = Array(featureCount).fill(0);

  const fit = (): number[] =>
    solveLinearSystem(
      xtx.map((row, i) => row.map((value, j) => value + (i === j ? (i === 0 ? 1e-6 : lambda) : 0))),
      xty
    );
  const predict = (weights: number[], features: number[]): number =>
    clamp(
      weights.reduce((sum, weight, i) => sum + weight * features[i], 0),
      0,
      100
    );

  const actuals: number[] = [];
  const preds: number[] = [];
  let pairs = 0;

  for (let t = 0; t < history.length - 1; t++) {
    const { occupancyRate, trafficDensity, cruisingMinutes } = history[t];
    if (trafficDensity === null || cruisingMinutes === null) {
      continue;
    }
    const x = [1, occupancyRate / 100, trafficDensity / 100, cruisingMinutes / 25];
    const y = history[t + 1].occupancyRate;
    if (pairs >= 2) {
      preds.push(predict(fit(), x));
      actuals.push(y);
    }
    for (let i = 0; i < featureCount; i++) {
      xty[i] += x[i] * y;
      for (let j = 0; j < featureCount; j++) {
        xtx[i][j] += x[i] * x[j];
      }
    }
    pairs++;
  }

  const latest = history[history.length - 1];
  if (!latest || latest.trafficDensity === null || latest.cruisingMinutes === null || pairs < 2) {
    return {
      forecasts: Array(steps).fill(latest?.occupancyRate ?? 50),
      metrics: computeErrorMetrics([], [], 'Multivariate Ridge'),
    };
  }
  const weights = fit();
  let simOcc = latest.occupancyRate;
  let simTraffic = latest.trafficDensity;
  let simCruising = latest.cruisingMinutes;

  const forecasts: number[] = [];
  for (let h = 1; h <= steps; h++) {
    const x = [1, simOcc / 100, simTraffic / 100, simCruising / 25];
    const nextOcc = predict(weights, x);
    forecasts.push(round2(nextOcc));
    const delta = nextOcc - simOcc;
    simOcc = nextOcc;
    simTraffic = clamp(simTraffic + delta * 0.35, 10, 100);
    simCruising = clamp(simCruising + delta * 0.15, 2, 25);
  }

  return {
    forecasts,
    metrics: computeErrorMetrics(actuals, preds, 'Multivariate Ridge'),
  };
}

export function generateFallbackRecords(now = Date.now()): ParkingRecord[] {
  const lots = [
    {
      district: 'Beşiktaş',
      lotName: 'Beşiktaş Çarşı Katlı Otoparkı',
      baseOcc: 84,
      baseTraffic: 82,
      basePm25: 58,
      baseCruise: 15,
    },
    {
      district: 'Kadıköy',
      lotName: 'Kadıköy Rıhtım İSPARK',
      baseOcc: 76,
      baseTraffic: 74,
      basePm25: 44,
      baseCruise: 12,
    },
    {
      district: 'Levent',
      lotName: 'Levent Metro & Plaza Garajı',
      baseOcc: 54,
      baseTraffic: 61,
      basePm25: 32,
      baseCruise: 6,
    },
    {
      district: 'Şişli',
      lotName: 'Nişantaşı Valikonağı Otoparkı',
      baseOcc: 89,
      baseTraffic: 87,
      basePm25: 68,
      baseCruise: 18,
    },
  ];

  const records: ParkingRecord[] = [];
  const pointsPerLot = 16;
  const intervalMs = STEP_MS;

  lots.forEach((lot, lotIdx) => {
    for (let i = 0; i < pointsPerLot; i++) {
      const ts = now - (pointsPerLot - 1 - i) * intervalMs;
      const wave = Math.sin((i + lotIdx) * 0.55) * 4.5;
      const trend = (i - pointsPerLot / 2) * (lotIdx === 2 ? -0.45 : 0.65);
      const occ = round2(clamp(lot.baseOcc + wave + trend, 18, 99));
      const traffic = round2(clamp(lot.baseTraffic + wave * 0.8 + trend * 0.4, 15, 98));
      const pm25 = round2(clamp(lot.basePm25 + (occ - 60) * 0.35 + Math.cos(i * 0.4) * 3, 12, 130));
      const cruising = round2(clamp(lot.baseCruise + (occ - 70) * 0.25, 2, 25));

      records.push({
        time: ts,
        district: lot.district,
        lotName: lot.lotName,
        occupancyRate: occ,
        trafficDensity: traffic,
        pm25,
        cruisingMinutes: cruising,
      });
    }
  });

  return records;
}

export interface ExtractionResult {
  records: ParkingRecord[];
  isSimulated: boolean;
  provenance: 'simulated' | null;
  mode: 'live' | 'snapshot' | null;
  isStale: boolean;
  lastUpdateMs: number | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toTimestamp(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function optionalMetric(value: unknown, max = Infinity): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || value.trim() === '')) {
    return null;
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric >= 0 && numeric <= max ? numeric : null;
}

export function extractParkingRecords(series: DataFrame[], enableDemoFallback = false): ExtractionResult {
  const result: ExtractionResult = {
    records: [],
    isSimulated: false,
    provenance: null,
    mode: null,
    isStale: false,
    lastUpdateMs: null,
  };

  for (const frame of series) {
    const custom = frame.meta?.custom;
    if (isRecord(custom)) {
      if (custom.provenance === 'simulated') {
        result.provenance = 'simulated';
      }
      if (isRecord(custom.query) && (custom.query.mode === 'live' || custom.query.mode === 'snapshot')) {
        result.mode = custom.query.mode;
      }
      if (isRecord(custom.connection)) {
        const connection = custom.connection;
        if (
          connection.stale === true ||
          connection.connected === false ||
          [connection.state, connection.status].some(
            (value) => typeof value === 'string' && ['disconnected', 'closed'].includes(value.toLowerCase())
          )
        ) {
          result.isStale = true;
        }
        const update = toTimestamp(connection.lastObservationTime ?? connection.lastUpdate);
        if (update !== null) {
          result.lastUpdateMs = Math.max(result.lastUpdateMs ?? update, update);
        }
      }
    }

    const fields = new Map(frame.fields.map((field) => [field.name.toLowerCase(), field.values]));
    const times = frame.fields.find((field) => field.type === FieldType.time)?.values ?? fields.get('time');
    const districts = fields.get('district');
    const lots = fields.get('lot_name') ?? fields.get('lotname');
    const occupancy = fields.get('occupancy_rate') ?? fields.get('occupancy');
    const traffic = fields.get('traffic_density');
    const pm25 = fields.get('pm25');
    const cruising = fields.get('cruising_minutes');
    if (!districts || !occupancy) {
      continue;
    }

    const legacyEnd = times ? null : Date.now();
    for (let i = 0; i < occupancy.length; i++) {
      const occupancyRate = optionalMetric(occupancy[i], 100);
      const district = String(districts[i] ?? '').trim();
      const time = legacyEnd === null ? toTimestamp(times?.[i]) : legacyEnd - (occupancy.length - 1 - i) * STEP_MS;
      if (occupancyRate === null || !district || time === null) {
        continue;
      }
      if (legacyEnd === null) {
        result.lastUpdateMs = Math.max(result.lastUpdateMs ?? time, time);
      }
      result.records.push({
        time,
        district,
        lotName: String(lots?.[i] ?? '').trim() || district + ' Merkez Otoparkı',
        occupancyRate,
        trafficDensity: optionalMetric(traffic?.[i], 100),
        pm25: optionalMetric(pm25?.[i]),
        cruisingMinutes: optionalMetric(cruising?.[i]),
      });
    }
  }

  if (result.records.length === 0 && enableDemoFallback) {
    return { ...result, records: generateFallbackRecords(), isSimulated: true, isStale: false, lastUpdateMs: null };
  }
  return result;
}

export function lotKey(lot: Pick<ParkingRecord, 'district' | 'lotName'>): string {
  return JSON.stringify([lot.district, lot.lotName]);
}

/** Use the latest observation at or before each five-minute slot. Stop at gaps instead of filling them. */
function sampleHistory(sorted: ParkingRecord[]): ParkingRecord[] {
  let i = sorted.length - 1;
  const samples: ParkingRecord[] = [];
  for (let slot = sorted[i].time; i >= 0; slot -= STEP_MS) {
    while (i >= 0 && sorted[i].time > slot) {
      i--;
    }
    if (i < 0 || sorted[i].time <= slot - STEP_MS) {
      break;
    }
    samples.push({ ...sorted[i], time: slot });
  }
  return samples.reverse();
}

export function analyzeParkingLots(
  records: ParkingRecord[],
  horizonMinutes: ForecastHorizon,
  warningThreshold: number,
  criticalThreshold: number,
  modelMode: AIModelMode = 'ensemble'
): LotAnalysis[] {
  const grouped = new Map<string, Map<number, ParkingRecord>>();
  for (const record of records) {
    const key = lotKey(record);
    const lotRecords = grouped.get(key) ?? new Map<number, ParkingRecord>();
    lotRecords.set(record.time, record);
    grouped.set(key, lotRecords);
  }
  const steps = Math.max(1, Math.round(horizonMinutes / STEP_MINUTES));
  const results: LotAnalysis[] = [];

  for (const lotRecords of grouped.values()) {
    const sorted = [...lotRecords.values()].sort((a, b) => a.time - b.time);
    const latest = sorted[sorted.length - 1];
    const samples = sampleHistory(sorted);
    const hw = runHoltWinters(samples, steps);
    const ridge = runMultivariateRidge(samples, steps);
    const invHw = hw.metrics.rmse === null ? 0 : 1 / (hw.metrics.rmse ** 2 + 0.25);
    const invRidge = ridge.metrics.rmse === null ? 0 : 1 / (ridge.metrics.rmse ** 2 + 0.25);
    const weightHw = invHw + invRidge === 0 ? 1 : invHw / (invHw + invRidge);
    const weightRidge = 1 - weightHw;
    const hwRmse = hw.metrics.rmse;
    const ridgeRmse = ridge.metrics.rmse;
    const ensembleRmse =
      hwRmse === null || ridgeRmse === null
        ? (hwRmse ?? ridgeRmse)
        : round2(Math.sqrt(weightHw * hwRmse ** 2 + weightRidge * ridgeRmse ** 2));
    const forecasts: ForecastPoint[] = [];
    for (let i = 0; i < steps; i++) {
      const stepMinutes = (i + 1) * STEP_MINUTES;
      const hwVal = hw.forecasts[i];
      const ridgeVal = ridge.forecasts[i];
      const ensemble = round2(clamp(weightHw * hwVal + weightRidge * ridgeVal, 0, 100));
      const sigma = Math.max(1.8, ensembleRmse ?? 0) * Math.sqrt(1 + 0.14 * (i + 1));
      forecasts.push({
        stepMinutes,
        timestamp: latest.time + stepMinutes * 60_000,
        holtWinters: hwVal,
        ridgeRegression: ridgeVal,
        ensemble,
        lowerBound: round2(clamp(ensemble - 1.96 * sigma, 0, 100)),
        upperBound: round2(clamp(ensemble + 1.96 * sigma, 0, 100)),
      });
    }
    const predictedEndOccupancy = forecastValue(forecasts[forecasts.length - 1], modelMode);
    const peak = Math.max(latest.occupancyRate, ...forecasts.map((point) => forecastValue(point, modelMode)));
    const status = peak >= criticalThreshold ? 'critical' : peak >= warningThreshold ? 'warning' : 'optimal';
    results.push({
      district: latest.district,
      lotName: latest.lotName,
      latest,
      history: samples.slice(-16),
      trainingSamples: samples.length,
      forecasts,
      predictedEndOccupancy,
      trendDelta: round2(predictedEndOccupancy - latest.occupancyRate),
      metrics: {
        holtWinters: { ...hw.metrics, weight: weightHw },
        ridgeRegression: { ...ridge.metrics, weight: weightRidge },
      },
      status,
    });
  }
  return results.sort((a, b) => b.predictedEndOccupancy - a.predictedEndOccupancy);
}

export function buildEcoRecommendation(lots: LotAnalysis[], selectedLot: LotAnalysis): EcoRoutingRecommendation {
  const bestAlternative = [...lots].sort((a, b) => a.predictedEndOccupancy - b.predictedEndOccupancy)[0] ?? selectedLot;
  const { pm25, cruisingMinutes } = selectedLot.latest;
  const targetCruising = bestAlternative.latest.cruisingMinutes;
  const pm25ExposureLevel = pm25 === null ? 'Unknown' : pm25 > 65 ? 'High' : pm25 >= 35 ? 'Moderate' : 'Low';
  const hasCruisingData = cruisingMinutes !== null && targetCruising !== null;
  const savedMinutes = hasCruisingData ? round2(Math.max(0, cruisingMinutes - targetCruising)) : 0;
  const savedCo2Grams = Math.round(savedMinutes * CO2_GRAMS_PER_VEHICLE_MINUTE);
  let message = 'No diversion CO₂ saving expected for the lowest-occupancy forecast.';
  if (!hasCruisingData) {
    message = 'Cruising-time data unavailable for this comparison.';
  } else if (savedMinutes > 0) {
    message = `Consider ${bestAlternative.lotName} (${bestAlternative.predictedEndOccupancy}% forecast) instead of ${selectedLot.lotName}. This scenario assumes the same conditions apart from cruising time.`;
  }
  return {
    sourceLot: selectedLot.lotName,
    sourceDistrict: selectedLot.district,
    sourcePredictedOcc: selectedLot.predictedEndOccupancy,
    targetLot: bestAlternative.lotName,
    targetDistrict: bestAlternative.district,
    targetPredictedOcc: bestAlternative.predictedEndOccupancy,
    savedCruisingMinutes: savedMinutes,
    savedCo2Grams,
    pm25ExposureLevel,
    message,
  };
}
