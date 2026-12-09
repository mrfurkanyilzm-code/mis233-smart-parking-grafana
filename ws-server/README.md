# Urban Mobility WebSocket Server

Part of **Smart Parking & Urban Mobility Intelligence** (MIS 233 — Advanced Web Development,
Boğaziçi University, Fall 2026). **Developed by Özgür Keş.**

A Node.js 24 + TypeScript server that streams **simulated** parking occupancy, traffic density,
PM2.5 concentration and parking-search duration for four Istanbul analytical areas (Beşiktaş,
Kadıköy, Levent, Şişli) over WebSocket. It feeds the `ozgur-mobility-datasource` Grafana plugin.

> **Simulated data.** No real municipal sensors are used. "Live" means real-time transmission of
> simulated values. See [docs/SIMULATION.md](docs/SIMULATION.md) for the model and its limitations.

## Features

- Real WebSocket streaming (`ws` library), protocol `urban-mobility.v1` ([docs/PROTOCOL.md](docs/PROTOCOL.md))
- One deterministic, seeded simulation world shared by all clients, advanced in 1 s ticks
- Live and snapshot subscriptions, district filtering, intervals from 1 s to 60 s
- Bounded minute-resolution history (back-filled at start-up, 360 min by default)
- Strict validation of every client message and of the shared seven-field data contract
- Origin allow-list, payload limit, client and subscription limits, rate limiting, heartbeat, backpressure
- `GET /healthz` (status, clients, subscriptions, dropped updates, history window, memory),
  structured JSON logs, graceful shutdown on SIGINT and SIGTERM
- Automated tests with Node's built-in test runner, including real-socket integration tests

## Requirements

- Node.js ≥ 24.5 (`.nvmrc` pins 24) and npm
- Runtime dependency: `ws`. Development dependencies: `typescript`, `@types/node`, `@types/ws`

## Quick start

```bash
cd ws-server
npm ci              # install exact locked dependencies
npm run build       # compile TypeScript to dist/
npm start           # start on ws://127.0.0.1:8080/v1/stream
```

Check it from a second terminal window:

```bash
curl -s http://127.0.0.1:8080/healthz
```

Stop the server with **Ctrl + C** (sends SIGINT; clients receive close code 1001).

**A separate service.** This server runs as its own Node.js process, independent of Grafana.
`docker compose up -d` in the repository root starts only Grafana (<http://127.0.0.1:3000>); start
this server in its own Terminal window and keep it open while Grafana is in use.

During development, `npm run dev` runs the TypeScript sources directly (Node 24 type stripping)
and restarts when files change.

## Scripts

| Script | Purpose |
|---|---|
| `npm run dev` | Run `src/index.ts` with `--watch` |
| `npm run build` | Clean `dist/` and compile with `tsconfig.build.json` |
| `npm start` | Run the compiled server (`dist/index.js`) |
| `npm run typecheck` | Type-check sources and tests |
| `npm test` | Run all tests (`node --test`) |
| `npm run test:coverage` | Run the tests with Node's experimental coverage report |
| `npm run contract:check` | Check that the shared contract files in ws-server and the plugin are identical |

## Configuration (environment variables)

| Variable | Default | Rules |
|---|---|---|
| `WS_HOST` | `127.0.0.1` | IP address or `localhost`. Non-loopback values log a warning |
| `WS_PORT` | `8080` | 0–65535 |
| `SIM_SEED` | `233` | 0–4294967295 |
| `HISTORY_MINUTES` | `360` | 1–1440 |
| `ALLOWED_ORIGINS` | `http://localhost:3000,http://127.0.0.1:3000` | Comma-separated http(s) origins |
| `ALLOW_MISSING_ORIGIN` | `true` | `true` / `false` (affects non-browser clients only) |
| `MAX_CLIENTS` | `50` | 1–500 |
| `MAX_SUBSCRIPTIONS_PER_CLIENT` | `10` | 1–50 |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |

Invalid values stop the server at start-up with a list of every problem. Example:

```bash
WS_PORT=9090 LOG_LEVEL=debug npm start
```

## Browser `localhost` vs. container `localhost`

The Grafana plugin opens the WebSocket **in the browser**, which runs on your Mac. So
`ws://127.0.0.1:8080/v1/stream` reaches this server directly, even though Grafana itself runs in
Docker. The Grafana container never connects to this server, and the shared Docker Compose file
does not need to change.

## Security notes

- Local development service. It has **no authentication**, so keep the default loopback binding.
- Browsers are restricted by the `Origin` allow-list. Non-browser clients on the same machine can always connect.
- Inputs are bounded: 16 KiB message limit, strict schema, rate limit, client and subscription limits, bounded history.
- Logs contain connection and subscription events only, never observation payloads or secrets.
- Dependency audit at the time of writing: `npm audit` reports 0 vulnerabilities for this package.

## Project layout

```
src/
  index.ts              entry point (config, logging, signals)
  config.ts             environment parsing and validation
  logger.ts             JSON-lines logger
  version.ts            server version and data provenance
  contract/             shared data contract (canonical copy) and validator
  protocol/             message types and strict client-message parser
  simulation/           seeded PRNG, profiles, engine, schedule, history store
  server/               HTTP + WebSocket server, world clock, rate limiter
test/                   node:test unit and integration tests
docs/                   PROTOCOL.md, SIMULATION.md
```

## Related documentation

The Grafana plugin's documentation covers the parts that span both components:
[architecture](../plugins/ozgur-mobility-datasource/docs/ARCHITECTURE.md),
[data contract](../plugins/ozgur-mobility-datasource/docs/DATA_CONTRACT.md),
[testing and results](../plugins/ozgur-mobility-datasource/docs/TESTING.md),
[security](../plugins/ozgur-mobility-datasource/docs/SECURITY.md),
[troubleshooting](../plugins/ozgur-mobility-datasource/docs/TROUBLESHOOTING.md) and the
[Docker evaluation](../plugins/ozgur-mobility-datasource/docs/DOCKER_EVALUATION.md).
