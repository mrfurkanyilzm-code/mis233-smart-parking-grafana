# Evidence

Screenshots, measurements and test outputs captured from the real system during development
(2026-12-03). Each one was produced by running the actual WebSocket server, the built plugin and
Grafana 13.3.2 in Chromium (Playwright) on macOS. Nothing was edited, apart from the notes below.
All data shown is simulated.

**Sanitising.** Absolute local paths in text files were replaced with `<repo>`, `<tmp>`, `<scratch>`
or `~`. No browser session state, cookies, tokens or credentials are included. The helper scripts
that drove the browser are not included, because they contain local paths and the default login of
the local development container. The methods are described in [TESTING.md](../TESTING.md).

**Screenshot note.** In some full-page screenshots, Grafana's sticky header or panel header appears
twice. This comes from the full-page capture technique, not from the plugin.

## final-evidence — final screenshots and regression (2026-12-07)

The submission screenshots of the data source and the WebSocket server, captured from the merged
`main` code in Grafana 13.3.2 with the provisioned data source: config editor and attribution,
successful and failed connection test, query editor, the seven-field live table, District filter,
per-facility time series, stale-data warning, automatic reconnection, light theme and the server
log. Also the raw server log of the capture and the full outputs of the final regression run. See
[final-evidence/README.md](final-evidence/README.md).

## integration — combined system after merging `main` (2026-12-03)

The data source together with the Smart Parking AI panel and the City KPI panel from `main`
(2c51187), in Grafana 13.3.2 started with the shared compose file and the localhost override.

| File                         | Content                                                                                                                                    |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `OBSERVATIONS.md`            | Environment, the 17 scenarios with the values measured in the run, build provenance of the panels, regression summary                    |
| `integration-dashboard.json` | The temporary integration dashboard (AI panel, KPI panel and a reference Table, all querying the Urban Mobility data source)              |
| `screenshots/01` … `11`      | Save & test, live dashboard (t0, t+20 s), District filter, single metric, historical range, empty data, light theme, provisioned dashboard, server down, recovered |
| `regression/*.txt`           | Full regression after the merge: server 140/140, contract 4/4, Jest 170/170, Playwright 19/19, type checks, ESLint, Prettier, builds      |

### integration/after-0b77363 — the same checks after the panel fixes

After Furkan's fixes (`main` 0b77363) were merged, with Grafana 13.3.2 started from the shared
compose file only and the provisioned data source and dashboard.

| File                          | Content                                                                                                                                 |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `OBSERVATIONS.md`             | Environment, build provenance of the panels, 10 scenarios with measured and independently computed values, regression summary          |
| `combined-run-output.txt`     | Console output of the check scripts (panel texts and expected values)                                                                  |
| `post-fix-check-dashboard.json` | The temporary check dashboard (AI panel, KPI panel and a reference Table on the provisioned data source)                              |
| `screenshots/00` … `11`       | Provisioned dashboard, live, District filter, single metric, historical range, empty data, light theme, server down, recovered, Test    |
| `regression/*.txt`            | Full regression after the second merge: server 140/140 (98.13 % lines), contract 4/4, Jest 170/170, Playwright 19/19, type checks, ESLint, Prettier, builds |

## final-checks — final verification (re-run in Phase J)

| File                                                          | Content                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plugin-typecheck.txt`, `plugin-lint.txt`, `plugin-build.txt` | Plugin type check, ESLint and production build; all succeeded (an empty file means no errors)                                                                                                                                                                                                                                       |
| `plugin-typecheck-tests.txt` | Type check of the end-to-end tests (`tests/`), which ESLint does not cover; empty output means no errors |
| `plugin-prettier-check.txt` | Prettier: every plugin file is formatted (`docs/evidence/` is excluded on purpose, so recorded outputs stay unchanged) |
| `plugin-jest-coverage.txt`                                    | Jest: 170/170 tests in 12 suites, with coverage report                                                                                                                                                                                                                                              |
| `plugin-playwright-e2e.txt`                                   | Playwright: 19/19 passed (login step, 14 functional and 4 accessibility tests)                                                                                                                                                                                                                      |
| `ws-typecheck.txt`, `ws-build.txt`, `ws-contract_check.txt`   | Server type check, build and contract consistency check                                                                                                                                                                                                                                             |
| `ws-server-npm-test.txt`                                      | Server tests: 140/140                                                                                                                                                                                                                                                                               |
| `ws-server-test-coverage.txt`                                 | Server tests with coverage: 140/140, 98.1 % lines                                                                                                                                                                                                                                                   |
| `example-dashboard-import.png`                                | [`examples/smart-parking-dashboard.json`](../examples/smart-parking-dashboard.json) imported through Grafana's import API with a temporary data source. The Table and the per-facility Time series stream data. The AI panel shows "Error loading" because it is not built in this Grafana instance |

## phase-e-editors — first version of the editors

| File                                | Content                                                       |
| ----------------------------------- | ------------------------------------------------------------- |
| `1-config-dark.png`                 | Config editor, dark theme                                     |
| `2-config-validation.png`           | Inline validation of invalid settings                         |
| `3-config-test-failure.png`         | Save & test with the server stopped                           |
| `4-config-test-success.png`         | Save & test against the real server                           |
| `5-explore-dark.png`                | Explore: live table with the seven fields                     |
| `6-explore-light-single-metric.png` | Light theme, single metric, with the AI compatibility warning |
| `7-explore-server-down.png`         | Explore while the server is down: stale warning               |

## phase-f-soak — 30-minute soak test

| File              | Content                                                                                                                 |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `run.txt`         | Minute-by-minute log: browser and server memory, clients, subscriptions, churn; restart and recovery; final result line |
| `samples.json`    | The same samples in machine-readable form                                                                               |
| `server.txt`      | Server log of the run (JSON lines)                                                                                      |
| `server-down.png` | Explore while the server is stopped (badge _Reconnecting_, stale warning)                                               |
| `recovered.png`   | The same view after the automatic recovery                                                                              |

## phase-g-e2e — end-to-end tests and integration checks

| File                                                | Content                                                                                                                 |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `playwright-run-1.txt` … `playwright-run-3.txt`     | Three consecutive end-to-end runs in Phase G (15/15 each, before the accessibility tests existed)                       |
| `timeseries-per-lot-partitioned.png`                | Time series with _Partition by values_: one line per facility                                                           |
| `timeseries-long-format-without-transformation.png` | The same frame without the transformation, for comparison                                                               |
| `ai-panel-not-built-error-loading.png`              | The AI panel in Grafana: "Error loading", because it has no build                                                       |
| `ai-panel-parser-compatibility.txt`                 | The AI panel's parser (read-only copy) run on real frames from this data source: 496 records, no fallback, 8 facilities |

## phase-h-ui — interface polish, performance and accessibility

| File                          | Content                                                                                                                                                                  |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `before/*.png`                | Config editor (default and with warnings and errors) and the full panel editor, dark and light, **before** the Phase H changes                                           |
| `after/*.png`                 | The same views **after** the changes, plus Save & test success, the query editor at 1024 px width, an invalid query warning and the _Reconnecting_ state, in both themes |
| `performance-worst-case.json` | CPU profile summary: 2 panels × 10 000 rows, 1 s interval, 24 h range                                                                                                    |
| `performance-worst-case.png`  | The dashboard during the measurement                                                                                                                                     |
| `contrast-audit.txt`          | WCAG contrast ratios of all text in the plugin's editors, both themes                                                                                                    |
