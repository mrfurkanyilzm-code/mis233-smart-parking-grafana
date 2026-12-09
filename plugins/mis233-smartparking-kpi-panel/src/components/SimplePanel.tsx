import React, { useMemo } from "react";
import { LoadingState, PanelProps } from "@grafana/data";
import { KpiPanelOptions } from "../types";
import {
  CO2_GRAMS_PER_VEHICLE_MINUTE,
  computeCitySummary,
} from "../utils/kpiEngine";

const THEMES: Record<string, { accent: string; bg: string; border: string }> = {
  ocean: {
    accent: "#38bdf8",
    bg: "rgba(56,189,248,0.14)",
    border: "rgba(56,189,248,0.35)",
  },
  emerald: {
    accent: "#10b981",
    bg: "rgba(16,185,129,0.14)",
    border: "rgba(16,185,129,0.35)",
  },
  amber: {
    accent: "#f59e0b",
    bg: "rgba(245,158,11,0.14)",
    border: "rgba(245,158,11,0.35)",
  },
};

const formatTime = (timestamp: number, withSeconds = false): string =>
  new Date(timestamp).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    ...(withSeconds ? { second: "2-digit" } : {}),
    hour12: false,
  });

export const SimplePanel: React.FC<PanelProps<KpiPanelOptions>> = ({
  options,
  data,
  width,
  height,
}) => {
  const dev = options.developerName?.trim() || "Muhammet Furkan Yılmaz";
  const critTh = Math.min(100, Math.max(0, options.criticalThreshold ?? 90));
  const warnTh = Math.min(critTh, Math.max(0, options.warningThreshold ?? 75));
  const fleet = Math.max(0, options.fleetVehiclesPerHour ?? 120);
  const enableDemoMode = options.enableDemoMode ?? false;
  const showBanner = options.showAlertBanner ?? true;
  const theme = THEMES[options.visualTheme] ?? THEMES.ocean;

  const summary = useMemo(
    () =>
      computeCitySummary(data.series, warnTh, critTh, fleet, enableDemoMode),
    [data.series, warnTh, critTh, fleet, enableDemoMode],
  );
  const observedAt = summary.lastUpdateMs;
  let dataLabel = "Waiting for Data";
  if (summary.isSimulated) {
    dataLabel = "Demo Data";
  } else if (summary.isStale) {
    dataLabel =
      observedAt === null
        ? "Stale Data"
        : `Stale — last update ${formatTime(observedAt, true)}`;
  } else if (summary.snapshots.length > 0) {
    if (summary.mode === "snapshot") {
      dataLabel =
        observedAt === null
          ? "Historical Snapshot"
          : `Historical Snapshot (as of ${formatTime(observedAt)})`;
    } else if (
      summary.mode === "live" ||
      data.state === LoadingState.Streaming
    ) {
      dataLabel =
        summary.provenance === "simulated"
          ? "Simulated Live Stream"
          : "Live Data Source";
    } else {
      dataLabel = "Query Data";
    }
  }

  const statusColor =
    summary.status === "critical"
      ? "#ef4444"
      : summary.status === "warning"
        ? "#f59e0b"
        : "#10b981";

  const cards = [
    {
      t: "AVERAGE FACILITY OCCUPANCY",
      v: `${summary.avgOccupancy}%`,
      s: `${summary.warningLots.length} Warning • ${summary.criticalLots.length} Critical Lots`,
      c: theme.accent,
    },
    {
      t: "CRITICAL FACILITIES",
      v: `${summary.criticalLots.length} / ${summary.snapshots.length}`,
      s:
        summary.criticalLots.length > 0
          ? [...new Set(summary.criticalLots.map((lot) => lot.district))].join(
              ", ",
            )
          : "All facilities below the critical threshold",
      c: summary.criticalLots.length > 0 ? "#ef4444" : "#10b981",
    },
    {
      t: "ESTIMATED FLEET CO₂ SAVINGS",
      v:
        summary.hourlyCo2SavedKg === null
          ? "N/A"
          : `${summary.hourlyCo2SavedKg} kg/h`,
      s:
        summary.hourlyCo2SavedKg === null
          ? "Cruising-time data unavailable"
          : summary.hourlyCo2SavedKg > 0
            ? `${fleet} vehicles/h · ${CO2_GRAMS_PER_VEHICLE_MINUTE} g per vehicle-minute`
            : "No savings in this scenario",
      c: "#10b981",
    },
    {
      t: "URBAN AIR QUALITY (PM2.5)",
      v: summary.avgPm25 === null ? "N/A" : `${summary.avgPm25} µg/m³`,
      s:
        summary.avgPm25 === null
          ? "PM2.5 data unavailable"
          : `${summary.airRisk} Risk • Avg Cruise: ${summary.avgCruising ?? "N/A"} min`,
      c: summary.airRisk === "Elevated" ? "#f59e0b" : "#38bdf8",
    },
  ];

  return (
    <div
      style={{
        width,
        height,
        overflowY: "auto",
        padding: "10px 14px",
        boxSizing: "border-box",
        background: "#0b1120",
        color: "#f1f5f9",
        fontFamily: "Inter, -apple-system, sans-serif",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        gap: 8,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 6,
        }}
      >
        <div>
          <span style={{ fontSize: 11, color: "#94a3b8", marginLeft: 10 }}>
            {summary.snapshots.length} Monitored Facilities •{" "}
            <span
              style={{
                color:
                  summary.isSimulated || summary.isStale
                    ? "#fbbf24"
                    : "#94a3b8",
                fontWeight: 600,
              }}
            >
              {dataLabel}
            </span>
          </span>
        </div>
        <span
          style={{
            background: theme.bg,
            border: `1px solid ${theme.border}`,
            color: theme.accent,
            padding: "4px 9px",
            borderRadius: 6,
            fontSize: 11.5,
            fontWeight: 700,
          }}
        >
          Developed by {dev}
        </span>
      </div>

      {summary.snapshots.length === 0 ? (
        <div
          style={{
            border: "1px solid rgba(148,163,184,0.18)",
            borderRadius: 8,
            padding: 14,
            color: "#cbd5e1",
            fontSize: 12,
          }}
        >
          <strong>No parking occupancy data</strong>
          <div style={{ marginTop: 5 }}>
            The query must return rows with district and occupancy_rate (or
            occupancy).
          </div>
        </div>
      ) : (
        <>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(185px, 1fr))",
              gap: 8,
            }}
          >
            {cards.map((c) => (
              <div
                key={c.t}
                style={{
                  background: "rgba(15,23,42,0.9)",
                  border: "1px solid rgba(148,163,184,0.18)",
                  borderRadius: 8,
                  padding: "7px 10px",
                }}
              >
                <div
                  style={{ fontSize: 10, color: "#94a3b8", fontWeight: 600 }}
                >
                  {c.t}
                </div>
                <div
                  style={{
                    fontSize: 20,
                    fontWeight: 800,
                    color: c.c,
                    marginTop: 2,
                  }}
                >
                  {c.v}
                </div>
                <div style={{ fontSize: 10.5, color: "#cbd5e1", marginTop: 2 }}>
                  {c.s}
                </div>
              </div>
            ))}
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
              gap: 8,
            }}
          >
            {summary.snapshots.map((lot) => {
              const barColor =
                lot.occupancyRate >= critTh
                  ? "#ef4444"
                  : lot.occupancyRate >= warnTh
                    ? "#f59e0b"
                    : "#10b981";
              return (
                <div
                  key={JSON.stringify([lot.district, lot.lotName])}
                  style={{
                    background: "rgba(15,23,42,0.65)",
                    borderRadius: 6,
                    padding: "5px 8px",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      fontSize: 10.5,
                      marginBottom: 3,
                    }}
                  >
                    <span title={lot.district} style={{ fontWeight: 600 }}>
                      {lot.lotName}
                    </span>
                    <span style={{ color: barColor, fontWeight: 700 }}>
                      {lot.occupancyRate.toFixed(1)}%
                    </span>
                  </div>
                  <div
                    style={{
                      height: 5,
                      background: "#1e293b",
                      borderRadius: 3,
                      overflow: "hidden",
                    }}
                  >
                    <div
                      style={{
                        width: `${lot.occupancyRate}%`,
                        height: "100%",
                        background: barColor,
                        transition: "width 0.4s ease",
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {showBanner && summary.criticalLots.length > 0 && (
            <div
              style={{
                background: "rgba(239,68,68,0.14)",
                border: `1px solid ${statusColor}`,
                borderRadius: 6,
                padding: "4px 10px",
                fontSize: 11,
                color: "#fecaca",
                fontWeight: 600,
              }}
            >
              Critical occupancy ·{" "}
              {summary.criticalLots
                .map((lot) => `${lot.lotName} (${lot.occupancyRate}%)`)
                .join(" • ")}
            </div>
          )}
        </>
      )}
    </div>
  );
};
