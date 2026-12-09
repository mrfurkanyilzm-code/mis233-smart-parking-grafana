# Testing

All results on this page come from real runs on 2026-12-03 (macOS 27, Apple Silicon, Node 24,
Grafana 13.3.2 in Docker, Chromium from Playwright). The raw outputs are in
[evidence/final-checks](evidence/final-checks). The summary below was confirmed by a final run on
2026-12-07 on the merged `main` code, with the same counts and coverage; its outputs and the final
screenshots are in [evidence/final-evidence](evidence/final-evidence/README.md). Nothing is mocked unless a section says so: the
integration and end-to-end tests use the real WebSocket server.

**Latest results (2026-12-09, after the audit remediation of F2 and F3).** The summary table below
shows the run on the remediation branch merged as PR #4; its outputs are in
[evidence/audit-remediation](evidence/audit-remediation/README.md). It adds 5 server tests (outbound
buffer limit) and 14 plugin tests (paced subscriptions and acknowledgement timeouts, 5 of them against
the real WebSocket server). Earlier runs (2026-12-03 and 2026-12-07) counted 140 server tests,
170 Jest tests and 19 Playwright tests; their outputs remain unchanged in the evidence folders above.

## 1. Summary

| Suite                                      | Runner                             | Tests                                                           | Result                                                                                                                                                         | Coverage (lines)                                                  |
| ------------------------------------------ | ---------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Plugin unit and integration                | Jest 30                            | 184 in 14 suites                                                | 184 passed                                                                                                                                                     | 95.86 % (statements 95.32 %, branches 88.17 %, functions 97.23 %) |
| Plugin end-to-end, including accessibility | Playwright + `@grafana/plugin-e2e` | 18 + 1 login step                                               | 19 passed (2026-12-09; twice in a row on 2026-12-07)                                                                                                           | —                                                                 |
| WebSocket server                           | `node:test`                        | 145 in 32 suites                                                | 145 passed (also with coverage)                                                                                                                                | 98.25 % (branches 92.29 %, functions 96.08 %)                     |
| Contract consistency                       | both packages                      | 4 (`npm run contract:check`, also part of the 145 server tests) | 4 passed; contract files identical                                                                                                                             | —                                                                 |
| Static checks                              | `tsc`, ESLint, Prettier, webpack   | —                                                               | plugin: type check, ESLint, Prettier and production build pass; ws-server: type check and `tsc` build pass (ws-server has no ESLint or Prettier configuration) | —                                                                 |

In total: **348 distinct tests** (145 + 184 + 19), all passing, and **352 successful test executions**
including the separate contract consistency run (4 tests that are also part of the server suite).

## 2. How to run the tests

### Plugin (Jest)

```bash
cd plugins/ozgur-mobility-datasource
npm run typecheck
npm run lint
npm run test:ci                     # all Jest tests once
npx jest --ci --coverage            # the same with a coverage report (written to coverage/)
```

The integration suites start the real ws-server from `../../ws-server` on a free port, so run
`npm ci` there first. No Grafana is needed.

### WebSocket server (`node:test`)

```bash
cd ws-server
npm run typecheck
npm test
npm run test:coverage
npm run contract:check              # contract files identical in both packages
```

### End-to-end (Playwright, real Grafana)

Requirements: Grafana running at `127.0.0.1:3000` with the built plugin (`npm run build`), the
default `admin`/`admin` login of the local development container, and `npm ci` in `ws-server/`.
Each test starts its own ws-server on a free port and creates and deletes its own data source and
dashboards, so the tests do not depend on a running server and leave nothing behind.

```bash
cd plugins/ozgur-mobility-datasource
npx playwright install chromium     # once
GRAFANA_URL=http://127.0.0.1:3000 npx playwright test
npx playwright show-report          # optional HTML report
```

`GRAFANA_URL` uses `127.0.0.1` because macOS may resolve `localhost` to the IPv6 address `::1`,
where the container is not published.

## 3. What the suites cover

### Plugin — Jest

