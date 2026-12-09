# Final evidence — Urban Mobility data source and WebSocket server (2026-12-07)

Screenshots and test outputs from the final check of the two components developed by Özgür Keş.
They were captured on 2026-12-07 on macOS 27 (Apple Silicon) with:

- **Grafana 13.3.2**, started with the repository's shared `docker-compose.yml` (`127.0.0.1:3000`). The
  data source is the provisioned _OZGUR Urban Mobility_ (uid `ozgur-urban-mobility`, default endpoint).
- **The real ws-server** (`node dist/index.js`, `127.0.0.1:8080`, default settings, seed 233).
- Chromium driven by Playwright with a 1920 × 1080 window (1920 × 1360 for the data source page).
- The code state of `main` 3b6fdbc plus the Prettier fix of PR #2 (`.prettierignore` only). The
  plugin's source and its `dist/` are identical to `main`.

All values are **simulated**. Nothing in the images was edited. The panels were shown on a temporary
dashboard ("[TEMP] Final evidence …", a Table and a Time series on the provisioned data source). The
capture script created it through the Grafana API and deleted it at the end. The team dashboard is
not shown here; its final screenshots follow once its design is complete.

## Screenshots

| File                                          | What it shows                                                                                                                                                                                                |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `screenshots/01-config-editor-attribution.png` | Config editor: identity header with **Developed by Özgür Keş**, the "Simulated data, no fallback" notice, connection and reconnection settings (read-only because the data source is provisioned)       |
| `screenshots/02-connection-test-success.png`   | **Test** with the server running: server 0.1.0, protocol `urban-mobility.v1`, contract 1.0.0, 8 facilities in 4 districts, provenance "simulated", round trip                                          |
| `screenshots/03-connection-test-failure.png`   | **Test** with the server stopped: "Cannot connect to ws://127.0.0.1:8080/v1/stream … (code 1006)"                                                                                                       |
| `screenshots/04-query-editor.png`              | Query editor (panel edit): District, Metric, Mode, Interval, Max rows, the **Connected** badge, "Simulated data", the retention hint and **Developed by Özgür Keş**; the table above it streams live     |
| `screenshots/05-live-table-seven-fields.png`   | Dashboard view: the Table with the seven contract fields `time, district, lot_name, occupancy_rate, traffic_density, pm25, cruising_minutes`, newest first, 8 facilities per tick                       |
| `screenshots/06-district-filter-kadikoy.png`   | District set to **Kadıköy** in the query editor: only the two Kadıköy facilities remain (the server log shows `districts=["Kadıköy"]`)                                                                  |
| `screenshots/07-timeseries-per-facility.png`   | Time series of parking occupancy, one line per facility (Metric = Parking occupancy, transformation _Partition by values_ on `lot_name`). The warning icon is the single-metric notice (not AI-panel compatible) |
| `screenshots/08-stale-data-warning.png`        | Server stopped while streaming: badge **Reconnecting**, the last rows stay visible, and the warning reads "Stale data: connection lost; last update …; reconnecting (attempt 1, next try in 1s) …"      |
| `screenshots/09-automatic-reconnection.png`    | The same page after the server was started again, without a reload: badge **Connected**, the warning is gone, new rows arrive (reconnected 1.8 s after the restart in this run)                        |
| `screenshots/10-light-theme.png`               | Query editor and table in the light theme                                                                                                                                                                   |
| `screenshots/11-ws-server-logs.png`            | The server's structured log lines from this run, rendered as a table for readability (the raw lines are in `ws-server-log.jsonl`)                                                                           |

## Other files

| File                    | Content                                                                                                                       |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `ws-server-log.jsonl`   | The raw JSON log lines written by the server during the capture: connections, subscriptions, the District filter, two stops |
| `capture-output.txt`    | Console output of the capture script: the checks made while taking each screenshot                                           |
| `regression/*.txt`      | Full outputs of the final regression run on 2026-12-07 (see below)                                                           |

## Final regression (2026-12-07)

| Check                                        | Result                                                     | File                                                           |
| -------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------- |
| ws-server type check, build                  | pass                                                       | `ws-typecheck.txt`, `ws-build.txt`                             |
| ws-server tests (`node:test`, real sockets)  | 140/140                                                    | `ws-test.txt`                                                  |
| ws-server coverage run                       | 140/140; 98.13 % lines, 91.98 % branches, 96.03 % functions | `ws-test_coverage.txt`                                         |
| Contract consistency                         | 4/4                                                        | `ws-contract_check.txt`                                        |
| Plugin type check                            | pass                                                       | `plugin-typecheck.txt`                                         |
| Plugin ESLint, Prettier                      | pass                                                       | `plugin-lint.txt`, `plugin-prettier.txt`                       |
| Plugin Jest (with coverage)                  | 170/170 in 12 suites; 95.44 % lines                        | `plugin-jest.txt`                                              |
| Plugin production build                      | pass                                                       | `plugin-build.txt`                                             |
| Plugin Playwright (real Grafana, real server) | 19/19                                                     | `plugin-playwright.txt`                                        |
| `npm audit`                                  | ws-server: 0. Plugin: 27 (26 moderate, 1 high), unchanged and explained in [SECURITY.md](../../SECURITY.md) | —                                     |

Notes:

- The type check of the end-to-end test files passed with no output.
- The production build writes the build date into `dist/plugin.json` (`"updated"`). A rebuild on
  another day therefore changes only that line; it was restored, so the committed `dist/` stays
  identical to `main`.
- `plugin-prettier.txt` includes the `.prettierignore` fix of PR #2. On `main` without it, Prettier
  reports the two generated files `dist/module.js` and `dist/plugin.json`.

**Sanitising.** Local paths in the text files were replaced with `<repo>`, `<scratch>` or `~`. The
PNG files contain no text metadata. No passwords, tokens, cookies or session state are included; the
capture script itself is not included because it contains the local development login.
