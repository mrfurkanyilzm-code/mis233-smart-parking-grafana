# Integration guide: Urban Mobility data source → Smart Parking AI panel

**From:** Özgür Keş (data source and WebSocket server) · **For:** Muhammet Furkan Yılmaz (Smart Parking AI panel)

This guide explains how the AI panel receives data from the `ozgur-mobility-datasource` plugin, what
was verified, and which points need coordination. Everything about the AI panel itself stays your
decision: this document only describes observations and suggestions. Your folders
(`plugins/mis233-smartparkingai-panel/`, `plugins/mis233-smartparking-kpi-panel/`) were read, never
changed.

**Combined-system tests (2026-12-03):** the panels were tested together with this data source in a
real Grafana twice: first at `main` 2c51187, which produced the prioritised findings in
[INTEGRATION_HANDOFF.md](INTEGRATION_HANDOFF.md), and again after your fixes in 0b77363. The P0
findings and P1-1 … P1-4 and P1-6 are resolved; P1-5 is partly resolved (see the handoff's status
section). Evidence: [before](evidence/integration/OBSERVATIONS.md) ·
[after](evidence/integration/after-0b77363/OBSERVATIONS.md).

## 1. Quick start

1. Start the WebSocket server and Grafana (see the [README](../README.md#installation-and-start-up)).
   The data source _OZGUR Urban Mobility_ (uid `ozgur-urban-mobility`) and the team dashboard are
   provisioned; the dashboard's AI and KPI panels already query this data source.
2. The builds of all three plugins are committed, so Grafana loads them from a fresh clone. After a
   source change, rebuild the plugin and commit `dist/` together with the source.
3. To use the AI panel on another dashboard, configure its query:

   | Query field | Value                                            |
   | ----------- | ------------------------------------------------ |
   | Data source | Urban Mobility (WebSocket)                       |
   | District    | All districts (or one district)                  |
   | Metric      | **All metrics (AI panel compatible)** — required |
   | Mode        | Live                                             |
   | Interval    | 5 s (any value works)                            |
   | Max rows    | 2000 (see §4)                                    |

   Or import [examples/smart-parking-dashboard.json](examples/smart-parking-dashboard.json)
   (**Dashboards → New → Import**, then choose the Urban Mobility data source). It contains the AI
   panel plus a Table and a Time series that use the same data.

## 2. What the panel receives

`data.series` contains **one DataFrame per query** in long format: one row per observation.

| Field              | Type                        | Unit              | Example                 |
| ------------------ | --------------------------- | ----------------- | ----------------------- |
| `time`             | `FieldType.time` (epoch ms) | —                 | 1796234400000           |
| `district`         | `FieldType.string`          | —                 | `Kadıköy`               |
| `lot_name`         | `FieldType.string`          | —                 | `Kadıköy Rıhtım İSPARK` |
| `occupancy_rate`   | `FieldType.number`          | `percent`         | 72.4                    |
| `traffic_density`  | `FieldType.number`          | `percent`         | 58.1                    |
| `pm25`             | `FieldType.number`          | `conμgm3` (µg/m³) | 34.7                    |
| `cruising_minutes` | `FieldType.number`          | `m` (minutes)     | 6.3                     |

- The field names match the names `extractParkingRecords()` looks for, in lower case.
- Rows are sorted by `time`; each of the 8 facilities has one row per timestamp.
- The panel receives the requested history immediately (one-minute resolution for the dashboard's
  time range), so per-facility forecasts have enough points from the first render. Live rows follow
  at the chosen interval.
- On every update the panel receives the **whole current frame** (not only the new rows).

Full specification: [DATA_CONTRACT.md](DATA_CONTRACT.md).

## 3. Verified compatibility

The AI panel's parser was run against real frames from this data source (2026-12-03). It ran on a
read-only copy of `aiEngine.ts` and `types.ts` outside the repository; the panel folder was not
touched. Results ([log](evidence/phase-g-e2e/ai-panel-parser-compatibility.txt)):

- 496 frame rows parsed into 496 records, with `isSimulated = false` (no fallback used).
- All 8 facilities were analysed, in 4 districts.
- Every value kept its meaning: occupancy, traffic, PM2.5 and cruising time came from their own fields.

At that time the panel could not be checked inside Grafana because it was not built
([screenshot](evidence/phase-g-e2e/ai-panel-not-built-error-loading.png)).

**Verified in Grafana (2026-12-03, after merging `main`).** With _Metric = All metrics_, the built
AI panel received this data source's frames in Grafana 13.3.2:

- 8 facilities, "Connected to Live Data Source"; the displayed values are identical to a Table of
  the same query (for example 88.5 % / 92 % / 58.1 µg/m³ / 18.2 min for Nişantaşı Valikonağı);
- values change with the live stream; a District filter in the query limits the panel to that
  district; a historical range shows historical values;
- after the server was stopped and restarted, the stream recovered without a reload.

The problems found in the same run (single-metric queries, generated data on empty frames, stale
and historical labels, eco-routing savings) are listed with evidence in
[INTEGRATION_HANDOFF.md](INTEGRATION_HANDOFF.md).

## 4. Using the connection status (optional)

The data source puts status information into the frame metadata, never into the data fields:

```ts
import { PanelProps } from '@grafana/data';

function connectionInfo(data: PanelProps['data']) {
  const frame = data.series[0];
  const custom = frame?.meta?.custom as
    | {
        provenance?: string; // always "simulated"
        contractComplete?: boolean; // true only for Metric = All metrics
        connection?: {
          state: 'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'failed';
          stale: boolean; // true while the shown data is old because the server is unreachable
          lastObservationTime: number | null;
        };
      }
    | undefined;
  return {
    simulated: custom?.provenance === 'simulated',
    complete: custom?.contractComplete === true,
    stale: custom?.connection?.stale === true,
    state: custom?.connection?.state ?? null,
    notices: frame?.meta?.notices ?? [], // Grafana also shows these in the panel header
  };
}
```

`data.state` is `LoadingState.Streaming` while the stream runs, and `LoadingState.Error` (with
`data.errors`) only for permanent failures. **Max rows** bounds the number of rows. With all
districts, 8 rows arrive per update, so 2000 rows cover about 21 minutes at 5 s (the default),
about 4 minutes at 1 s and about 4 hours at 60 s. The query editor shows this span next to the field.

## 5. Coordination notes for Furkan

These are observations from reading the panel's code (Phase I). Each one is a suggestion for you to
decide on. **Status after 0b77363 (verified in Grafana):** #1, #3, #4 and #6 are resolved; #5 is
partly resolved (CO₂ values are labelled as estimates and the 132 g/min factor is stated, but no
source for it has been identified yet); #2 is partly resolved (rows without occupancy or district,
or with occupancy outside 0–100, are skipped; the AI panel still derives missing traffic, PM2.5 and
cruise values from occupancy, which never happens with this data source's All-metrics frames). Details
in [INTEGRATION_HANDOFF.md §0](INTEGRATION_HANDOFF.md#0-status-after-the-fixes-in-0b77363).

| #   | Observation                                                                                                                        | Effect                                                                                                                                                                                                              | Suggestion                                                                                                                                                      |
| --- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `occField` falls back to the **first numeric field** (`… \|\| f.type === FieldType.number`)                                        | With a single-metric query (for example _PM2.5 concentration_), PM2.5 values are analysed as occupancy. The data source shows a warning, but the panel cannot see it                                                | Match only `occupancy_rate` / `occupancy`, or check `meta.custom.contractComplete`                                                                              |
| 2   | Missing fields are **derived from occupancy** (traffic = occupancy × 0.92, and so on), and a missing `district` becomes `Beşiktaş` | A partial frame produces plausible-looking but invented values                                                                                                                                                      | Skip incomplete frames, or label derived values                                                                                                                 |
| 3   | When no rows arrive, `generateFallbackRecords()` creates data and the header says "Built-in Live Stream Mode"                      | While the server is down before the first data arrives, the frame is empty, so the panel shows generated values while the data source reports "Not connected". The data source itself never generates fallback data | Show "No data" or "Waiting for data source", or make the fallback clearly labelled and opt-in                                                                   |
| 4   | Frame notices and `connection.stale` are not used                                                                                  | Users see "Connected to Live Data Source" while the data is stale                                                                                                                                                   | Show a stale badge from `meta.custom.connection.stale` (see §4)                                                                                                 |
| 5   | CO₂ estimate `savedMinutes × 132` g                                                                                                | The coefficient's source and assumptions (vehicle type, speed, fuel) are not stated                                                                                                                                 | Add a source or an "illustrative assumption" note. PM2.5 _concentration_ from this data source is not an emission quantity and should not be converted into one |
| 6   | The panel has no `dist/` folder in the running Grafana                                                                             | The panel cannot load ("Error loading")                                                                                                                                                                             | Build it with `npm ci && npm run build` (or commit a build process agreed by the team)                                                                          |

### Shared repository topics (not owned by either plugin)

| Topic                         | Observation                                                                                | Suggestion                                                                                                                                                          |
| ----------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Grafana internal plugin files | Were tracked in git although `.gitignore` excludes them; Grafana rewrites them at start-up | **Done (team decision):** removed from the index with `git rm -r --cached` in a separate commit on `ozgur/datasource-websocket`; files stay on disk and are ignored |
| Grafana image version         | `grafana/grafana:latest`                                                                   | **Done in 0b77363:** pinned to `grafana/grafana:13.3.2`                                                                                                             |
| Network exposure              | Port 3000 on every interface with anonymous **Admin** access                               | **Done in 0b77363:** `127.0.0.1:3000:3000`; the personal override file is no longer needed                                                                          |
| Built plugins in git          | Panel builds committed in 2c51187; the data source build was not                           | **Done (team decision):** all three `dist/` folders are committed; rebuild and commit `dist/` with every source change                                              |

## 6. Contact points in the code

| Need                                               | Where                                                                          |
| -------------------------------------------------- | ------------------------------------------------------------------------------ |
| Field names, units, ranges                         | `src/contract/mobility-contract.json` (identical in `ws-server/src/contract/`) |
| How the frame is built                             | `src/frames/buildFrame.ts`                                                     |
| Metadata and notices                               | `src/query/runQuery.ts`                                                        |
| Query defaults (All metrics, Live, 5 s, 2000 rows) | `src/types.ts`                                                                 |
