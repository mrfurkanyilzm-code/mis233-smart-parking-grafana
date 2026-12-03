import { DataFrame, FieldType } from '@grafana/data';
import {
  EcoRoutingRecommendation,
  ForecastHorizon,
  ForecastPoint,
  LotAnalysis,
  ModelMetrics,
  ParkingRecord,
} from '../types';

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

function computeErrorMetrics(actuals: number[], predictions: number[], modelName: string): Omit<ModelMetrics, 'weight'> {
  if (actuals.length === 0) {
    return { modelName, mae: 1.5, rmse: 2.0, mape: 2.5 };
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
      metrics: { modelName: 'Holt-Winters Trend', mae: 0, rmse: 0, mape: 0 },
    };
  }

  let level = values[0];
  let trend = values.length > 1 ? values[1] - values[0] : 0;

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
  if (history.length < 3) {
    const last = history[history.length - 1]?.occupancyRate ?? 50;
    return {
      forecasts: Array(steps).fill(last),
      metrics: { modelName: 'Multivariate Ridge', mae: 1.8, rmse: 2.3, mape: 3.1 },
    };
  }

  const featureCount = 4;
  const xtx: number[][] = Array.from({ length: featureCount }, () => Array(featureCount).fill(0));
  const xty: number[] = Array(featureCount).fill(0);

  const toFeatures = (rec: ParkingRecord): number[] => [
    1,
    rec.occupancyRate / 100,
    rec.trafficDensity / 100,
    rec.cruisingMinutes / 25,
  ];

  for (let t = 0; t < history.length - 1; t++) {
    const x = toFeatures(history[t]);
    const y = history[t + 1].occupancyRate;
    for (let i = 0; i < featureCount; i++) {
      xty[i] += x[i] * y;
      for (let j = 0; j < featureCount; j++) {
        xtx[i][j] += x[i] * x[j];
      }
    }
  }

  for (let i = 0; i < featureCount; i++) {
    xtx[i][i] += i === 0 ? 1e-6 : lambda;
  }

  const weights = solveLinearSystem(xtx, xty);

  const actuals: number[] = [];
  const preds: number[] = [];
  for (let t = 0; t < history.length - 1; t++) {
    const x = toFeatures(history[t]);
    const pred = clamp(
      weights.reduce((acc, w, idx) => acc + w * x[idx], 0),
      0,
      100
    );
    actuals.push(history[t + 1].occupancyRate);
    preds.push(pred);
  }

  const lastRec = history[history.length - 1];
  let simOcc = lastRec.occupancyRate;
  let simTraffic = lastRec.trafficDensity;
  let simCruising = lastRec.cruisingMinutes;

  const forecasts: number[] = [];
  for (let h = 1; h <= steps; h++) {
    const x = [1, simOcc / 100, simTraffic / 100, simCruising / 25];
    const nextOcc = clamp(
      weights.reduce((acc, w, idx) => acc + w * x[idx], 0),
      0,
      100
    );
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
    { district: 'Beşiktaş', lotName: 'Beşiktaş Çarşı Katlı Otoparkı', baseOcc: 84, baseTraffic: 82, basePm25: 58, baseCruise: 15 },
    { district: 'Kadıköy', lotName: 'Kadıköy Rıhtım İSPARK', baseOcc: 76, baseTraffic: 74, basePm25: 44, baseCruise: 12 },
    { district: 'Levent', lotName: 'Levent Metro & Plaza Garajı', baseOcc: 54, baseTraffic: 61, basePm25: 32, baseCruise: 6 },
    { district: 'Şişli', lotName: 'Nişantaşı Valikonağı Otoparkı', baseOcc: 89, baseTraffic: 87, basePm25: 68, baseCruise: 18 },
  ];

  const records: ParkingRecord[] = [];
  const pointsPerLot = 16;
  const intervalMs = 5 * 60 * 1000;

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

