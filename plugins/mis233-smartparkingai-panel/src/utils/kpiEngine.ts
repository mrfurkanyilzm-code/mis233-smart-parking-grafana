
import { DataFrame, FieldType } from '@grafana/data';

export interface LotSnapshot {
  district: string;
  lotName: string;
  occupancyRate: number;
  pm25: number;
  cruisingMinutes: number;
}

export interface CitySummary {
  snapshots: LotSnapshot[];
  isSimulated: boolean;
  avgOccupancy: number;
  criticalLots: LotSnapshot[];
  warningLots: LotSnapshot[];
  hourlyCo2SavedKg: number;
  avgPm25: number;
  avgCruising: number;
  airRisk: 'Good' | 'Moderate' | 'Elevated';
  status: 'optimal' | 'warning' | 'critical';
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const clamp = (n: number, min: number, max: number) =>
  Math.max(min, Math.min(max, n));

export function getDynamicFallbackSnapshots(
  nowMs: number = Date.now()
): LotSnapshot[] {
  const wave = Math.sin(nowMs / 15000);

  return [
    {
      district: 'Şişli',
      lotName: 'Nişantaşı Valikonağı',
      occupancyRate: r1(clamp(91.5 + wave * 2.1, 60, 99)),
      pm25: r1(69 + wave * 4),
      cruisingMinutes: r1(18.6 + wave * 1.4),
    },
    {
      district: 'Beşiktaş',
      lotName: 'Beşiktaş Çarşı Katlı',
      occupancyRate: r1(clamp(86.4 - wave * 1.8, 55, 98)),
      pm25: r1(59.5 - wave * 3),
      cruisingMinutes: r1(15.8 - wave * 1.1),
    },
    {
      district: 'Kadıköy',
      lotName: 'Kadıköy Rıhtım İSPARK',
      occupancyRate: r1(clamp(78.2 + wave * 2.4, 50, 96)),
      pm25: r1(45.1 + wave * 2.5),
      cruisingMinutes: r1(12.4 + wave * 0.9),
    },
    {
      district: 'Levent',
      lotName: 'Levent Metro & Plaza',
      occupancyRate: r1(clamp(51.8 - wave * 1.9, 30, 85)),
      pm25: r1(31.2 - wave * 2),
      cruisingMinutes: r1(5.5 - wave * 0.6),
    },
  ];
}

export function computeCitySummary(
  series: DataFrame[],
  warningThreshold: number,
  criticalThreshold: number,
  fleetPerHour: number
): CitySummary {
  const hasStructuredFields =
    series &&
    series.length > 0 &&
    series.some((fr) =>
      fr.fields.some((f) => /district|lot/i.test(f.name))
    );

  let snapshots: LotSnapshot[] = [];
  let isSimulated = true;

  if (hasStructuredFields) {
    const map = new Map<string, LotSnapshot>();

    for (const frame of series) {
      const distF = frame.fields.find(
        (f) => f.name.toLowerCase() === 'district'
      );
      const lotF = frame.fields.find((f) =>
        /lot_name|lotname/i.test(f.name)
      );
      const occF = frame.fields.find(
        (f) => /occupancy/i.test(f.name) || f.type === FieldType.number
      );
      const pmF = frame.fields.find(
        (f) => f.name.toLowerCase() === 'pm25'
      );
      const cruiseF = frame.fields.find((f) =>
        /cruising/i.test(f.name)
      );

      if (!occF || occF.values.length === 0) continue;

      for (let i = 0; i < occF.values.length; i++) {
        const occ = Number(occF.values[i]);

        if (!Number.isFinite(occ)) continue;

        const district = distF ? String(distF.values[i]) : 'İstanbul';
        const lotName = lotF
          ? String(lotF.values[i])
          : `${district} Otopark`;

        map.set(`${district}::${lotName}`, {
          district,
          lotName,
          occupancyRate: r1(clamp(occ, 0, 100)),
          pm25: pmF ? r1(Number(pmF.values[i])) : r1(22 + occ * 0.48),
          cruisingMinutes: cruiseF
            ? r1(Number(cruiseF.values[i]))
            : r1(3 + Math.max(0, occ - 55) * 0.35),
        });
      }
    }

    if (map.size > 0) {
      snapshots = Array.from(map.values());
      isSimulated = false;
    }
  }

  if (snapshots.length === 0) {
    snapshots = getDynamicFallbackSnapshots();
  }

  const count = snapshots.length;

  const avgOccupancy = r1(
    snapshots.reduce((s, x) => s + x.occupancyRate, 0) / count
  );

  const avgPm25 = r1(
    snapshots.reduce((s, x) => s + x.pm25, 0) / count
  );

  const avgCruising = r1(
    snapshots.reduce((s, x) => s + x.cruisingMinutes, 0) / count
  );

  const criticalLots = snapshots.filter(
    (x) => x.occupancyRate >= criticalThreshold
  );

  const warningLots = snapshots.filter(
    (x) =>
      x.occupancyRate >= warningThreshold &&
      x.occupancyRate < criticalThreshold
  );

  const minCruise = Math.min(
    ...snapshots.map((x) => x.cruisingMinutes)
  );

  const savedMinutes = Math.max(1.5, avgCruising - minCruise);

  const hourlyCo2SavedKg = r1(
    (savedMinutes * 132 * Math.max(10, fleetPerHour)) / 1000
  );

  const airRisk: 'Good' | 'Moderate' | 'Elevated' =
    avgPm25 > 60
      ? 'Elevated'
      : avgPm25 >= 35
        ? 'Moderate'
        : 'Good';

  const status: 'optimal' | 'warning' | 'critical' =
    criticalLots.length > 0 || avgOccupancy >= criticalThreshold
      ? 'critical'
      : warningLots.length > 0 || avgOccupancy >= warningThreshold
        ? 'warning'
        : 'optimal';

  return {
    snapshots,
    isSimulated,
    avgOccupancy,
    criticalLots,
    warningLots,
    hourlyCo2SavedKg,
    avgPm25,
    avgCruising,
    airRisk,
    status,
  };
}