| Suite                                  | Covers                                                                                                                                                                                  |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contract/*.test.ts`                   | Validator against the shared fixtures (7 valid, 25 invalid with expected reasons), composite key, constants derived from the JSON, cross-package consistency                            |
| `protocol/messages.test.ts`            | Strict parsing of every server message; malformed and unexpected messages are rejected                                                                                                  |
| `query/pure.test.ts`                   | Query normalisation and limits, settings validation, time-window rules, district and metric filtering, retention hint                                                                   |
| `frames/frames.test.ts`                | Field names, order, types, units and ranges; bounded, sorted, deduplicated buffer                                                                                                       |
| `transport/MobilityConnection.test.ts` | Connect, hello and protocol checks, shared socket, liveness ping, exponential backoff with jitter, resubscription with gap fill, idle close, timers released (fake server, fake timers) |
| `datasource.test.ts`                   | `query()` live and snapshot, notices and metadata, stale handling, errors, `testDatasource()`, one connection shared by several `DataSource` instances                                  |
| `realServer.test.ts`                   | The same flows against the **real ws-server** process, including several targets in one request (one socket, hidden targets skipped)                                                    |
| `resilience.test.ts`                   | Real server stopped and restarted while streaming: the Observable neither errors nor completes, data is marked stale, the stream recovers and fills the gap without duplicates          |
| `components/editors.test.tsx`          | Config and query editors: fields, defaults, validation messages, warnings, status badge, attribution "Developed by Özgür Keş"                                                           |

### Plugin — Playwright (real Grafana 13.3.2, real server)

| Spec                    | Tests                                                                                                                                                                                                                                                                 |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `configEditor.spec.ts`  | Plugin installed with its metadata; attribution, simulated-data notice and default endpoint; **Save & test** succeeds over a real WebSocket (hello, ping and pong are checked on the wire); unreachable server reported as an error; invalid endpoint rejected inline |
| `queryEditor.spec.ts`   | AI-compatible defaults, live status and attribution, retention hint; invalid Max rows explained and not sent; snapshot mode hides the interval and requests history only                                                                                              |
| `liveStream.spec.ts`    | Default query streams all seven fields; new observations appear while the panel is open; district filter; Time series per facility; lost server → stale data kept → automatic recovery; ending a live query releases the server subscription and then the socket      |
| `accessibility.spec.ts` | axe-core scan (WCAG 2.0/2.1 A and AA, including colour contrast) of the config and query editors, in the dark and light themes, including error states                                                                                                                |

### WebSocket server — `node:test`

Contract and fixtures, PRNG determinism, simulation ranges over 7 simulated days, daily profile
(peaks above night values), temporal continuity, identical values for different intervals at the
same tick, history back-fill and bounds, protocol parsing, configuration validation, and
real-socket integration: hello, live and snapshot subscriptions, filters, history, rate limit,
payload limit (close 1009), origin allow-list, client and subscription limits, backpressure,
heartbeat, `/healthz`, graceful shutdown (close 1001) and clean-up of every subscription and timer.

## 4. Test quality checks

- **Mutation checks.** Key logic was deliberately broken and the tests were run again, to confirm
  that they fail. Recorded results:

  | Deliberate defect                                                           | Failing tests |
  | --------------------------------------------------------------------------- | ------------- |
  | Server: origin check disabled                                               | 1             |
  | Server: `unsubscribe` does not remove the subscription                      | 1             |
  | Plugin: no resubscription after a reconnect                                 | 4             |
  | Plugin: no eviction beyond Max rows                                         | 1             |
  | Plugin: socket never closed when idle                                       | 2             |
  | Plugin: one connection per `DataSource` instance instead of per data source | 3             |
  | Plugin: hidden query targets not skipped                                    | 1             |

  Every source file was restored afterwards from a backup and checked byte for byte with `cmp`.

- **Accessibility scans are not vacuous.** A verification run checked 14 axe rules on 75 nodes of the
  config editor, and a deliberately planted unlabelled input was reported as a `label` violation.
- **No hidden hangs.** Jest runs without `--forceExit`; open handles were fixed at their cause. After
  every run, the process list was checked for leftover test processes.
- **Repeated runs.** The end-to-end suite passed in consecutive runs, and the server suite passed three
  times in a row with coverage enabled.
- **A race fixed in Phase I.** Under coverage instrumentation, one server test checked the message
  order before the first live update had arrived. The test now waits for that message and always closes
  its client in `finally`, so a failure cannot leave a subscription that breaks the following tests.
  The server code was not changed.

## 5. Long-running and performance measurements

### 30-minute soak test (Phase F)

[Log](evidence/phase-f-soak/run.txt) · [samples](evidence/phase-f-soak/samples.json) ·
[server log](evidence/phase-f-soak/server.txt)

Setup:

- The real server.
- Six persistent WebSocket clients at intervals of 1, 1, 2, 5, 30 and 60 s, with different district
  filters.
- A Grafana Explore query in Chromium: 1 s, all districts, 2000 rows.
- A churn client that connected every 5 s, requested one hour of history and disconnected.

| Measure                       | Result                                                                                                                                |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Observations received         | 24 872, with 0 protocol errors and 0 unexpected closes                                                                                |
| Churn cycles                  | 360, with 0 failures                                                                                                                  |
| Browser JS heap               | 31.0 MB at start, then 34–38.7 MB, and 36.3 MB after 30 minutes (no growth trend)                                                     |
| Server heap                   | 14.7–18.1 MB                                                                                                                          |
| Server restart (5 s downtime) | Badge showed _Reconnecting_; the browser reconnected by itself 7.1 s after the server stopped; afterwards 1 client and 1 subscription |
| Browser closed                | Server counters returned to 0 clients and 0 subscriptions                                                                             |

The only console errors were the two expected `ERR_CONNECTION_REFUSED` messages while the server was
down.

### Worst-case rendering cost (Phase H)

[Measurement](evidence/phase-h-ui/performance-worst-case.json) ·
[screenshot](evidence/phase-h-ui/performance-worst-case.png)

Setup: a dashboard with a Table and a partitioned Time series, each 10 000 rows, live at 1 s, time
range 24 h, server history 1440 min. The CPU was profiled for 30 s in Chromium.

| Measure                          | Result                                                                            |
| -------------------------------- | --------------------------------------------------------------------------------- |
| Main thread busy                 | 3.3 %                                                                             |
| Plugin code                      | about 7.9 ms of CPU per second, about 3.8 ms per update for both queries together |
| Grafana's own rendering          | about 13.4 ms per second                                                          |
| JS heap after garbage collection | 35.6 MB → 37.0 MB                                                                 |

### Accessibility and contrast (Phase H)

[Contrast audit](evidence/phase-h-ui/contrast-audit.txt): every text element in the plugin's editors
meets WCAG AA in both themes. The lowest ratios are 5.32:1 (dark) and 6.48:1 (light) for the plugin's
own text, and 4.54:1 for Grafana's own validation label. The check is now automated by
`accessibility.spec.ts`.

## 6. Acceptance criteria and their evidence

The twelve demonstration criteria of the project brief, with the automated tests that check them.
How to show each one live: [DEMO_GUIDE.md](DEMO_GUIDE.md).

| #   | Criterion                                     | Checked by                                                                                                                                                                                                                     |
| --- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | The plugin is loaded                          | `configEditor.spec.ts` (plugin settings API), every end-to-end test                                                                                                                                                            |
| 2   | The author's full name is visible             | `configEditor.spec.ts`, `queryEditor.spec.ts`, `editors.test.tsx`                                                                                                                                                              |
| 3   | Save & test checks the real server            | `configEditor.spec.ts` (success with hello, ping and pong on the wire; failure with the server unreachable)                                                                                                                    |
| 4   | A WebSocket connection is established         | `configEditor.spec.ts`, `liveStream.spec.ts` (frames recorded from the browser's WebSocket)                                                                                                                                    |
| 5   | Live observations reach Grafana               | `liveStream.spec.ts` ("new observations appear …")                                                                                                                                                                             |
| 6   | District filtering works                      | `liveStream.spec.ts`, `pure.test.ts`                                                                                                                                                                                           |
| 7   | The default query returns all seven fields    | `liveStream.spec.ts`, `queryEditor.spec.ts`, `frames.test.ts`                                                                                                                                                                  |
| 8   | Numeric data can be visualised                | `liveStream.spec.ts` (Time series partitioned per facility)                                                                                                                                                                    |
| 9   | Connection failures are handled transparently | `liveStream.spec.ts`, `configEditor.spec.ts`, `datasource.test.ts`                                                                                                                                                             |
| 10  | Reconnection or recovery works                | `liveStream.spec.ts`, `resilience.test.ts`, [soak test](evidence/phase-f-soak/run.txt)                                                                                                                                         |
| 11  | Resources are cleaned up after unsubscribing  | `liveStream.spec.ts` (server counters back to 0), `MobilityConnection.test.ts`, ws-server `server.test.ts`                                                                                                                     |
| 12  | The AI panel's data contract remains intact   | contract consistency checks in both packages, `frames.test.ts`, [parser check](evidence/phase-g-e2e/ai-panel-parser-compatibility.txt), [combined-system check in Grafana](evidence/integration/after-0b77363/OBSERVATIONS.md) |

## 7. Known gaps

- The AI panel and the KPI panel are tested inside Grafana by a scripted combined-system check
  ([evidence/integration/](evidence/integration/after-0b77363/OBSERVATIONS.md)), not by the
  Playwright suite, because their code belongs to the teammate's plugins.
- Only Chromium on macOS was tested.
- `@grafana/plugin-e2e` 4.1.1 cannot switch visualizations in Grafana 13.3 (`setVisualization` stays on
  the suggestions tab). The tests therefore create dashboards with a preset panel type through the
  Grafana API.
- Time series axis labels are drawn on a canvas and cannot be read by the end-to-end tests; the units
  are covered by the Jest frame tests.
- ESLint's scaffold configuration does not lint `tests/`; the end-to-end tests are type-checked
  separately.
