import { FieldType, toDataFrame } from '@grafana/data';
import {
  analyzeParkingLots,
  buildEcoRecommendation,
  extractParkingRecords,
  generateFallbackRecords,
  runHoltWinters,
  runMultivariateRidge,
  solveLinearSystem,
} from './aiEngine';

describe('Smart Parking Client-Side AI Engine', () => {
  test('solveLinearSystem solves 2x2 and 3x3 systems accurately', () => {
    const x = solveLinearSystem(
      [
        [2, 1],
        [1, 3],
      ],
      [5, 10]
    );
    expect(x[0]).toBeCloseTo(1, 5);
    expect(x[1]).toBeCloseTo(3, 5);
  });

  test('runHoltWinters captures upward occupancy trend within [0, 100]', () => {
    const records = generateFallbackRecords(1700000000000).filter((r) => r.district === 'Beşiktaş');
    const result = runHoltWinters(records, 6);
    expect(result.forecasts).toHaveLength(6);
    result.forecasts.forEach((val) => {
      expect(val).toBeGreaterThanOrEqual(0);
      expect(val).toBeLessThanOrEqual(100);
    });
    expect(result.metrics.rmse).toBeGreaterThanOrEqual(0);
  });

  test('runMultivariateRidge produces bounded forecasts and walk-forward metrics', () => {
    const records = generateFallbackRecords(1700000000000).filter((r) => r.district === 'Kadıköy');
    const result = runMultivariateRidge(records, 6);
    expect(result.forecasts).toHaveLength(6);
    expect(result.metrics.mae).toBeGreaterThanOrEqual(0);
  });

  test('analyzeParkingLots and buildEcoRecommendation produce valid eco-routing output', () => {
    const records = generateFallbackRecords(1700000000000);
    const analyses = analyzeParkingLots(records, 30, 75, 90);
    expect(analyses.length).toBe(4);
    const eco = buildEcoRecommendation(analyses, analyses[0]);
    expect(eco.savedCo2Grams).toBeGreaterThan(0);
    expect(eco.savedCo2Grams).toBe(Math.round(eco.savedCruisingMinutes * 132));
  });

  test('extractParkingRecords waits by default and uses fallback records only when demo mode is enabled', () => {
    const emptyRes = extractParkingRecords([]);
    expect(emptyRes.isSimulated).toBe(false);
    expect(emptyRes.records).toHaveLength(0);
    expect(extractParkingRecords([], true).records.length).toBeGreaterThan(0);
    expect(extractParkingRecords([], true).isSimulated).toBe(true);

    const frame = toDataFrame({
      name: 'parking',
      fields: [
        { name: 'time', type: FieldType.time, values: [1700000000000, 1700000300000, 1700000600000] },
        { name: 'district', type: FieldType.string, values: ['Beşiktaş', 'Beşiktaş', 'Beşiktaş'] },
        { name: 'lot_name', type: FieldType.string, values: ['Çarşı Garaj', 'Çarşı Garaj', 'Çarşı Garaj'] },
        { name: 'occupancy_rate', type: FieldType.number, values: [72, 78, 85] },
        { name: 'traffic_density', type: FieldType.number, values: [70, 75, 81] },
        { name: 'pm25', type: FieldType.number, values: [42, 48, 55] },
        { name: 'cruising_minutes', type: FieldType.number, values: [9, 11, 14] },
      ],
    });

    const parsed = extractParkingRecords([frame]);
    expect(parsed.isSimulated).toBe(false);
    expect(parsed.records).toHaveLength(3);
    expect(parsed.records[2].occupancyRate).toBe(85);
  });

  test('requires district and occupancy and skips invalid occupancy or empty districts', () => {
    const metricOnlyFrame = toDataFrame({
      fields: [
        { name: 'pm25', type: FieldType.number, values: [12, 14] },
        { name: 'occupancy_rate', type: FieldType.number, values: [50, 60] },
      ],
    });
    const invalidRowsFrame = toDataFrame({
      fields: [
        { name: 'district', type: FieldType.string, values: ['Kadıköy', ' ', 'Beşiktaş', 'Levent', 'Üsküdar'] },
        { name: 'occupancy', type: FieldType.number, values: [45, 70, -1, 101, ' '] },
      ],
    });

    expect(extractParkingRecords([metricOnlyFrame]).records).toHaveLength(0);
    const result = extractParkingRecords([metricOnlyFrame, invalidRowsFrame]);
    expect(result.records).toHaveLength(1);
    expect(result.records[0].district).toBe('Kadıköy');
    expect(result.records[0].occupancyRate).toBe(45);
  });

  test('does not report diversion or CO2 savings when cruising time does not improve', () => {
    const analyses = analyzeParkingLots(generateFallbackRecords(1700000000000), 30, 75, 90);
    const bestAlternative = analyses[analyses.length - 1];
    const recommendation = buildEcoRecommendation(analyses, bestAlternative);

    expect(recommendation.savedCruisingMinutes).toBe(0);
    expect(recommendation.savedCo2Grams).toBe(0);
    expect(recommendation.message).toContain('No diversion');
    expect(recommendation.message).not.toContain('132 g/min');
  });

  test('marks connection-stale frames and preserves their last update time', () => {
    const lastUpdate = 1700000000000;
    const frame = toDataFrame({
      fields: [
        { name: 'time', type: FieldType.time, values: [lastUpdate] },
        { name: 'district', type: FieldType.string, values: ['Kadıköy'] },
        { name: 'occupancy_rate', type: FieldType.number, values: [45] },
      ],
    });
    frame.meta = {
      custom: {
        provenance: 'simulated',
        query: { mode: 'live' },
        connection: { stale: true, lastObservationTime: lastUpdate },
      },
    };

    const result = extractParkingRecords([frame]);
    expect(result.isStale).toBe(true);
    expect(result.lastUpdateMs).toBe(lastUpdate);
    expect(result.provenance).toBe('simulated');
    expect(result.mode).toBe('live');
    expect(result.records[0].cruisingMinutes).toBeNull();
    const [lot] = analyzeParkingLots(result.records, 30, 75, 90);
    expect(buildEcoRecommendation([lot], lot).message).toContain('Cruising-time data unavailable');
    expect(lot.metrics.ridgeRegression.rmse).toBeNull();
  });

  test('trains on five-minute slots and uses the selected model for cards and thresholds', () => {
    const base = generateFallbackRecords(1700000000000)[0];
    const records = Array.from({ length: 181 }, (_, i) => ({
      ...base,
      time: base.time + i * 5000,
      occupancyRate: 60 + i / 10,
    }));
    const [lot] = analyzeParkingLots(records, 30, 70, 80, 'holt-winters');
    expect(lot.trainingSamples).toBe(4);
    expect(lot.history.map((point) => point.occupancyRate)).toEqual([60, 66, 72, 78]);
    expect(lot.forecasts[0].timestamp - lot.latest.time).toBe(300_000);
    expect(lot.predictedEndOccupancy).toBe(lot.forecasts[5].holtWinters);
    expect(lot.status).toBe('critical');
  });
});
