# Urban Mobility WebSocket Data Source for Grafana

**Smart Parking & Urban Mobility Intelligence** · MIS 233 Advanced Web Development, Boğaziçi University,
Fall 2026 · **Developed by Özgür Keş**  
**Team:** Özgür Keş (WebSocket server and this data source) · Muhammet Furkan Yılmaz (Smart Parking AI panel and City KPI panel)

A custom Grafana data source plugin (`ozgur-mobility-datasource`) that streams parking occupancy,
traffic density, PM2.5 concentration and parking search duration for four Istanbul analytical areas
(Beşiktaş, Kadıköy, Levent, Şişli) over a real WebSocket connection. It feeds native Grafana panels and
the **Smart Parking AI panel** and **City KPI panel** by Muhammet Furkan Yılmaz through a fixed
seven-field data contract.

> **Simulated data.** Every value comes from the documented simulation in
> [`ws-server`](../../ws-server/docs/SIMULATION.md). No real municipal sensors are used. "Live" means
> real-time transmission of simulated values. PM2.5 _concentration_ is not an emission quantity, and
> relationships in the simulation are modelling assumptions, not research findings.

![Example dashboard with a Table and a per-facility Time series](docs/evidence/final-checks/example-dashboard-import.png)

## Contents

1. [Components](#components)
2. [Architecture](#architecture)
3. [Requirements](#requirements)
4. [Installation and start-up](#installation-and-start-up)
5. [Configuration](#configuration)
6. [Using the query editor](#using-the-query-editor)
7. [Data contract](#data-contract)
8. [Error handling](#error-handling)
9. [Testing](#testing)
10. [Assumptions and limitations](#assumptions-and-limitations)
11. [Security](#security)
12. [Course requirements and targeted bonus categories](#course-requirements-and-targeted-bonus-categories)
13. [Documentation index](#documentation-index)

## Components

| Component                         | Location                                           | Technology                           | Owner                  |
| --------------------------------- | -------------------------------------------------- | ------------------------------------ | ---------------------- |
| Urban Mobility WebSocket server   | [`ws-server/`](../../ws-server/README.md)          | Node.js 24, TypeScript, `ws`         | Özgür Keş              |
| Urban Mobility data source plugin | `plugins/ozgur-mobility-datasource/` (this folder) | Grafana plugin SDK 13.2, React, RxJS | Özgür Keş              |
| Smart Parking AI panel            | `plugins/mis233-smartparkingai-panel/`             | Grafana panel plugin                 | Muhammet Furkan Yılmaz |
| City KPI panel                    | `plugins/mis233-smartparking-kpi-panel/`           | Grafana panel plugin                 | Muhammet Furkan Yılmaz |

## Architecture

```mermaid
flowchart LR
  subgraph Mac["Developer's Mac"]
    subgraph Server["ws-server (127.0.0.1:8080)"]
      SIM["Seeded simulation<br/>one world, 1 s ticks"] --> HIST["Bounded history<br/>1-minute resolution"]
      SIM --> WS["/v1/stream<br/>urban-mobility.v1"]
      HIST --> WS
      HEALTH["GET /healthz"]
    end
    subgraph Browser["Browser (Grafana UI)"]
      DS["Urban Mobility data source<br/>one shared WebSocket per data source"]
      DS -->|"DataFrames: 7 contract fields"| AI["Smart Parking AI panel"]
      DS --> NATIVE["Table / Time series"]
    end
    WS <-->|"WebSocket (JSON)"| DS
  end
  GRAFANA["Grafana container<br/>127.0.0.1:3000"] -->|"serves the plugin code"| Browser
```

- The plugin is **frontend-only**: the WebSocket is opened by the browser, not by the Grafana container.
  `ws://127.0.0.1:8080` therefore refers to your own computer, and the shared Docker Compose file does
  not need to change.
- All queries of a data source share **one** socket. Grafana may create several `DataSource` instances
  for the same data source; they share the connection, too.
- Live queries receive the requested history first, then continuous updates. Rows are deduplicated by
  the composite key `(time, district, lot_name)` and bounded by **Max rows**.

Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · protocol:
[ws-server/docs/PROTOCOL.md](../../ws-server/docs/PROTOCOL.md).

## Requirements

- macOS (tested on Apple Silicon, macOS 27), Node.js 24 (≥ 24.5) and npm
- Docker Desktop / Docker Engine with Docker Compose (Grafana runs in a container)
- Grafana ≥ 13.2 (the shared `docker-compose.yml` pins `grafana/grafana:13.3.2`, the tested version)

## Installation and start-up

Run the commands from the repository root (`~/Projects/mis233-smart-parking-grafana`). Each block can
be pasted into the macOS Terminal.

> **Two separate services.** The system needs two programs running at the same time:
>
> | Service                          | How it runs                                | Address                         |
> | -------------------------------- | ------------------------------------------ | ------------------------------- |
> | Grafana (with the three plugins) | Docker container, `docker compose up -d`   | <http://127.0.0.1:3000>         |
> | Urban Mobility WebSocket server  | Node.js process in a Terminal, `npm start` | `ws://127.0.0.1:8080/v1/stream` |
>
> `docker compose up -d` starts **only Grafana**; it does not start the WebSocket server. Start the
> server separately (step 2) and keep its Terminal window open. The start order does not matter:
> panels opened before the server is running reconnect by themselves once it is up.

### 1. Build the plugin (only after changing its source)

The production build in `dist/` is committed (team decision), so Grafana loads the plugin from a
fresh clone without building. Build it only after changing the source, and commit the changed
`dist/` files together with the source:

```bash
cd plugins/ozgur-mobility-datasource
npm ci            # installs the exact locked dependencies (install scripts are disabled by .npmrc)
npm run build     # production build into dist/
cd ../..
```

`npm run dev` rebuilds on every file change during development. The build writes the current date
into `dist/plugin.json` (`"updated"`), so a rebuild on another day changes that line even when the
source is unchanged; there is no need to commit such a rebuild.

### 2. Start the WebSocket server

```bash
cd ws-server
npm ci
npm run build
npm start         # listens on ws://127.0.0.1:8080/v1/stream; stop with Ctrl + C
```

Check it from a second Terminal window: `curl -s http://127.0.0.1:8080/healthz`. Server options
(port, seed, history length, origins, limits) are listed in the [ws-server README](../../ws-server/README.md).

### 3. Start Grafana

```bash
docker compose up -d
```

The shared `docker-compose.yml` binds Grafana to `127.0.0.1:3000` only, so it is reachable from your
own computer and not from the local network. It runs `grafana/grafana:13.3.2` with anonymous **Admin**
access and the default `admin`/`admin` login for local development, and mounts `./plugins` and
`./provisioning`. Check the binding with `docker port mis233-grafana`; the expected output is
`3000/tcp -> 127.0.0.1:3000`.

Open **<http://127.0.0.1:3000>** in the browser. This is the address used and verified in every test
and screenshot of this project. If another address such as `http://localhost:3000` does not open in
your browser, use `http://127.0.0.1:3000` instead. Both addresses are accepted by the WebSocket
server's origin check.

After rebuilding the plugin, reload the browser page. After changing `src/plugin.json`, restart
Grafana with `docker restart mis233-grafana`.

### 4. The data source

The shared `provisioning/datasources/urban-mobility.yml` creates the data source **OZGUR Urban
Mobility** (uid `ozgur-urban-mobility`, default data source) when Grafana starts. It uses the default
endpoint `ws://127.0.0.1:8080/v1/stream`. The provisioned dashboard _Istanbul Smart Parking AI &
Sustainability Command Center_ queries it with _Metric = All metrics_.

1. **Connections → Data sources → OZGUR Urban Mobility**. Provisioned data sources are read-only in
   the UI.
2. Click **Test**. A real connection is opened; the result shows the server version, protocol,
   contract version, the number of facilities and districts, the data provenance and the round-trip time.

To add another instance by hand: **Connections → Data sources → Add new data source → Urban Mobility
(WebSocket)**, leave the endpoint empty and click **Save & test**. The example in
[`provisioning/datasources/datasources.yml`](provisioning/datasources/datasources.yml) shows every
setting; the shared provisioning file is the one Grafana reads.

## Configuration

| Setting                    | Default                         | Allowed values                                  | Purpose                                                                |
| -------------------------- | ------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------- |
| WebSocket endpoint         | `ws://127.0.0.1:8080/v1/stream` | `ws://` or `wss://`, no credentials or fragment | Server address, as seen **from the browser**                           |
| Connection timeout         | 5000 ms                         | 1000–30000 ms                                   | Time to open the socket and receive the server `hello`                 |
| Reconnect automatically    | on                              | on / off                                        | Retry after unexpected disconnects                                     |
| Maximum reconnect delay    | 30000 ms                        | 1000–120000 ms                                  | Upper bound of the exponential backoff (±20 % jitter, starting at 1 s) |
| Maximum reconnect attempts | 0 (unlimited)                   | 0–1000                                          | Consecutive failures before the query reports an error                 |

Invalid values are explained next to the field. An unencrypted `ws://` endpoint on another computer
shows a warning. The plugin stores no secrets: all settings are non-sensitive `jsonData`.

## Using the query editor

| Field    | Options                                                                                                                                       | Notes                                                                                                          |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| District | All districts, Beşiktaş, Kadıköy, Levent, Şişli                                                                                               | Each district has two parking facilities                                                                       |
| Metric   | **All metrics (AI panel compatible)**, Parking occupancy (%), Traffic density (%), PM2.5 concentration (µg/m³), Parking search duration (min) | Only _All metrics_ returns the full contract; single metrics show a compatibility warning                      |
| Mode     | Live, Snapshot                                                                                                                                | Live: history for the time range, then continuous updates. Snapshot: history only                              |
| Interval | 1, 2, 5, 10, 30, 60 s                                                                                                                         | Live mode only; how often the server sends updates                                                             |
| Max rows | 100–10000 (default 2000)                                                                                                                      | Oldest rows are dropped first. The editor shows how long this lasts, e.g. "2000 rows ≈ 21 min of live updates" |

The footer shows the live connection state (Not connected, Connecting, Connected, Reconnecting,
Connection failed), the "Simulated data" label and the attribution. Time-range rules:

- A range that ends now (for example _Last 1 hour_) streams live with a sliding window of the same width.
- A range that ended more than 60 s ago returns a **historical snapshot** and says so.
- A range in the future returns no data, with an explanation.
- History has one-minute resolution and is bounded by the server's window (360 minutes by default).

For a per-facility chart, choose one metric, a **Time series** visualization and the Grafana
transformation **Partition by values** on `lot_name`.

## Data contract

Every complete observation has exactly these fields, in this order:

| Field              | Grafana type | Unit                    | Range                            |
| ------------------ | ------------ | ----------------------- | -------------------------------- |
| `time`             | time         | Unix epoch milliseconds | —                                |
| `district`         | string       | —                       | Beşiktaş, Kadıköy, Levent, Şişli |
| `lot_name`         | string       | —                       | one of 8 facility names          |
| `occupancy_rate`   | number       | percent                 | 0–100                            |
| `traffic_density`  | number       | percent                 | 0–100                            |
| `pm25`             | number       | µg/m³                   | 15–120                           |
| `cruising_minutes` | number       | minutes                 | 2–25                             |

The contract is defined once in `mobility-contract.json` and kept identical in both packages by
automated checks. Full description, frame metadata and the change procedure:
[docs/DATA_CONTRACT.md](docs/DATA_CONTRACT.md). For the AI panel: [docs/TEAMMATE_INTEGRATION.md](docs/TEAMMATE_INTEGRATION.md).

## Error handling

- **No fallback data.** The plugin never invents values. Connection problems are always visible.
- While the server is unreachable, the last data **stays on screen, marked as stale** (panel warning
  and `meta.custom.connection.stale = true`); the query keeps streaming and reconnects automatically.
  After reconnecting, only the missing gap is requested.
- Permanent problems (reconnect attempts exhausted, protocol mismatch, rejected query) end the query
  with a Grafana error message.
- Invalid server messages are ignored and counted; invalid observations are dropped and reported.

The full state model is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#5-error-handling-and-recovery).

## Testing

| Suite                                                              | Command                                              | Result (2026-12-07)                                 |
| ------------------------------------------------------------------ | ---------------------------------------------------- | --------------------------------------------------- |
| Plugin unit and integration tests (Jest)                           | `npm run test:ci`                                    | **170/170** passed, 12 suites; 95.4 % line coverage |
| Plugin end-to-end tests (Playwright, real Grafana and real server) | `npx playwright test`                                | **19/19** passed (incl. 4 accessibility scans)      |
| ws-server tests (`node:test`, real sockets)                        | `npm test` in `ws-server/`                           | **140/140** passed; 98.1 % line coverage            |
| Type checking, lint, production build                              | `npm run typecheck`, `npm run lint`, `npm run build` | all pass                                            |

How to run each suite, what it covers, and the long-running, performance and accessibility
measurements: [docs/TESTING.md](docs/TESTING.md). Raw outputs and screenshots are in
[docs/evidence](docs/evidence/README.md); the final screenshots and test outputs of 2026-12-07 are in
[docs/evidence/final-evidence](docs/evidence/final-evidence/README.md).

## Assumptions and limitations

- **Simulated data only.** Facility names are representative. The simulation's relationships
  (for example between occupancy, cruising time and PM2.5) are modelling assumptions and do not show
  that the same relationships exist in Istanbul. See [SIMULATION.md](../../ws-server/docs/SIMULATION.md).
- **Frontend streaming.** Queries run in the browser, so Grafana alerting, server-side expressions,
  reporting and public dashboards cannot use this data source ("Alerting: Not supported").
- **Local development service.** The server has no authentication; it is meant for `127.0.0.1`.
- **Bounded history.** One-minute resolution, at most 1440 minutes (default 360). A restarted server
  builds a new simulated world; rows already on screen are kept, new rows come from the new world.
- **Max rows is a memory bound.** At 1 s with all districts, 8 rows arrive per second, so older rows
  (including history) are replaced quickly; the editor shows the resulting time span.
- **Single metric ≠ AI panel input.** Only _All metrics_ is compatible with the AI panel.
- Tested on macOS with Chromium and Grafana 13.3.2; other platforms were not tested.

## Security

Loopback binding, browser `Origin` allow-list, strict message validation, size and rate limits,
bounded memory, no secrets, Grafana bound to `127.0.0.1`, and a dependency audit with explanations:
[docs/SECURITY.md](docs/SECURITY.md).

## Course requirements and targeted bonus categories

These are the categories the project targets; grading is the instructor's decision.

| Requirement / category                                     | Where it is met                                                                                                                                                                                                                | Evidence                                                                                                                                                                                           |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plugin builds and runs in Grafana                          | `npm run build`; loaded in Grafana 13.3.2                                                                                                                                                                                      | e2e test "plugin is installed"; [final checks](docs/evidence/final-checks)                                                                                                                         |
| Full name visible in the plugin                            | "Developed by Özgür Keş" in the config and query editors                                                                                                                                                                       | e2e tests; [final screenshots](docs/evidence/final-evidence/README.md)                                                                                                                             |
| Screenshot of the working plugin with the developer's name | Query editor streaming live data with "Developed by Özgür Keş"; config editor with the attribution                                                                                                                             | [04-query-editor.png](docs/evidence/final-evidence/screenshots/04-query-editor.png), [01-config-editor-attribution.png](docs/evidence/final-evidence/screenshots/01-config-editor-attribution.png) |
| README with installation and start-up instructions         | This README ([Installation and start-up](#installation-and-start-up)) and the [ws-server README](../../ws-server/README.md)                                                                                                    | —                                                                                                                                                                                                  |
| Source code, `plugin.json` and build scripts               | `src/`, [`src/plugin.json`](src/plugin.json), `package.json` scripts (`build`, `dev`, `typecheck`, `lint`, `test:ci`) with the webpack configuration in `.config/`; ws-server `package.json` scripts                           | —                                                                                                                                                                                                  |
| Dashboard JSON (optional)                                  | The provisioned team dashboard (`provisioning/dashboards/smart-parking-dashboard.json`) and [an example dashboard](docs/examples/smart-parking-dashboard.json)                                                                 | —                                                                                                                                                                                                  |
| Custom Data Source Plugin (+5)                             | This plugin: config editor, query editor, `query()`, `testDatasource()`                                                                                                                                                        | [ARCHITECTURE.md](docs/ARCHITECTURE.md)                                                                                                                                                            |
| WebSocket-based live data (+5)                             | Real WebSocket server and streaming queries (`LoadingState.Streaming`)                                                                                                                                                         | e2e tests on the wire messages; [30-minute soak](docs/evidence/phase-f-soak/run.txt)                                                                                                               |
| Advanced Data Source Operations (up to +5)                 | Live/snapshot modes, history back-fill, time-range semantics, district and metric filtering, deduplication, bounded buffers, shared connection, reconnection with gap fill, stale-data handling, connection status, validation | [ARCHITECTURE.md](docs/ARCHITECTURE.md)                                                                                                                                                            |
| Good Code Quality (up to +3)                               | TypeScript strict, lint, pure tested modules, shared contract with consistency checks, accessibility (WCAG AA) in both themes                                                                                                  | [TESTING.md](docs/TESTING.md)                                                                                                                                                                      |
| Automated Tests (+1)                                       | 170 Jest + 19 Playwright + 140 `node:test` tests                                                                                                                                                                               | [final checks](docs/evidence/final-checks)                                                                                                                                                         |
| Public GitHub repository (bonus)                           | <https://github.com/mrfurkanyilzm-code/mis233-smart-parking-grafana> (public)                                                                                                                                                  | —                                                                                                                                                                                                  |
| Demonstration video on YouTube (+1)                        | Team video of 1–2 minutes, planned in [DEMO_GUIDE.md](docs/DEMO_GUIDE.md#4-team-video-plan-at-most-120-seconds); not yet recorded                                                                                              | —                                                                                                                                                                                                  |

Both team members submit the same files separately; the team members are listed at the top of this
README. Submission requirements, screenshots and the demonstration video:
[docs/DEMO_GUIDE.md](docs/DEMO_GUIDE.md).

## Documentation index

| Document                                                                                                                                               | Content                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)                                                                                                           | Design, modules, streaming lifecycle, error handling, resource management                               |
| [docs/DATA_CONTRACT.md](docs/DATA_CONTRACT.md)                                                                                                         | Fields, DataFrame shape, metadata, contract files and change procedure                                  |
| [docs/TEAMMATE_INTEGRATION.md](docs/TEAMMATE_INTEGRATION.md)                                                                                           | How the Smart Parking AI panel consumes the frames; coordination notes                                  |
| [docs/INTEGRATION_HANDOFF.md](docs/INTEGRATION_HANDOFF.md)                                                                                             | Combined-system test with both Smart Parking panels: prioritised findings (P0/P1/P2) and remaining work |
| [docs/TESTING.md](docs/TESTING.md)                                                                                                                     | Test suites, commands, results, soak, performance, accessibility                                        |
| [docs/SECURITY.md](docs/SECURITY.md)                                                                                                                   | Threat model, controls, dependency audit                                                                |
| [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md)                                                                                                     | Symptoms, causes and fixes                                                                              |
| [docs/DEMO_GUIDE.md](docs/DEMO_GUIDE.md)                                                                                                               | Screenshot and demo-video instructions                                                                  |
| [docs/DOCKER_EVALUATION.md](docs/DOCKER_EVALUATION.md)                                                                                                 | Whether and how to containerise the WebSocket server                                                    |
| [docs/examples/smart-parking-dashboard.json](docs/examples/smart-parking-dashboard.json)                                                               | Importable example dashboard                                                                            |
| [ws-server/README.md](../../ws-server/README.md), [PROTOCOL.md](../../ws-server/docs/PROTOCOL.md), [SIMULATION.md](../../ws-server/docs/SIMULATION.md) | Server, protocol and simulation model                                                                   |

## License

Apache License 2.0 (see [LICENSE](LICENSE), inherited from the Grafana plugin template).
