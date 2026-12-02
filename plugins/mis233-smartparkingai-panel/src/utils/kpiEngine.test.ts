
import { FieldType, toDataFrame } from '@grafana/data';
import { computeCitySummary } from './kpiEngine';

describe('City KPI Engine', () => {
  test('computes dynamic fallback KPIs when no external datasource is connected', () => {
    const res = computeCitySummary([], 75, 90, 120);

    expect(res.isSimulated).toBe(true);
    expect(res.snapshots).toHaveLength(4);
    expect(res.hourlyCo2SavedKg).toBeGreaterThan(0);
  });

  test('aggregates live Grafana DataFrame records accurately', () => {
    const frame = toDataFrame({
      fields: [
        {
          name: 'district',
          type: FieldType.string,
          values: ['Beşiktaş', 'Levent'],
        },
        {
          name: 'lot_name',
          type: FieldType.string,
          values: ['Çarşı', 'Metro'],
        },
        {
          name: 'occupancy_rate',
          type: FieldType.number,
          values: [92, 48],
        },
        {
          name: 'pm25',
          type: FieldType.number,
          values: [64, 30],
        },
        {
          name: 'cruising_minutes',
          type: FieldType.number,
          values: [18, 5],
        },
      ],
    });

    const res = computeCitySummary([frame], 75, 90, 100);

    expect(res.isSimulated).toBe(false);
    expect(res.avgOccupancy).toBe(70);
    expect(res.criticalLots).toHaveLength(1);
    expect(res.status).toBe('critical');
  });
});