export function extractParkingRecords(series: DataFrame[], enableDemoFallback = false): ExtractionResult {
  if (!series || series.length === 0) {
    return enableDemoFallback ? { records: generateFallbackRecords(), isSimulated: true, isStale: false, lastUpdateMs: Date.now() } : { records: [], isSimulated: false, isStale: false, lastUpdateMs: null };
  }
  const parsed: ParkingRecord[] = [];
  let isStale = false;
  let lastUpdateMs: number | null = null;
  for (const frame of series) {
    const custom = frame.meta?.custom;
    const connection = isRecord(custom) && isRecord(custom.connection) ? custom.connection : null;
    if (connection) {
      const state = typeof connection.state === 'string' ? connection.state.toLowerCase() : '';
      const status = typeof connection.status === 'string' ? connection.status.toLowerCase() : '';
      if (
        connection.stale === true ||
        state === 'disconnected' ||
        state === 'closed' ||
        status === 'disconnected' ||
        connection.connected === false
      ) {
        isStale = true;
      }
      const connectionUpdate = toTimestamp(connection.lastUpdate);
      if (connectionUpdate !== null) {
        lastUpdateMs = Math.max(lastUpdateMs ?? 0, connectionUpdate);
      }
    }
    const timeField = frame.fields.find((f) => f.type === FieldType.time || f.name.toLowerCase() === "time");
    const districtField = frame.fields.find((f) => f.name.toLowerCase() === "district");
    const lotField = frame.fields.find((f) => f.name.toLowerCase() === "lot_name" || f.name.toLowerCase() === "lotname");
    const occField = frame.fields.find((f) => f.name.toLowerCase() === "occupancy_rate" || f.name.toLowerCase() === "occupancy");
    const trafficField = frame.fields.find((f) => f.name.toLowerCase() === "traffic_density");
    const pm25Field = frame.fields.find((f) => f.name.toLowerCase() === "pm25");
    const cruisingField = frame.fields.find((f) => f.name.toLowerCase() === "cruising_minutes");
    if (!occField || !districtField || occField.values.length === 0) continue;
    for (let i = 0; i < occField.values.length; i++) {
      const rawOccValue = occField.values[i];
      const distVal = districtField.values[i];
      if (rawOccValue == null || String(rawOccValue).trim() === '') continue;
      const rawOcc = Number(rawOccValue);
      if (!Number.isFinite(rawOcc) || rawOcc < 0 || rawOcc > 100 || distVal == null || String(distVal).trim() === "") continue;
      const rawTime = timeField?.values[i];
      const timeValue = rawTime == null ? null : Number(rawTime);
      const ts =
        timeValue !== null && Number.isFinite(timeValue)
          ? timeValue
          : Date.now() - (occField.values.length - i) * 60000;
      const district = String(distVal).trim();
      const lotName = lotField && lotField.values[i] != null ? String(lotField.values[i]) : district + " Merkez Otoparkı";
      const tVal = trafficField?.values[i];
      const pVal = pm25Field?.values[i];
      const cVal = cruisingField?.values[i];
      const traffic = tVal != null && Number.isFinite(Number(tVal)) ? Number(tVal) : round2(clamp(rawOcc * 0.92, 15, 98));
      const pm25 = pVal != null && Number.isFinite(Number(pVal)) ? Number(pVal) : round2(clamp(22 + rawOcc * 0.48, 12, 125));
      const cruising = cVal != null && Number.isFinite(Number(cVal)) ? Number(cVal) : round2(clamp(3 + Math.max(0, rawOcc - 55) * 0.35, 2, 25));
      parsed.push({ time: ts, district, lotName, occupancyRate: round2(rawOcc), trafficDensity: round2(traffic), pm25: round2(pm25), cruisingMinutes: round2(cruising) });
    }
  }
  if (parsed.length === 0) {
    return enableDemoFallback ? { records: generateFallbackRecords(), isSimulated: true, isStale: false, lastUpdateMs: Date.now() } : { records: [], isSimulated: false, isStale, lastUpdateMs };
  }
  const newestTs = Math.max(...parsed.map((r) => r.time));
  return { records: parsed, isSimulated: false, isStale, lastUpdateMs: lastUpdateMs ?? newestTs };
}
export function analyzeParkingLots(records: ParkingRecord[], horizonMinutes: ForecastHorizon, warningThreshold: number, criticalThreshold: number): LotAnalysis[] {
  const grouped = new Map<string, ParkingRecord[]>();
  for (const rec of records) { const k = rec.district + "::" + rec.lotName; const l = grouped.get(k) ?? []; l.push(rec); grouped.set(k, l); }
  const stepSizeMinutes = 5;
  const steps = Math.max(1, Math.round(horizonMinutes / stepSizeMinutes));
  const results: LotAnalysis[] = [];
  grouped.forEach((lotRecords) => {
    const sorted = [...lotRecords].sort((a, b) => a.time - b.time);
    const latest = sorted[sorted.length - 1];
    const hw = runHoltWinters(sorted, steps);
    const ridge = runMultivariateRidge(sorted, steps);
    const invHw = 1 / (hw.metrics.rmse * hw.metrics.rmse + 0.25);
    const invRidge = 1 / (ridge.metrics.rmse * ridge.metrics.rmse + 0.25);
    const weightHw = round2(invHw / (invHw + invRidge));
    const weightRidge = round2(1 - weightHw);
    const ensembleRmse = round2(Math.sqrt(weightHw * hw.metrics.rmse ** 2 + weightRidge * ridge.metrics.rmse ** 2));
    const ensembleMae = round2(weightHw * hw.metrics.mae + weightRidge * ridge.metrics.mae);
    const ensembleMape = round2(weightHw * hw.metrics.mape + weightRidge * ridge.metrics.mape);
    const forecasts: ForecastPoint[] = [];
    for (let i = 0; i < steps; i++) {
      const stepMin = (i + 1) * stepSizeMinutes;
      const hwVal = hw.forecasts[i];
      const ridgeVal = ridge.forecasts[i];
      const ensVal = round2(clamp(weightHw * hwVal + weightRidge * ridgeVal, 0, 100));
      const sigma = Math.max(1.8, ensembleRmse) * Math.sqrt(1 + 0.14 * (i + 1));
      forecasts.push({ stepMinutes: stepMin, timestamp: latest.time + stepMin * 60 * 1000, holtWinters: hwVal, ridgeRegression: ridgeVal, ensemble: ensVal, lowerBound: round2(clamp(ensVal - 1.96 * sigma, 0, 100)), upperBound: round2(clamp(ensVal + 1.96 * sigma, 0, 100)) });
    }
    const predictedEndOccupancy = forecasts[forecasts.length - 1]?.ensemble ?? latest.occupancyRate;
    const trendDelta = round2(predictedEndOccupancy - latest.occupancyRate);
    let status: "optimal" | "warning" | "critical" = "optimal";
    if (predictedEndOccupancy >= criticalThreshold || latest.occupancyRate >= criticalThreshold) status = "critical";
    else if (predictedEndOccupancy >= warningThreshold || latest.occupancyRate >= warningThreshold) status = "warning";
    results.push({ district: latest.district, lotName: latest.lotName, latest, history: sorted.slice(-16), forecasts, predictedEndOccupancy, trendDelta, metrics: { holtWinters: { ...hw.metrics, weight: weightHw }, ridgeRegression: { ...ridge.metrics, weight: weightRidge }, ensemble: { modelName: "Adaptive AI Ensemble", mae: ensembleMae, rmse: ensembleRmse, mape: ensembleMape, weight: 1 } }, status });
  });
  return results.sort((a, b) => b.predictedEndOccupancy - a.predictedEndOccupancy);
}
export function buildEcoRecommendation(lots: LotAnalysis[], selectedLot: LotAnalysis): EcoRoutingRecommendation {
  const bestAlternative = [...lots].sort((a, b) => a.predictedEndOccupancy - b.predictedEndOccupancy)[0] ?? selectedLot;
  const pm25 = selectedLot.latest.pm25;
  const pm25ExposureLevel: "Low" | "Moderate" | "High" = pm25 > 65 ? "High" : pm25 >= 35 ? "Moderate" : "Low";
  const rawDiff = round2(selectedLot.latest.cruisingMinutes - bestAlternative.latest.cruisingMinutes);
  const savedMinutes = rawDiff > 0 ? rawDiff : 0;
  const savedCo2Grams = Math.round(savedMinutes * 132);
  const isSameLot = selectedLot.lotName === bestAlternative.lotName;
  const message = isSameLot || savedMinutes <= 0
    ? selectedLot.lotName + " (" + selectedLot.predictedEndOccupancy + "% forecast) currently offers optimal capacity or minimal cruising time; no diversion CO₂ saving expected."
    : "Divert incoming drivers from " + selectedLot.lotName + " (" + selectedLot.predictedEndOccupancy + "% forecast) to " + bestAlternative.lotName + " (" + bestAlternative.predictedEndOccupancy + "% forecast) to cut est. " + savedMinutes + " min cruising & ~" + savedCo2Grams + "g CO₂/vehicle (132 g/min factor).";
  return { sourceLot: selectedLot.lotName, sourceDistrict: selectedLot.district, sourcePredictedOcc: selectedLot.predictedEndOccupancy, targetLot: bestAlternative.lotName, targetDistrict: bestAlternative.district, targetPredictedOcc: bestAlternative.predictedEndOccupancy, savedCruisingMinutes: savedMinutes, savedCo2Grams, pm25ExposureLevel, message };
}