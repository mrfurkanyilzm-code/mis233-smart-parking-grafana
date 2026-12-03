# Integration guide: Urban Mobility data source → Smart Parking AI panel

**From:** Özgür Keş (data source and WebSocket server) · **For:** Muhammet Furkan Yılmaz (Smart Parking AI panel)

This guide explains how the AI panel receives data from the `ozgur-mobility-datasource` plugin, what
was verified, and which points need coordination. Everything about the AI panel itself stays your
decision: this document only describes observations and suggestions. Your folder
(`plugins/mis233-smartparkingai-panel/`) was read, never changed.

## 1. Quick start

1. Start the WebSocket server and Grafana, and add the data source (see the [README](../README.md#installation-and-start-up)).
2. Build the AI panel once (it has no `dist/` folder in the repository, so Grafana cannot load it yet):

   ```bash
   cd plugins/mis233-smartparkingai-panel
   npm ci
   npm run build
   ```

3. Add the AI panel to a dashboard and configure its query:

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

The panel could not be checked inside the running Grafana because it is not built there
(Grafana reports "Error loading: mis233-smartparkingai-panel";
[screenshot](evidence/phase-g-e2e/ai-panel-not-built-error-loading.png)).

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

These are observations from reading the panel's code. Each one is a suggestion for you to decide on.
None of them blocks the integration.

| #   | Observation                                                                                                                        | Effect                                                                                                                                                                                                              | Suggestion                                                                                                                                                      |
| --- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `occField` falls back to the **first numeric field** (`… \|\| f.type === FieldType.number`)                                        | With a single-metric query (for example _PM2.5 concentration_), PM2.5 values are analysed as occupancy. The data source shows a warning, but the panel cannot see it                                                | Match only `occupancy_rate` / `occupancy`, or check `meta.custom.contractComplete`                                                                              |
| 2   | Missing fields are **derived from occupancy** (traffic = occupancy × 0.92, and so on), and a missing `district` becomes `Beşiktaş` | A partial frame produces plausible-looking but invented values                                                                                                                                                      | Skip incomplete frames, or label derived values                                                                                                                 |
| 3   | When no rows arrive, `generateFallbackRecords()` creates data and the header says "Built-in Live Stream Mode"                      | While the server is down before the first data arrives, the frame is empty, so the panel shows generated values while the data source reports "Not connected". The data source itself never generates fallback data | Show "No data" or "Waiting for data source", or make the fallback clearly labelled and opt-in                                                                   |
| 4   | Frame notices and `connection.stale` are not used                                                                                  | Users see "Connected to Live Data Source" while the data is stale                                                                                                                                                   | Show a stale badge from `meta.custom.connection.stale` (see §4)                                                                                                 |
| 5   | CO₂ estimate `savedMinutes × 132` g                                                                                                | The coefficient's source and assumptions (vehicle type, speed, fuel) are not stated                                                                                                                                 | Add a source or an "illustrative assumption" note. PM2.5 _concentration_ from this data source is not an emission quantity and should not be converted into one |
| 6   | The panel has no `dist/` folder in the running Grafana                                                                             | The panel cannot load ("Error loading")                                                                                                                                                                             | Build it with `npm ci && npm run build` (or commit a build process agreed by the team)                                                                          |

### Shared repository topics (not owned by either plugin)

| Topic                         | Observation                                                                                                                                                                                                       | Suggestion                                                                                                                                      |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Grafana internal plugin files | `plugins/tempo`, `plugins/prometheus` and the `grafana-*-app` folders are tracked in git, although `.gitignore` excludes them. Grafana rewrites them when it starts (`plugins/tempo` currently shows as modified) | Run `git rm -r --cached` on those folders in a separate, agreed commit, so they stop producing diffs. Neither of our plugin folders is affected |
| Grafana image version         | `docker-compose.yml` uses `grafana/grafana:latest` (13.3.2 when tested; the SDK is 13.2.4)                                                                                                                        | Pin a tested version, for example `grafana/grafana:13.3.2`, so a new release cannot break the demo                                              |
| Network exposure              | `docker-compose.yml` publishes port 3000 on every interface with anonymous **Admin** access                                                                                                                       | Use the personal override file described in the README, or bind `127.0.0.1:3000:3000` in the shared file after team agreement                   |

## 6. Contact points in the code

| Need                                               | Where                                                                          |
| -------------------------------------------------- | ------------------------------------------------------------------------------ |
| Field names, units, ranges                         | `src/contract/mobility-contract.json` (identical in `ws-server/src/contract/`) |
| How the frame is built                             | `src/frames/buildFrame.ts`                                                     |
| Metadata and notices                               | `src/query/runQuery.ts`                                                        |
| Query defaults (All metrics, Live, 5 s, 2000 rows) | `src/types.ts`                                                                 |
