# Architecture

**Component:** `ozgur-mobility-datasource` (Grafana data source plugin) with `ws-server` ·
**Author:** Özgür Keş

This document explains how the plugin turns the WebSocket stream of the Urban Mobility server into
Grafana DataFrames, and why it is designed this way. The wire protocol is specified in
[ws-server/docs/PROTOCOL.md](../../../ws-server/docs/PROTOCOL.md) and the simulation in
[ws-server/docs/SIMULATION.md](../../../ws-server/docs/SIMULATION.md).

## 1. Design decisions

| Decision                                                                                       | Reason                                                                                                         | Consequence                                                                        |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| **Frontend-only streaming** (`query()` returns an RxJS `Observable`, `LoadingState.Streaming`) | No Go backend is needed and the Grafana container never has to reach the server; the browser connects directly | Grafana alerting, server-side expressions and reporting cannot use the data source |
| **No fallback data**                                                                           | Simulated, real and substitute data must never be confused                                                     | On failure the last data is kept and marked _stale_, and the problem is shown      |
| **One world, sampled by subscriptions** (server)                                               | All clients see identical values at the same tick; one timer, independent of the number of clients             | Different intervals differ only in sampling, never in values                       |
| **One shared socket per data source** (plugin)                                                 | Many panels and queries must not open many connections                                                         | Connection lifecycle, status and reconnection live in one place                    |
| **Fixed seven-field long-format frame**                                                        | The AI panel matches fields by name                                                                            | Native per-facility charts use Grafana's _Partition by values_ transformation      |
| **Pure, tested modules**                                                                       | Contract, time-window, filtering and frame logic is testable without Grafana                                   | Grafana-specific code is thin (`datasource.ts`, editors)                           |

## 2. Module overview

```
src/
  module.ts                     plugin registration (DataSource, ConfigEditor, QueryEditor)
  datasource.ts                 DataSourceApi: query(), testDatasource(), shared connection registry
  types.ts                      query and settings types, defaults and limits
  contract/                     mobility-contract.json (shared), contract-fixtures.json, types,
                                validator, composite key (time|district|lot_name)
  protocol/messages.ts          strict parser for server messages; client message builders
  transport/MobilityConnection.ts  socket lifecycle, subscriptions, liveness, reconnection, status$
  transport/backoff.ts          exponential backoff with jitter
  transport/probe.ts            one-off connection test used by "Save & test"
  query/settings.ts             settings validation (endpoint, timeouts, reconnection)
  query/normalize.ts            query defaults and validation
  query/timeWindow.ts           time-range semantics (live / snapshot / empty)
  query/filter.ts               district and metric selection
  query/retention.ts            "Max rows ≈ duration" hint
  query/runQuery.ts             one query: buffer, notices, metadata, state transitions
  frames/ObservationBuffer.ts   bounded, sorted, deduplicated row store
  frames/buildFrame.ts          rows → DataFrame (types, units, ranges)
  components/                   ConfigEditor, QueryEditor, ConnectionStatusBadge, Attribution
  test-utils/                   fake server, real-server launcher, request builders (tests only)
```

## 3. Query lifecycle

```mermaid
sequenceDiagram
  participant P as Grafana panel
  participant DS as DataSource.query()
  participant RQ as runMobilityQuery
  participant C as MobilityConnection (shared)
  participant S as ws-server
  P->>DS: DataQueryRequest (targets, time range)
  DS->>RQ: one Observable per visible target
  RQ->>C: stream(request)
  C->>S: connect (if no socket) and wait for hello
  S-->>C: hello (protocol, contract version, lots, limits, history window)
  C->>S: subscribe {mode, districts, intervalMs, history}
  S-->>C: subscribed, history (one message)
  C-->>RQ: history rows
  RQ-->>P: frame, LoadingState.Streaming
  loop every intervalMs
    S-->>C: observations
    C-->>RQ: rows
    RQ-->>P: updated frame (same key = refId)
  end
  P->>DS: unsubscribe (query changed or panel closed)
  RQ->>C: stream ends
  C->>S: unsubscribe
  Note over C: no streams left → close socket after 10 s idle
```

1. **Validation.** Invalid settings or queries return a Grafana error immediately, without connecting.
2. **Time window** (`resolveTimeWindow`):

   | Situation                                 | Plan                                                                          |
   | ----------------------------------------- | ----------------------------------------------------------------------------- |
   | `from > now`                              | empty frame with an info notice                                               |
   | Mode _Snapshot_                           | history `[from, min(to, now)]`, then `LoadingState.Done`                      |
   | Mode _Live_, `to` older than `now − 60 s` | historical snapshot with an info notice                                       |
   | Mode _Live_, range reaches "now"          | history `[from, now]`, then live updates; sliding window of width `to − from` |

3. **Buffering.** `ObservationBuffer` keeps rows sorted by time, drops duplicates by the composite key
   (the first copy wins), prunes rows that leave the sliding window, and drops the oldest rows beyond
   **Max rows**. Memory use per query is therefore bounded.
4. **Emission.** Every server message produces one new frame for the query (`key = refId`), so Grafana
   replaces the panel data. Connection-state changes cause an extra emission only when the connection
   degrades or recovers.

## 4. Connection management

`MobilityConnection` owns the socket and is shared by every query of one data source.

