import {
  DISTRICTS,
  FIELD_NAMES,
  LOTS,
  METRIC_FIELD_NAMES,
  METRIC_RANGES,
  PROTOCOL_ID,
  STREAMING_RULES,
  type District,
  type ObservationFieldName,
} from './observation';

describe('contract definition', () => {
  it('declares exactly the seven agreed fields in canonical order', () => {
    const expected: readonly ObservationFieldName[] = [
      'time',
      'district',
      'lot_name',
      'occupancy_rate',
      'traffic_density',
      'pm25',
      'cruising_minutes',
    ];
    expect(FIELD_NAMES).toEqual(expected);
  });

  it('declares the agreed districts in NFC form, matching the District type', () => {
    const expected: readonly District[] = ['Beşiktaş', 'Kadıköy', 'Levent', 'Şişli'];
    expect(DISTRICTS).toEqual(expected);
    DISTRICTS.forEach((district) => expect(district).toBe(district.normalize('NFC')));
  });

  it('declares the agreed metric ranges', () => {
    expect(METRIC_FIELD_NAMES).toEqual(['occupancy_rate', 'traffic_density', 'pm25', 'cruising_minutes']);
    expect(METRIC_RANGES).toEqual({
      occupancy_rate: { min: 0, max: 100 },
      traffic_density: { min: 0, max: 100 },
      pm25: { min: 15, max: 120 },
      cruising_minutes: { min: 2, max: 25 },
    });
  });

  it('declares two lots per district and the v1 protocol', () => {
    expect(LOTS).toHaveLength(8);
    DISTRICTS.forEach((district) => expect(LOTS.filter((lot) => lot.district === district)).toHaveLength(2));
    expect(PROTOCOL_ID).toBe('urban-mobility.v1');
  });

  it('declares streaming intervals compatible with the 1 s tick and 60 s history resolution', () => {
    expect(STREAMING_RULES.tickMs).toBe(1000);
    expect(STREAMING_RULES.historyResolutionMs).toBe(60000);
    STREAMING_RULES.allowedIntervalsMs.forEach((interval) => {
      expect(interval % STREAMING_RULES.tickMs).toBe(0);
      expect(STREAMING_RULES.historyResolutionMs % interval).toBe(0);
    });
  });
});
