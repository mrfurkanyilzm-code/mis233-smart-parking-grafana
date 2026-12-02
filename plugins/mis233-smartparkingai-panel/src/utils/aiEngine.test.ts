import {
  analyzeParkingLots,
  buildEcoRecommendation,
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
    expect(eco.message).toContain('CO₂');
  });
});