| Concern         | Behaviour                                                                                                                                                                                                                                                                                                                                                                                                              |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sharing         | A registry keyed by data source uid and settings: Grafana may create several `DataSource` instances for one data source (seen in Grafana 13.3: the panel editor's query editor and the panel's query runner receive different instances); they all use one connection and one status. Changed settings create a new connection; an unused old one is closed, and one still serving a query closes when that query ends |
| Lazy connect    | The socket opens with the first query and waits for `hello` (connection timeout, default 5 s)                                                                                                                                                                                                                                                                                                                          |
| Protocol check  | `hello.protocol` must be `urban-mobility.v1`; otherwise the connection fails permanently                                                                                                                                                                                                                                                                                                                               |
| Liveness        | After 15 s without any message the client sends an application ping; no pong within 5 s → treated as a lost connection                                                                                                                                                                                                                                                                                                 |
| Reconnection    | Exponential backoff starting at 1 s, ±20 % jitter, capped by _Maximum reconnect delay_; optional attempt limit                                                                                                                                                                                                                                                                                                         |
| Paced sending   | `subscribe` and `unsubscribe` messages go through a client-side budget (bursts of 16, then 4 per second), below the server's rate limit (20, then 5 per second), so the server does not drop them. A subscribe still waiting when its query is replaced is withdrawn. Liveness pings bypass the budget                                                                                                                 |
| Acknowledgement | Every subscribe must be answered (`subscribed`, data or an error for its id) within 5 s. Otherwise it is re-sent with the same id, at most 3 attempts per socket; after the last attempt the query ends with an error. `DUPLICATE_SUBSCRIPTION` in answer to a re-sent subscribe means the server already has it and counts as an acknowledgement                                                                      |
| Resubscription  | After a reconnect every active query is subscribed again; live queries request only the gap since their newest row                                                                                                                                                                                                                                                                                                     |
| Idle close      | When no query uses the connection, the socket closes after 10 s (quick query edits reuse it)                                                                                                                                                                                                                                                                                                                           |
| Status          | `status$` (RxJS `BehaviorSubject`) feeds the query editor badge; it emits on state changes only                                                                                                                                                                                                                                                                                                                        |

## 5. Error handling and recovery

| Situation                                                                 | What the user sees                                                                                                                                                                            | Query state                                      |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Server unreachable at start                                               | Badge _Connecting / Reconnecting_; panel warning "Not connected; no data received yet; reconnecting (attempt n, next try in s)"                                                               | Streaming (keeps retrying)                       |
| Connection lost while streaming                                           | Last data stays visible, panel warning "Stale data: connection lost; last update …"; badge _Reconnecting_                                                                                     | Streaming; `meta.custom.connection.stale = true` |
| Server back                                                               | Gap filled from history, warning disappears, badge _Connected_                                                                                                                                | Streaming                                        |
| Reconnect attempts exhausted, auto-reconnect off, or unsupported protocol | Grafana error with the reason                                                                                                                                                                 | Error, Observable completes                      |
| Subscription never acknowledged (3 attempts × 5 s)                        | Grafana error "The server did not acknowledge the query after 3 attempts …"; other queries are not affected                                                                                   | Error, completes                                 |
| Server rejects the subscription (`error` message)                         | Grafana error with the server's code and message                                                                                                                                              | Error, completes                                 |
| Malformed server message                                                  | Ignored; counted in the badge tooltip                                                                                                                                                         | unchanged                                        |
| Observation fails contract validation                                     | Dropped; warning notice with the count                                                                                                                                                        | unchanged                                        |
| "Save & test"                                                             | Success: server version, protocol, contract version, facilities, districts, provenance, round trip. Failure: a specific reason (cannot connect, timeout, wrong protocol, policy rejection, …) | —                                                |

Recoverable problems never call `error()` or `complete()` on the Observable, so Grafana keeps the
panel's subscription and the stream recovers by itself.

## 6. Resource management

- One socket per data source, closed 10 s after the last query ends (after any queued `unsubscribe`
  has been sent); every timer, including acknowledgement and send-budget timers, is cleared.
- Each query holds at most _Max rows_ rows (100–10 000).
- Ending a query sends `unsubscribe`; the server removes the subscription immediately
  (verified in Jest and Playwright tests through the server's `/healthz` counters).
- Server side: client, subscription, message-size and rate limits; bounded history; live updates
  are skipped for a client whose send buffer exceeds 1 MiB instead of queuing without limit, and a
  client whose unsent data would exceed 48 MiB is disconnected, so memory per client is bounded.

Measured results (30-minute soak, worst-case CPU profile) are in [TESTING.md](TESTING.md#5-long-running-and-performance-measurements).

## 7. Frame metadata

Each frame carries `meta.notices` (shown by Grafana as panel info and warnings) and `meta.custom`:

```json
{
  "provenance": "simulated",
  "protocol": "urban-mobility.v1",
  "contractVersion": "1.0.0",
  "serverVersion": "0.1.0",
  "contractComplete": true,
  "query": { "mode": "live", "district": "all", "metric": "all", "intervalMs": 5000 },
  "connection": {
    "state": "connected",
    "stale": false,
    "lastObservationTime": 1796234415000,
    "reconnectAttempt": 0,
    "nextRetryInMs": null
  }
}
```

The seven data fields are never changed by metadata. See [DATA_CONTRACT.md](DATA_CONTRACT.md).
