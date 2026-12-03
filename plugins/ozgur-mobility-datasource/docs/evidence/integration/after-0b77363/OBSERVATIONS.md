# Combined-system check after the panel fixes (2026-12-03)

Second integration run, after Furkan's fixes in `main` 0b77363 were merged into
`ozgur/datasource-websocket` (merge commit b030cf0). The first run, at 2c51187, is kept unchanged in
[`../OBSERVATIONS.md`](../OBSERVATIONS.md). All data is simulated by the Urban Mobility server.

## Environment

| Item             | Value                                                                                                              |
| ---------------- | ------------------------------------------------------------------------------------------------------------------ |
| Grafana          | `grafana/grafana:13.3.2` (pulled), started with the shared `docker-compose.yml` only: `docker compose up -d --force-recreate grafana` |
| Port binding     | `docker port mis233-grafana` → `3000/tcp -> 127.0.0.1:3000` (no override file)                                     |
| Plugins          | `ozgur-mobility-datasource` 1.0.0 (fresh `npm run build`), `mis233-smartparkingai-panel` 1.0.0, `mis233-smartparking-kpi-panel` 1.0.1; `module.js` HTTP 200 for all three |
| Data source      | Provisioned: _OZGUR Urban Mobility_, uid `ozgur-urban-mobility`, default; no `jsonData`, so the plugin's default endpoint `ws://127.0.0.1:8080/v1/stream` is used |
| WebSocket server | `ws-server` build, `127.0.0.1:8080`, default settings                                                              |
| Browser          | Chromium (Playwright), 1600 × 2100 viewport                                                                        |

Start-up log: only `level=error` lines for the missing `provisioning/alerting` and
`provisioning/plugins` folders (harmless).

## Build provenance (outside the repository)

Both panels were exported from 0b77363 with `git archive` and built with the same tool versions
(identical `package.json` dependency versions). The rebuilt `dist/module.js` is **byte-identical** to
the committed file for both panels. `dist/plugin.json` equals `src/plugin.json` apart from the
`buildMode` field added by the build. The AI panel's committed `dist/README.md` is still the scaffold
template. The panels' unit tests pass (AI 8/8, KPI 5/5) and `tsc --noEmit` is clean; ESLint reports
8 errors in the AI panel's `src/`, and the KPI panel has no ESLint configuration.

## Observations (values copied from [`combined-run-output.txt`](combined-run-output.txt))

The temporary dashboard ([`post-fix-check-dashboard.json`](post-fix-check-dashboard.json)) holds
the AI panel, the KPI panel and a reference Table, all querying the provisioned data source with the
same query. "Expected" values are computed by the check script from the newest row of each facility
in the reference Table, independently of the panels.

| #   | Scenario                                    | Observation                                                                                                                                                                                                     | Screenshot                          |
| --- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| 1   | **Test** on the provisioned data source     | "Connected to Urban Mobility server 0.1.0 (urban-mobility.v1, contract 1.0.0). 8 parking facilities in 4 districts; data provenance: simulated." The data source is read-only in the UI (provisioned)          | `10-save-test-provisioned.png`      |
| 2   | Provisioned team dashboard, 35 s            | Both panels show the 8 facilities ("Live Data Source"). Browser sent 2 `subscribe` frames in 35 s (refresh off); `/healthz` `clients: 1`, `liveSubscriptions: 2`; 12 s after leaving: `0` / `0`               | `00-provisioned.png`, `11-provisioned-dashboard.png` |
| 3   | Live, all districts                         | KPI 27.4 %, PM2.5 24.4 µg/m³, cruise 2.7 min, 0 critical / 0 warning = expected 27.4 / 24.4 / 2.7 / 0 / 0. AI panel: 8 facilities, values change between readings 15 s apart                                   | `01-live-all.png`                   |
| 4   | District = Kadıköy                          | KPI: 2 facilities, 34.1 %, 21 µg/m³, 2.8 min = expected. AI: only the 2 Kadıköy facilities; advisor: "currently offers optimal capacity or minimal cruising time; no diversion CO₂ saving expected"           | `02-kadikoy.png`                    |
| 5   | Metric = PM2.5 only                         | AI: "Waiting for parking data … must return both district and occupancy_rate". KPI: "0 Monitored Facilities • Waiting for Data"                                                                                | `03-pm25-only.png`                  |
| 6   | Range now-5h … now-4h                       | KPI 84.9 %, 2 critical / 6 warning, 50.5 µg/m³, 13.8 min = expected. Both panels: "Historical Snapshot (as of 19:02)"                                                                                          | `04-historical.png`                 |
| 7   | Range in the future (empty)                 | Both panels: waiting message, no generated data. Label "Historical Snapshot (as of 01:02)" (cosmetic: the range is in the future)                                                                             | `05-empty-future.png`               |
| 8   | Light theme                                 | Grafana light; both panels keep their dark colours (readable)                                                                                                                                                   | `06-light.png`                      |
| 9   | Server stopped (SIGINT), 15 s               | Both panels: "Stale — last update 23:03:20"; values frozen; data source warning in the panel headers                                                                                                          | `07-live-before-stop.png`, `08-server-down.png` |
| 10  | Server restarted, 25 s                      | Stale labels gone, values moving again, no page reload                                                                                                                                                          | `09-recovered.png`                  |

## Regression after the merge

Outputs in [`regression/`](regression/) (local paths replaced with `<repo>`, `<scratch>`): ws-server
typecheck, build, tests 140/140, coverage run 140/140 (98.13 % lines), contract check 4/4; plugin
typecheck, end-to-end test typecheck (empty output = no errors), ESLint, Prettier, Jest 170/170
(12 suites, 95.44 % lines), production build, Playwright 19/19 (including the 4 accessibility tests).
