# Integration handoff: Urban Mobility data source ↔ Smart Parking panels

**From:** Özgür Keş · **For:** Muhammet Furkan Yılmaz · **Date:** 2026-12-03

**Tested state:** `ozgur/datasource-websocket` with `origin/main` (2c51187) merged locally (merge
commit 2b97f59, not pushed). Grafana 13.3.2, Chromium. All data is simulated.

**Evidence:** every finding below was reproduced in the running system; screenshots and measured
values are in [evidence/integration/](evidence/integration/OBSERVATIONS.md). The panel folders were
only read. Nothing in `plugins/mis233-smartparkingai-panel/`, `plugins/mis233-smartparking-kpi-panel/`
or the shared configuration was changed.

Priorities: **P0** blocks the final integration, **P1** is an important correctness or reliability
issue, **P2** is an optional improvement. Line numbers in §1–§4 refer to `main` (2c51187) unless a
commit is named. §1–§4 are kept unchanged as the record of that state; §0 gives the current status.

## 0. Status after the fixes in 0b77363

Furkan fixed the findings in commit 0b77363 (`main`, 2026-12-03). The fixed state was merged into
`ozgur/datasource-websocket` (merge commit b030cf0) and checked again in Grafana 13.3.2, started with
the shared `docker-compose.yml` only, with the provisioned data source and dashboard. Measurements
and screenshots: [evidence/integration/after-0b77363/](evidence/integration/after-0b77363/OBSERVATIONS.md).
The branch was then merged into `main` through pull request #1 (merge commit 3b6fdbc, 2026-12-03).

**Build provenance.** Both panels were rebuilt from the 0b77363 sources outside the repository with
the same tool versions: the rebuilt `dist/module.js` is byte-identical to the committed one for both
panels, and `dist/plugin.json` equals `src/plugin.json` apart from the `buildMode` field added by
the build. The AI panel's id is `mis233-smartparkingai-panel` again.

| ID   | Status   | Verification                                                                                                                                                                                                                                                                                         |
| ---- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0-1 | Resolved | AI panel `src/` and `dist/` describe the same plugin (see above)                                                                                                                                                                                                                                     |
| P0-2 | Resolved | KPI values are computed from the frames. They equal averages computed independently from a reference Table of the same query: live (27.4 %, 24.4 µg/m³, 2.7 min), Kadıköy (34.1 %, 21 µg/m³, 2.8 min), historical (84.9 %, 2 critical, 6 warning)                                                    |
| P0-3 | Resolved | `provisioning/datasources/urban-mobility.yml` (uid `ozgur-urban-mobility`); both dashboard panels query it with `metric: "all"`; refresh off. In 35 s the browser sent 2 `subscribe` frames and nothing else                                                                                         |
| P1-1 | Resolved | Metric = PM2.5 only: both panels show "Waiting for (parking) data" instead of treating PM2.5 as occupancy                                                                                                                                                                                            |
| P1-2 | Resolved | Empty data: both panels show a waiting message. Generated demo data exists only behind the panel option _enableDemoMode_ (off by default) and is labelled "Demo Data"                                                                                                                                |
| P1-3 | Resolved | Server stopped: both panels show "Stale — last update hh:mm:ss"; after the restart the label disappears and values move again                                                                                                                                                                        |
| P1-4 | Resolved | Kadıköy: "currently offers optimal capacity or minimal cruising time; no diversion CO₂ saving expected" when the alternative is not faster                                                                                                                                                           |
| P1-5 | Partly   | CO₂ values are labelled "Estimated … (132 g/min)" in both panels, and the AI panel's README states the factor (the KPI panel's README does not). **No scientific source for the 132 g/min factor has been identified yet**; it must be treated as an illustrative assumption until a source is found |
| P1-6 | Resolved | Historical range: "Historical Snapshot (as of hh:mm)" instead of "now"                                                                                                                                                                                                                               |
| P2-1 | Resolved | Dashboard refresh is `""`                                                                                                                                                                                                                                                                            |
| P2-2 | Open     | Both panels keep fixed dark colours in Grafana's light theme (readable)                                                                                                                                                                                                                              |
| P2-3 | Partly   | Rows with missing occupancy or district, or occupancy outside 0–100, are skipped. The AI panel still derives a missing traffic, PM2.5 or cruise value from occupancy (`aiEngine.ts:313-315`); this data source always sends all three                                                                |
| P2-4 | Resolved | The KPI panel's scaffold `docker-compose.yaml` was removed                                                                                                                                                                                                                                           |

