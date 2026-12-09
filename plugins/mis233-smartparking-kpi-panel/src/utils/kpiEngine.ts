import { DataFrame, FieldType } from "@grafana/data";

export interface LotSnapshot {
  district: string;
  lotName: string;
  occupancyRate: number;
  pm25: number | null;
  cruisingMinutes: number | null;
}

export interface CitySummary {
  snapshots: LotSnapshot[];
  isSimulated: boolean;
  provenance: "simulated" | null;
  mode: "live" | "snapshot" | null;
  isStale: boolean;
  lastUpdateMs: number | null;
  avgOccupancy: number;
  criticalLots: LotSnapshot[];
  warningLots: LotSnapshot[];
  hourlyCo2SavedKg: number | null;
  avgPm25: number | null;
  avgCruising: number | null;
  airRisk: "Good" | "Moderate" | "Elevated" | "Unknown";
  status: "optimal" | "warning" | "critical";
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const clamp = (n: number, min: number, max: number) =>
  Math.max(min, Math.min(max, n));
export const CO2_GRAMS_PER_VEHICLE_MINUTE = 132;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toTimestamp(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function optionalNumber(value: unknown): number | null {
  if (
    typeof value !== "number" &&
    (typeof value !== "string" || value.trim() === "")
  ) {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function getDynamicFallbackSnapshots(
  nowMs: number = Date.now(),
): LotSnapshot[] {
  const wave = Math.sin(nowMs / 15000);

  return [
    {
      district: "Şişli",
      lotName: "Nişantaşı Valikonağı",
      occupancyRate: r1(clamp(91.5 + wave * 2.1, 60, 99)),
      pm25: r1(69 + wave * 4),
      cruisingMinutes: r1(18.6 + wave * 1.4),
    },
    {
      district: "Beşiktaş",
      lotName: "Beşiktaş Çarşı Katlı",
      occupancyRate: r1(clamp(86.4 - wave * 1.8, 55, 98)),
      pm25: r1(59.5 - wave * 3),
      cruisingMinutes: r1(15.8 - wave * 1.1),
    },
    {
      district: "Kadıköy",
      lotName: "Kadıköy Rıhtım İSPARK",
      occupancyRate: r1(clamp(78.2 + wave * 2.4, 50, 96)),
      pm25: r1(45.1 + wave * 2.5),
      cruisingMinutes: r1(12.4 + wave * 0.9),
    },
    {
      district: "Levent",
      lotName: "Levent Metro & Plaza",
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
  fleetPerHour: number,
  enableDemoMode = false,
): CitySummary {
  const snapshotsByLot = new Map<
    string,
    { snapshot: LotSnapshot; timestamp: number | null }
  >();
  let isStale = false;
  let provenance: CitySummary["provenance"] = null;
  let mode: CitySummary["mode"] = null;
  let lastUpdateMs: number | null = null;

  for (const frame of series ?? []) {
    const custom = frame.meta?.custom;
    if (isRecord(custom)) {
      if (custom.provenance === "simulated") {
        provenance = "simulated";
      }
      if (
        isRecord(custom.query) &&
        (custom.query.mode === "live" || custom.query.mode === "snapshot")
      ) {
        mode = custom.query.mode;
      }
    }
    const connection =
      isRecord(custom) && isRecord(custom.connection)
        ? custom.connection
        : null;
    if (connection) {
      const state =
        typeof connection.state === "string"
          ? connection.state.toLowerCase()
          : "";
      const status =
        typeof connection.status === "string"
          ? connection.status.toLowerCase()
          : "";
      if (
        connection.stale === true ||
        state === "disconnected" ||
        state === "closed" ||
        status === "disconnected" ||
        connection.connected === false
      ) {
        isStale = true;
      }

      const connectionUpdate = toTimestamp(
        connection.lastObservationTime ?? connection.lastUpdate,
      );
      if (connectionUpdate !== null) {
        lastUpdateMs = Math.max(lastUpdateMs ?? 0, connectionUpdate);
      }
    }

    const districtField = frame.fields.find(
      (field) => field.name.toLowerCase() === "district",
    );
    const occupancyField = frame.fields.find((field) =>
      ["occupancy_rate", "occupancy"].includes(field.name.toLowerCase()),
    );
    if (!districtField || !occupancyField) {
      continue;
    }

    const lotField = frame.fields.find((field) =>
      ["lot_name", "lotname"].includes(field.name.toLowerCase()),
    );
    const pm25Field = frame.fields.find(
      (field) => field.name.toLowerCase() === "pm25",
    );
    const cruisingField = frame.fields.find(
      (field) => field.name.toLowerCase() === "cruising_minutes",
    );
    const timeField = frame.fields.find(
      (field) =>
        field.type === FieldType.time || field.name.toLowerCase() === "time",
    );

    for (let i = 0; i < occupancyField.values.length; i++) {
      const occupancy = optionalNumber(occupancyField.values[i]);
      const rawDistrict = districtField.values[i];
      if (
        occupancy === null ||
        occupancy < 0 ||
        occupancy > 100 ||
        rawDistrict == null ||
        String(rawDistrict).trim() === ""
      ) {
        continue;
      }

      const district = String(rawDistrict).trim();
      const rawLotName = lotField?.values[i];
      const lotName =
        rawLotName == null || String(rawLotName).trim() === ""
          ? district
          : String(rawLotName).trim();
      const pm25 = optionalNumber(pm25Field?.values[i]);
      const cruisingMinutes = optionalNumber(cruisingField?.values[i]);
      const timestamp = toTimestamp(timeField?.values[i]);
      if (timestamp !== null) {
        lastUpdateMs = Math.max(lastUpdateMs ?? 0, timestamp);
      }

      const key = JSON.stringify([district, lotName]);
      const previousTime = snapshotsByLot.get(key)?.timestamp;
      if (
        previousTime != null &&
        (timestamp === null || timestamp < previousTime)
      ) {
        continue;
      }
      snapshotsByLot.set(key, {
        timestamp,
        snapshot: {
          district,
          lotName,
          occupancyRate: occupancy,
          pm25: pm25 !== null && pm25 >= 0 ? pm25 : null,
          cruisingMinutes:
            cruisingMinutes !== null && cruisingMinutes >= 0
              ? cruisingMinutes
              : null,
        },
      });
    }
  }

  let snapshots = Array.from(
    snapshotsByLot.values(),
    ({ snapshot }) => snapshot,
  );
  let isSimulated = false;
  if (snapshots.length === 0 && enableDemoMode) {
    snapshots = getDynamicFallbackSnapshots();
    isSimulated = true;
    lastUpdateMs = Date.now();
  }

  const count = snapshots.length;
  const avgOccupancy =
    count === 0
      ? 0
      : r1(
          snapshots.reduce((sum, snapshot) => sum + snapshot.occupancyRate, 0) /
            count,
        );
  const pm25Values = snapshots.flatMap((snapshot) =>
    snapshot.pm25 === null ? [] : [snapshot.pm25],
  );
  const cruisingValues = snapshots.flatMap((snapshot) =>
    snapshot.cruisingMinutes === null ? [] : [snapshot.cruisingMinutes],
  );
  const avgPm25 =
    pm25Values.length === 0
      ? null
      : r1(
          pm25Values.reduce((sum, value) => sum + value, 0) / pm25Values.length,
        );
  const meanCruising =
    cruisingValues.length !== count || count === 0
      ? null
      : cruisingValues.reduce((sum, value) => sum + value, 0) / count;
  const criticalLots = snapshots.filter(
    (snapshot) => snapshot.occupancyRate >= criticalThreshold,
  );
  const warningLots = snapshots.filter(
    (snapshot) =>
      snapshot.occupancyRate >= warningThreshold &&
      snapshot.occupancyRate < criticalThreshold,
  );

  let hourlyCo2SavedKg: number | null = null;
  if (meanCruising !== null) {
    const savedMinutes = Math.max(
      0,
      meanCruising - Math.min(...cruisingValues),
    );
    const fleet = Number.isFinite(fleetPerHour) ? Math.max(0, fleetPerHour) : 0;
    hourlyCo2SavedKg = r1(
      (savedMinutes * CO2_GRAMS_PER_VEHICLE_MINUTE * fleet) / 1000,
    );
  }

  const airRisk: CitySummary["airRisk"] =
    avgPm25 === null
      ? "Unknown"
      : avgPm25 > 60
        ? "Elevated"
        : avgPm25 >= 35
          ? "Moderate"
          : "Good";
  const status =
    criticalLots.length > 0
      ? "critical"
      : warningLots.length > 0
        ? "warning"
        : "optimal";

  return {
    snapshots,
    isSimulated,
    provenance,
    mode,
    isStale,
    lastUpdateMs,
    avgOccupancy,
    criticalLots,
    warningLots,
    hourlyCo2SavedKg,
    avgPm25,
    avgCruising: meanCruising === null ? null : r1(meanCruising),
    airRisk,
    status,
  };
}
