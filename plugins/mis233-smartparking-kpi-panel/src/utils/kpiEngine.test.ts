import { FieldType, toDataFrame } from "@grafana/data";
import { computeCitySummary } from "./kpiEngine";

describe("City KPI Engine", () => {
  test("returns no records by default and uses demo KPIs only when explicitly enabled", () => {
    const res = computeCitySummary([], 75, 90, 120);

    expect(res.isSimulated).toBe(false);
    expect(res.snapshots).toHaveLength(0);
    expect(res.avgOccupancy).toBe(0);
    expect(res.hourlyCo2SavedKg).toBeNull();

    const demo = computeCitySummary([], 75, 90, 120, true);
    expect(demo.isSimulated).toBe(true);
    expect(demo.snapshots).toHaveLength(4);
    expect(demo.hourlyCo2SavedKg).toBeGreaterThan(0);
  });

  test("aggregates live Grafana DataFrame records accurately", () => {
    const frame = toDataFrame({
      fields: [
        {
          name: "district",
          type: FieldType.string,
          values: ["Beşiktaş", "Levent"],
        },
        {
          name: "lot_name",
          type: FieldType.string,
          values: ["Çarşı", "Metro"],
        },
        {
          name: "occupancy_rate",
          type: FieldType.number,
          values: [92, 48],
        },
        {
          name: "pm25",
          type: FieldType.number,
          values: [64, 30],
        },
        {
          name: "cruising_minutes",
          type: FieldType.number,
          values: [18, 5],
        },
      ],
    });

    const res = computeCitySummary([frame], 75, 90, 100);

    expect(res.isSimulated).toBe(false);
    expect(res.avgOccupancy).toBe(70);
    expect(res.criticalLots).toHaveLength(1);
    expect(res.status).toBe("critical");
    expect(res.hourlyCo2SavedKg).toBe(85.8);
  });

  test("requires occupancy and district fields and skips invalid rows", () => {
    const pmOnly = toDataFrame({
      fields: [{ name: "pm25", type: FieldType.number, values: [20] }],
    });
    const occupancyWithoutDistrict = toDataFrame({
      fields: [
        { name: "occupancy_rate", type: FieldType.number, values: [55] },
      ],
    });
    const invalidRows = toDataFrame({
      fields: [
        {
          name: "district",
          type: FieldType.string,
          values: ["Kadıköy", " ", "Beşiktaş", "Levent", "Üsküdar"],
        },
        {
          name: "occupancy",
          type: FieldType.number,
          values: [45, 70, -1, 101, " "],
        },
      ],
    });

    const ignored = computeCitySummary(
      [pmOnly, occupancyWithoutDistrict],
      75,
      90,
      120,
    );
    expect(ignored.snapshots).toHaveLength(0);
    expect(ignored.avgPm25).toBeNull();
    expect(ignored.airRisk).toBe("Unknown");

    const parsed = computeCitySummary([pmOnly, invalidRows], 75, 90, 120);
    expect(parsed.snapshots).toHaveLength(1);
    expect(parsed.snapshots[0].district).toBe("Kadıköy");
    expect(parsed.snapshots[0].pm25).toBeNull();
    expect(parsed.snapshots[0].cruisingMinutes).toBeNull();
    expect(parsed.hourlyCo2SavedKg).toBeNull();
  });

  test("does not report CO2 savings when cruising time has no positive difference", () => {
    const frame = toDataFrame({
      fields: [
        { name: "district", type: FieldType.string, values: ["A", "B"] },
        { name: "occupancy", type: FieldType.number, values: [40, 50] },
        { name: "cruising_minutes", type: FieldType.number, values: [10, 10] },
      ],
    });
    expect(computeCitySummary([frame], 75, 90, 100).hourlyCo2SavedKg).toBe(0);
  });

  test("marks disconnected frames and preserves their last update time", () => {
    const lastUpdate = 1700000000000;
    const frame = toDataFrame({
      fields: [
        { name: "time", type: FieldType.time, values: [lastUpdate] },
        { name: "district", type: FieldType.string, values: ["Kadıköy"] },
        { name: "occupancy_rate", type: FieldType.number, values: [45] },
      ],
    });
    frame.meta = {
      custom: {
        connection: { state: "Disconnected", lastObservationTime: lastUpdate },
      },
    };

    const summary = computeCitySummary([frame], 75, 90, 120);
    expect(summary.isStale).toBe(true);
    expect(summary.lastUpdateMs).toBe(lastUpdate);
  });

  test("uses the latest timestamp per facility across frames and classifies unrounded values", () => {
    const latest = toDataFrame({
      fields: [
        { name: "time", type: FieldType.time, values: [3000, 2000] },
        {
          name: "district",
          type: FieldType.string,
          values: ["Kadıköy", "Kadıköy"],
        },
        { name: "occupancy_rate", type: FieldType.number, values: [89.96, 98] },
      ],
    });
    const earlier = toDataFrame({
      fields: [
        { name: "time", type: FieldType.time, values: [1000] },
        { name: "district", type: FieldType.string, values: ["Kadıköy"] },
        { name: "occupancy_rate", type: FieldType.number, values: [60] },
      ],
    });
    const summary = computeCitySummary([latest, earlier], 75, 90, 120);
    expect(summary.snapshots[0].occupancyRate).toBe(89.96);
    expect(summary.warningLots).toHaveLength(1);
    expect(summary.criticalLots).toHaveLength(0);
    expect(summary.lastUpdateMs).toBe(3000);
  });
});