**Remaining minor points (P2, for Furkan to decide; none blocks the submission):**

- The header still says "Connected to Live Data Source" next to the stale or historical label.
- A time range entirely in the future is labelled "Historical Snapshot (as of …)".
- The KPI panel lists one district per critical facility, so a district can appear twice: with
  0b77363 and a historical range, "Congested: Beşiktaş, Şişli, Şişli" was shown for three critical
  facilities, two of them in Şişli.
- `plugins/mis233-smartparkingai-panel/dist/README.md` is still the scaffold template; the updated
  `README.md` was not copied by a full build.
- ESLint: 8 errors in the AI panel's `src/` (mostly `curly`, two `react-hooks/purity` for
  `Date.now()` during render); the KPI panel has no `eslint.config.mjs`, so `npm run lint` cannot run.

## 1. What already works

- All three plugins load in Grafana without development mode (allow-list for unsigned plugins), with
  Grafana bound to `127.0.0.1` through the local override.
- The merge of `main` into the data source branch has no conflicts; all data source and server tests
  still pass (Jest 170/170, server 140/140, contract 4/4, Playwright 19/19).
- **The built AI panel works with the data source** when the query uses _Metric = All metrics_:
  - all 8 facilities in 4 districts are shown, with "Connected to Live Data Source";
  - the values are exactly those of the DataFrame (checked against a Table of the same query);
  - the values follow the live stream; the history gives the forecast chart enough points at once;
  - District filtering in the query works (only the selected district's facilities are shown);
  - historical ranges show the historical values;
  - after a server restart the panel recovers without a page reload.
- Several panels share one WebSocket connection; leaving the dashboard closes every subscription.

## 2. Findings

### P0 — blocking the final integration

#### P0-1 The AI panel's source code was replaced by the KPI panel

|                |                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Affected       | `plugins/mis233-smartparkingai-panel/src/plugin.json:4`, `src/module.ts`, `src/components/SimplePanel.tsx`, `src/img/logo.svg`, new `src/utils/kpiEngine.ts` (all changed in 30fe997)                                                                                                                                                                                                                                                                                         |
| Actual         | `src/plugin.json` declares `"id": "mis233-smartparking-kpi-panel"` and the name "Smart Parking City KPI Panel". `SimplePanel.tsx` renders the city KPI cards (`computeCitySummary`). The forecasting UI (`ForecastChart.tsx`, `analyzeParkingLots`) is no longer used. Grafana still runs the old AI panel only because `dist/` was built from 26e7967 and committed                                                                                                          |
| Expected       | The AI panel folder contains the AI panel; `src/` and `dist/` describe the same plugin                                                                                                                                                                                                                                                                                                                                                                                        |
| Reproduce      | `git show origin/main:plugins/mis233-smartparkingai-panel/src/plugin.json \| grep '"id"'`; compare `grep -o 'path:"[a-zA-Z]*"' dist/module.js` with the options in `src/module.ts`                                                                                                                                                                                                                                                                                            |
| Impact         | The next `npm run build` in this folder would produce a second plugin with the KPI panel's id (the scaffold copies `src/plugin.json` into `dist/`), so Grafana would load only one of them and the AI panel would disappear. Graders reading `src/` see different code from what runs. (The build was not run here, to avoid writing into your folder.)                                                                                                                       |
| Recommendation | It looks as if the data-driven KPI code was written into the AI panel folder by mistake; please confirm. If so: restore the AI panel's `src/plugin.json`, `src/module.ts`, `src/components/SimplePanel.tsx` and `src/img/logo.svg` from 26e7967 (`git checkout 26e7967 -- <paths>`), keep the useful `aiEngine.ts` test additions, move `kpiEngine.ts` (+ test) and the KPI `SimplePanel`/`module.ts` into `plugins/mis233-smartparking-kpi-panel/`, then rebuild both panels |

#### P0-2 The KPI panel shows fixed numbers

|                |                                                                                                                                                                                                                                                                                                          |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Affected       | `plugins/mis233-smartparking-kpi-panel/src/components/SimplePanel.tsx:6-11` (and its `dist/module.js`)                                                                                                                                                                                                   |
| Actual         | The four cards are string constants: `77.0%`, `1 / 4`, `142.6 kg/h`, `51.2 µg/m³`, "Nişantaşı Valikonağı (91.5%)", "Cruise: 13.1 min". The component does not read `data`. The values stayed the same for every district, metric, time range, empty data and with the server stopped (screenshots 02–11) |
| Expected       | KPIs calculated from the incoming DataFrames, or clearly labelled as a static mock-up                                                                                                                                                                                                                    |
| Reproduce      | Open the temporary dashboard ([integration-dashboard.json](evidence/integration/integration-dashboard.json)) and change District to Kadıköy: the KPI panel still reports "1 Critical (Şişli)" while the table shows only Kadıköy                                                                         |
| Impact         | Numbers presented as live KPIs that are not computed from data: an academic-honesty risk (brief §12)                                                                                                                                                                                                     |
| Recommendation | Use the data-driven `computeCitySummary` (now in the AI panel folder, see P0-1) for this panel, and show "No data" when `data.series` is empty                                                                                                                                                           |

#### P0-3 The provisioned dashboard is not connected to a data source

|                                  |                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Affected                         | `provisioning/dashboards/smart-parking-dashboard.json:27`, `:48` (`"targets": []`, no `datasource`); `:53` (`"refresh": "10s"`)                                                                                                                                                                                                                                                                                                                  |
| Actual                           | Without a data source in the panels, the result depends on the Grafana instance: in this run the Urban Mobility data source happened to be the only (so default) data source and the AI panel showed its data. On a fresh Grafana without a default data source, both panels get no data and the AI panel shows generated values (see P1-2)                                                                                                      |
| Expected                         | The demo dashboard always queries the Urban Mobility data source with _Metric = All metrics_                                                                                                                                                                                                                                                                                                                                                     |
| Recommendation (shared decision) | Provision the data source with a fixed `uid` (for example `provisioning/datasources/urban-mobility.yml`, based on `plugins/ozgur-mobility-datasource/provisioning/datasources/datasources.yml`) and give both panels `datasource` + one target: `{"refId":"A","district":"all","metric":"all","mode":"live","intervalMs":5000,"maxRows":2000}`. Set `"refresh": ""` (see P2-1). The query fields are the same as in `integration-dashboard.json` |

### P1 — correctness and reliability

| ID   | Finding                                                  | Where                                                                                                                                                | Reproduce → actual                                                                                                                                                                                                | Expected / recommendation                                                                                                                                                                              |
| ---- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| P1-1 | **First numeric field treated as occupancy**             | Built panel: `aiEngine.ts:250-252` at 26e7967; also `kpiEngine.ts:92-94`                                                                             | Query Metric = PM2.5 → Nişantaşı "56.5 % occupancy" = PM2.5 56.5 µg/m³; traffic 51.98 % (= 56.5 × 0.92) and cruise 3.53 min are derived; every facility "OPTIMAL" (`05-single-metric-pm25.png`)                   | Match only `occupancy_rate`; skip frames without it, or check `frame.meta.custom.contractComplete`                                                                                                     |
| P1-2 | **Generated data replaces missing data**                 | `aiEngine.ts:240-241`, `:290-291` at 26e7967 (`generateFallbackRecords`); `kpiEngine.ts:132-133`, label `SimplePanel.tsx:76` ("Dynamic City Stream") | Future time range (no data) → AI panel shows 4 generated facilities, "cut 21.37 min cruising & 2821g CO₂/vehicle" and a model benchmark, labelled "Built-in Live Stream Mode" (`07-empty-future-range.png`)       | Show "No data / waiting for data source". If a demo mode is kept, make it opt-in and label it "Generated demo data — not from the data source"                                                         |
| P1-3 | **Connection loss not shown**                            | `SimplePanel.tsx:102` at 26e7967 (label depends only on `isSimulated`)                                                                               | Stop the server → Grafana's panel header shows the data source warning, but the panel keeps "Connected to Live Data Source" with frozen values (`10-server-down.png`)                                             | Read `frame.meta.custom.connection.stale` / `.state` (snippet in [TEAMMATE_INTEGRATION.md §4](TEAMMATE_INTEGRATION.md#4-using-the-connection-status-optional)) and show "Stale — last update hh:mm:ss" |
| P1-4 | **Eco-routing claims a saving that does not exist**      | `aiEngine.ts:392-393` at 26e7967; `kpiEngine.ts:164` (`Math.max(1.5, …)`)                                                                            | District Kadıköy → "Divert from Bahariye (cruise 2.7 min) to Rıhtım İSPARK (cruise 3.9 min) to cut 1.5 min cruising & 198g CO₂/vehicle" (`04-district-kadikoy.png`); the suggested lot has the longer cruise time | Use the real difference; recommend a diversion only when it is positive, otherwise say that no saving is expected                                                                                      |
| P1-5 | **CO₂ estimates not labelled, coefficient undocumented** | `aiEngine.ts:393` at 26e7967, `kpiEngine.ts:167`; panel `README.md`                                                                                  | "CO₂ Cut / Car 198 g" is presented like a measurement; `132` g/min appears only in code                                                                                                                           | Label as "estimated", state the 132 g/min assumption and its source in the README and a panel tooltip. PM2.5 from the data source is a concentration, not an emission                                  |
| P1-6 | **Historical data labelled as "now"**                    | `SimplePanel.tsx:194`, `:207` and `:102` at 26e7967                                                                                                  | Range now-5h … now-4h → 4-hour-old values shown as "now", chart axis "Now", "Connected to Live Data Source" (`06-historical-snapshot.png`)                                                                        | Use the newest row's `time` ("as of 09:34"), or `data.request.range` to detect past ranges                                                                                                             |

### P2 — optional improvements

| ID   | Finding                                                                                                                                                                                                                                                                  | Recommendation                                                                         |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| P2-1 | Dashboard refresh `10s` restarts streaming queries: in 35 s the browser sent 8 `subscribe` and 6 `unsubscribe` frames, each re-requesting 60 min of history. With refresh off: 3 `subscribe` frames in total                                                             | Set refresh off for dashboards with live queries; the stream updates the panels itself |
| P2-2 | Fixed dark colours (`#0b1120`, `#0f172a`, …) ignore Grafana's light theme (`08-light-theme.png`; readable, but inconsistent)                                                                                                                                             | Use `useTheme2()` / `useStyles2()` colours                                             |
| P2-3 | (Code reading, not observed: this data source never sends such values) Out-of-range occupancy is remapped to `clamp(50 + raw % 45, 15, 98)` (`aiEngine.ts:268`); `null` traffic/PM2.5/cruise becomes `0` through `Number(null)`; a missing `district` becomes "Beşiktaş" | Skip invalid rows instead of inventing replacements                                    |
| P2-4 | The KPI panel folder contains the scaffold's own `docker-compose.yaml`                                                                                                                                                                                                   | Remove it if unused, to avoid confusion with the root compose file                     |

## 3. Shared configuration decisions (need team agreement)

| Topic                     | Current state on `main`                                                                                 | Proposal                                                                                                                                      |
| ------------------------- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Data source provisioning  | None (Grafana logs an error for the missing `provisioning/datasources`)                                 | Add `provisioning/datasources/urban-mobility.yml` with a fixed `uid` (P0-3)                                                                   |
| Built panels in git       | `dist/` of both panels force-added although `.gitignore` excludes `dist/`                               | Either keep committed builds (and rebuild after every source change, see P0-1) or build in a documented step; decide one rule for all plugins |
| Grafana access            | `GF_SECURITY_ADMIN_USER/PASSWORD=admin` and anonymous **Admin**; port `3000:3000` on all interfaces     | Bind `127.0.0.1:3000:3000` in the shared file, or keep using the personal override                                                            |
| Development mode          | Removed; plugins load through the unsigned allow-list (verified)                                        | Keep as is                                                                                                                                    |
| Grafana image             | `grafana/grafana:latest` (13.3.2 today)                                                                 | Pin `grafana/grafana:13.3.2`                                                                                                                  |
| Tracked Grafana internals | `plugins/tempo` etc. still tracked; Grafana updated `tempo` to 13.5.1 on start, so it shows as modified | `git rm -r --cached` in one agreed commit                                                                                                     |

## 4. Remaining work before submission

1. Furkan: P0-1 (restore the AI panel source, move the KPI code), P0-2 (data-driven KPI panel), rebuild both panels.
2. Team: P0-3 (provision the data source, connect the dashboard, refresh off) and the decisions in §3.
3. Furkan: P1-1 … P1-6 (P1-1 and P1-2 matter most for academic honesty).
4. Re-run the combined check: the temporary dashboard ([integration-dashboard.json](evidence/integration/integration-dashboard.json)) and the scenarios in [OBSERVATIONS.md](evidence/integration/OBSERVATIONS.md).
5. Özgür: push `ozgur/datasource-websocket` and open the pull request to `main` after the team agrees.
6. Final screenshots for the report once the panels are fixed.
