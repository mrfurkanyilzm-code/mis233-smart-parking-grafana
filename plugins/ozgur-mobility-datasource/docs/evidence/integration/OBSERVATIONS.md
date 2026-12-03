# Combined-system integration run (2026-12-03)

Local integration of this data source with the two panels from `origin/main` (Smart Parking AI panel
and Smart Parking City KPI panel), after merging `origin/main` (2c51187) into
`ozgur/datasource-websocket` (merge commit 2b97f59). All data is simulated by the Urban Mobility
server; nothing was measured by real sensors.

## Environment

| Item             | Value                                                                                                          |
| ---------------- | -------------------------------------------------------------------------------------------------------------- |
| Grafana          | 13.3.2, recreated with the shared `docker-compose.yml` plus the personal localhost override                    |
| Port binding     | `docker port mis233-grafana` → `3000/tcp -> 127.0.0.1:3000`                                                    |
| App mode         | `GF_DEFAULT_APP_MODE=development` no longer set (removed on `main`); unsigned plugins load via the allow-list  |
| WebSocket server | `ws-server` build, `127.0.0.1:8080`, seed 233, 360 min history                                                  |
| Plugins loaded   | `ozgur-mobility-datasource` 1.0.0, `mis233-smartparkingai-panel` 1.0.0, `mis233-smartparking-kpi-panel` 1.0.1 (`module.js` HTTP 200 for all three; only the expected "unsigned plugin" warnings in the log) |
| Browser          | Chromium (Playwright), 1600 × 2000 viewport                                                                    |

Grafana logs two `level=error` lines at start-up because the shared `provisioning/` folder has no
`datasources/` and `plugins/` sub-folders. They are harmless; dashboards are provisioned.

## Dashboards used

- **Temporary integration dashboard** `mis233-integration-temp` (created through the Grafana API,
  exported to [`integration-dashboard.json`](integration-dashboard.json)): the AI panel, the KPI panel
  and a reference Table, each with its own query to the Urban Mobility data source
  (Metric = All metrics, Mode = Live, District = All, 5 s, 2000 rows). Refresh off unless stated.
- **Furkan's provisioned dashboard** `mis233-smart-parking-ai` (unchanged). Its panels have
  `targets: []` and no data source. In this run the Urban Mobility data source was the only data
  source and therefore Grafana's default, so Grafana ran a default query against it.

## Observations (values copied from the run output)

