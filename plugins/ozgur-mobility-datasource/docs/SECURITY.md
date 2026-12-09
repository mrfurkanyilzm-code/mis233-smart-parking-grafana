# Security

**Scope:** the `ws-server` WebSocket service and the `ozgur-mobility-datasource` plugin, as used for
local development and the course demonstration. The data is simulated and not sensitive, but the
components are built so that they are safe to run on a developer's computer.

## 1. Threat model

| Asset or risk                           | Assessment                                                                                                                 |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Data confidentiality                    | Low: all values are simulated. The stream must still not be readable by unrelated websites                                 |
| Availability of the developer's machine | The server must stay bounded in memory and CPU, whatever clients send                                                      |
| Grafana instance                        | Runs with anonymous **Admin** access and the default `admin`/`admin` login, so it must never be reachable from the network |
| Supply chain                            | npm dependencies; install scripts are disabled in both packages                                                            |
| Data integrity and honesty              | No invented, fallback or mislabelled data; simulated data is always labelled                                               |

Out of scope: a production deployment with real users. That would need authentication, TLS (`wss://`)
and a review of this document.

## 2. Controls in the WebSocket server

| Control                   | Implementation                                                                                                                                                                                                                                                                                                   |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loopback binding          | `WS_HOST=127.0.0.1` by default. Any non-loopback value logs a warning at start-up                                                                                                                                                                                                                                |
| Browser origin allow-list | `ALLOWED_ORIGINS` (default `http://localhost:3000,http://127.0.0.1:3000`). Other origins are rejected with HTTP 403 **before** the WebSocket handshake, so other websites open in the same browser cannot read the stream                                                                                        |
| Unknown paths             | HTTP 404 before the handshake. Only `/v1/stream` and `GET /healthz` exist                                                                                                                                                                                                                                        |
| Strict input parsing      | Only known message types and fields are accepted; everything else gets a `BAD_MESSAGE` error and is not processed. Binary frames are rejected                                                                                                                                                                    |
| Size limit                | 16 KiB per client message; larger frames close the connection with code 1009                                                                                                                                                                                                                                     |
| Rate limit                | Bursts of up to 20 messages, then 5 per second; excess messages are dropped                                                                                                                                                                                                                                      |
| Capacity limits           | `MAX_CLIENTS` (50) and `MAX_SUBSCRIPTIONS_PER_CLIENT` (10); over capacity → HTTP 503 or a `TOO_MANY_SUBSCRIPTIONS` error                                                                                                                                                                                         |
| Bounded memory            | History at most 1440 minutes × 8 facilities; responses are capped by `maxRows`                                                                                                                                                                                                                                   |
| Backpressure              | Live updates are skipped for a client whose send buffer exceeds 1 MiB, and the skipped updates are counted in `/healthz`                                                                                                                                                                                         |
| Outbound buffer limit     | A history, snapshot or other never-skipped message that would take a client's unsent data above 48 MiB closes that connection (code 1008, terminated after 1 s), so a client that requests data without reading it cannot grow the server's memory without limit. Counted as `overloadDisconnects` in `/healthz` |
| Dead connections          | Protocol-level ping every 30 s; clients that do not answer are terminated                                                                                                                                                                                                                                        |
| Configuration validation  | Every environment variable is validated; invalid values stop the server with a list of problems                                                                                                                                                                                                                  |
| Logging                   | JSON lines with event names and random client ids. No observation payloads, no secrets                                                                                                                                                                                                                           |
| Graceful shutdown         | SIGINT and SIGTERM close clients with code 1001 and clear every timer                                                                                                                                                                                                                                            |

**No authentication.** The server is a local development service for simulated data. Its protection is
the loopback binding plus the origin allow-list. Local non-browser programs can connect, because they
can send any `Origin` header anyway; `ALLOW_MISSING_ORIGIN=false` rejects clients that send none.

## 3. Controls in the plugin

| Control             | Implementation                                                                                                                                                                                                        |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No secrets          | All settings are non-sensitive `jsonData`; no API key or password exists. The scaffold's sample API key was removed from provisioning                                                                                 |
| Endpoint validation | Only `ws://` and `wss://` URLs without credentials or fragment are accepted. An unencrypted `ws://` endpoint on another host shows a warning                                                                          |
| Message validation  | Every server message is parsed strictly; every observation is checked against the contract. Invalid observations are dropped and counted, never shown                                                                 |
| No fallback data    | Connection problems are shown as notices, errors and the status badge; the plugin never generates values                                                                                                              |
| Bounded resources   | At most _Max rows_ rows per query, one socket per data source, closed when idle; every timer is cleared                                                                                                               |
| Rate-limit friendly | Subscribe and unsubscribe messages are paced below the server's rate limit; a subscribe without an answer is re-sent at most twice, then the query fails with an error (never an endless Loading state or retry loop) |
| Rendering           | React components from `@grafana/ui`; no `dangerouslySetInnerHTML`, no HTML from the server                                                                                                                            |

## 4. Grafana exposure

Grafana runs with anonymous **Admin** access and the default `admin`/`admin` login, which is
acceptable only because it is not reachable from the network. Since the team configuration of
2026-12-03, the shared `docker-compose.yml` publishes the port as `127.0.0.1:3000:3000` (loopback
only) and pins `grafana/grafana:13.3.2`, so a plain `docker compose up -d` is safe; the personal
override file used earlier is no longer needed. Check the binding with `docker port mis233-grafana`;
the expected output is `3000/tcp -> 127.0.0.1:3000`. Do not change the shared port mapping back to
`3000:3000`.

## 5. Dependency audit (2026-12-03)

### ws-server

`npm audit`: **0 vulnerabilities**. Runtime dependency: `ws` 8.23.1. Development dependencies:
`typescript` 5.9.2, `@types/node` 24.19.4, `@types/ws` 8.18.2. All versions are pinned exactly.

### Plugin

`npm audit` reports **27 findings (26 moderate, 1 high)**. All of them existed before this project
changed any dependency. The development dependency added in Phase I did not change the count.

| Source                                                                                                                                                                                   | Findings         | Why they do not reach users through this plugin                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `react-router` (1 high: ReDoS in `matchPath`; moderate: open-redirect and SSR issues) and `i18next`, reached through `@grafana/data`, `@grafana/runtime`, `@grafana/ui`, `@grafana/i18n` | runtime packages | These libraries are **externals** in the plugin's webpack configuration: Grafana provides them at run time and they are not included in `dist/module.js` (44 KB). The version that runs is Grafana's own, so the exposure depends on the Grafana version, not on this plugin |
| `glob`, `minimatch` and similar, reached through `jest`, `fork-ts-checker-webpack-plugin` and other build tools                                                                          | development only | Used only while building and testing on the developer's machine; not part of the plugin                                                                                                                                                                                      |

`npm audit fix --force` proposes **downgrading `@grafana/ui` to 11.2.10**, which would break the plugin
on Grafana 13. It must not be run. The right fix is to update the Grafana packages when Grafana
publishes patched versions.

### Dependency change in Phase I (approved)

| Package                | Version                    | Type           | License | Purpose                                     |
| ---------------------- | -------------------------- | -------------- | ------- | ------------------------------------------- |
| `@axe-core/playwright` | 4.14.1 (pinned exactly)    | devDependency  | MPL-2.0 | Accessibility scans in the Playwright tests |
| `axe-core`             | 4.14.1 (installed with it) | transitive dev | MPL-2.0 | Accessibility rule engine                   |

Both are used only by `tests/accessibility.spec.ts` and are not bundled into the plugin. The lockfile
grew by 27 lines, the total number of installed packages went from 1130 to 1132, and the audit result
stayed the same.

### Supply-chain settings

- `.npmrc` contains `ignore-scripts=true` in both packages, so dependency install scripts do not run.
- `npm ci` installs exactly the versions in `package-lock.json`.

## 6. Repository hygiene

- Not committed: `node_modules/`, `coverage/`, `test-results/`, `playwright/.auth/` (Grafana session
  state of the end-to-end tests) and log files. These are listed in the `.gitignore` files.
- The plugin's production build in `dist/` **is** committed (team decision, so Grafana loads the
  plugin from a fresh clone). It is generated by `npm run build` only; the source map uses
  `webpack://` paths and contains no local paths. The ws-server build output stays uncommitted.
- Grafana's own plugin folders under `plugins/` (installed or updated by Grafana at start-up) are not
  tracked; only the three team plugins are.
- The evidence in `docs/evidence/` contains screenshots, measurements and test outputs only. Local
  paths were replaced with placeholders, and no session cookies, tokens or credentials are included.
- The end-to-end tests use the default `admin`/`admin` login of the local development container. They
  are not credentials of any shared system.

## 7. Reporting a problem

This is a course project. Report security problems to the author, Özgür Keş, through the course
channels or the project repository instead of opening a public issue.