| #   | Scenario                                                                   | Observation                                                                                                                                                                                                                                         | Screenshot                                   |
| --- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| 1   | Save & test                                                                | "Connected to Urban Mobility server 0.1.0 (urban-mobility.v1, contract 1.0.0). 8 parking facilities in 4 districts; data provenance: simulated."                                                                                                    | `01-save-test.png`                           |
| 2   | Handshake (script)                                                         | `hello`: protocol urban-mobility.v1, contract 1.0.0, provenance simulated, 8 lots, 4 districts. Snapshot for Kadıköy: 20 rows, districts {Kadıköy}, keys `time,district,lot_name,occupancy_rate,traffic_density,pm25,cruising_minutes`. Foreign Origin → HTTP 403 | —                                            |
| 3   | All metrics, live, t0                                                      | AI panel: "Connected to Live Data Source", 8 facilities. Nişantaşı Valikonağı 88.5 % / traffic 92 % / PM2.5 58.1 / cruise 18.2 min = reference Table row at 13:33:05 (88.5 %, 92.0 %, 58.1 µg/m³, 18.2 min)                                          | `02-dashboard-t0.png`                        |
| 4   | Same, 20 s later                                                           | AI panel values changed with the stream (Levent Büyükdere 84.6 % → 85.2 %, Şişli Mecidiyeköy 77.3 % → 77.5 %)                                                                                                                                       | `03-dashboard-t20.png`                       |
| 5   | Three live panels                                                          | Server `/healthz`: `clients: 1`, `liveSubscriptions: 3` (one shared socket)                                                                                                                                                                        | —                                            |
| 6   | District = Kadıköy (query)                                                 | AI panel shows only the 2 Kadıköy facilities. Eco-routing text: "Divert … from Kadıköy Bahariye Katlı Otoparkı (cruise 2.7 m) to Kadıköy Rıhtım İSPARK (cruise 3.9 m) to cut 1.5 min cruising & 198g CO₂/vehicle"                                   | `04-district-kadikoy.png`                    |
| 7   | Metric = PM2.5 only                                                        | Data source shows its "NOT compatible with the Smart Parking AI panel" warning (panel header icon). AI panel shows Nişantaşı **56.5 % occupancy** = PM2.5 56.5 µg/m³, traffic 51.98 % (= 56.5 × 0.92), cruise 3.53 m; all facilities "OPTIMAL"       | `05-single-metric-pm25.png`                  |
| 8   | Range now-5h … now-4h (historical)                                         | Data source returns a snapshot (rows at 09:34). AI panel renders the values correctly (4 CRITICAL facilities, e.g. Nişantaşı 97.1 %) but labels the values "now", the chart axis "Now" and the header "Connected to Live Data Source"                                                 | `06-historical-snapshot.png`                 |
| 9   | Range in the future (empty data)                                           | Reference Table: "No data". AI panel switches to **generated data**: header "Built-in Live Stream Mode", 4 facilities (e.g. Nişantaşı 91.49 % CRITICAL), advisor "cut 21.37 min cruising & 2821g CO₂/vehicle", model benchmark table                 | `07-empty-future-range.png`                  |
| 10  | KPI panel in all scenarios above                                           | Always `77.0%`, `1 / 4`, `142.6 kg/h`, `51.2 µg/m³`, "Nişantaşı Valikonağı (91.5%)", "Cruise: 13.1 min" — unchanged by district, metric, time range, empty data and server loss                                                                     | all                                          |
| 11  | Light theme                                                                | Grafana switches to light; both Furkan panels keep their dark backgrounds (fixed colours). Text stays readable                                                                                                                                       | `08-light-theme.png`                         |
| 12  | Provisioned dashboard as shipped                                           | Refresh 10s. AI panel shows the 8 facilities of this data source (default data source); KPI panel shows the fixed values                                                                                                                             | `09-furkan-provisioned-dashboard.png`        |
| 13  | Provisioned dashboard, 35 s with refresh 10s                               | Browser sent 8 `subscribe` and 6 `unsubscribe` frames, each `subscribe` asking for 60 min of history again                                                                                                                                           | —                                            |
| 14  | Temporary dashboard, 35 s with refresh off                                 | 3 `subscribe` frames, none afterwards (the stream updates the panels itself)                                                                                                                                                                         | —                                            |
| 15  | Server stopped (SIGINT), 15 s and 25 s later                               | `/healthz` unreachable. Data source: stale-data warning icon on every panel header. AI panel: still "Connected to Live Data Source", values frozen (identical text 10 s later)                                                                     | `10-server-down.png`                         |
| 16  | Server restarted, 25 s later                                               | Automatic recovery: `clients: 1`, `liveSubscriptions: 3`, 3 new `subscribe` frames, warning icons gone, AI panel values moving again                                                                                                               | `11-server-restarted-recovered.png`          |
| 17  | Browser closed, 12 s later                                                 | `/healthz`: `clients: 0`, `liveSubscriptions: 0`                                                                                                                                                                                                     | —                                            |

## Build provenance of the panels (static check of the repository)

| Panel folder                              | `dist/` (what Grafana runs)                                                                                         | `src/` on `main`                                                                                                                         |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `plugins/mis233-smartparkingai-panel/`    | AI forecasting panel: options `aiModelMode`, `forecastHorizon`, `showBenchmarkTable`; same option set as `src/` at 26e7967 | KPI summary panel (`computeCitySummary`), options `fleetVehiclesPerHour`, `showAlertBanner`; `src/plugin.json` declares **`"id": "mis233-smartparking-kpi-panel"`** |
| `plugins/mis233-smartparking-kpi-panel/` | Fixed values (`77.0%`, `142.6 kg/h`, `51.2` found in `module.js`)                                                   | Same fixed values; `SimplePanel` does not read `data`                                                                                  |

## Regression after the merge

Outputs in [`regression/`](regression/) (local paths replaced with `<repo>`, `<scratch>`):
ws-server typecheck, build, tests 140/140, contract check 4/4; plugin typecheck, end-to-end test
typecheck, ESLint, Prettier, Jest 170/170 (12 suites, 95.44 % lines), production build, Playwright
19/19 (including the 4 accessibility tests).
