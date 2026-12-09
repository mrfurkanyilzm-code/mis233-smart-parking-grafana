# WebSocket Protocol — `urban-mobility.v1`

**Server:** `ws-server/` · **Author:** Özgür Keş · **Contract version:** 1.0.0

This document is the full specification of the protocol between the Urban Mobility WebSocket
server and its clients (primarily the `ozgur-mobility-datasource` Grafana plugin). It is meant to
be simple enough to re-implement from scratch.

> All data is **simulated** (`"provenance": "simulated"`). See [SIMULATION.md](SIMULATION.md).

## 1. Endpoints

| Endpoint | Purpose |
|---|---|
| `ws://127.0.0.1:8080/v1/stream` | WebSocket stream (default host and port) |
| `GET http://127.0.0.1:8080/healthz` | JSON health status (`200` when running, `503` while stopping) |

The server binds to the IPv4 loopback interface by default. The Grafana plugin connects **from the
browser**, so `127.0.0.1` refers to the developer's own machine, not to the Grafana container.

### Handshake checks (before the WebSocket upgrade)

| Condition | HTTP response |
|---|---|
| Path is not `/v1/stream` | `404 Not Found` |
| `Origin` header present but not in `ALLOWED_ORIGINS` | `403 Forbidden` |
| No `Origin` header and `ALLOW_MISSING_ORIGIN=false` | `403 Forbidden` |
| `MAX_CLIENTS` connections already open, or server not running | `503 Service Unavailable` |
| Plain HTTP request to `/v1/stream` | `426 Upgrade Required` |

Browsers always send an `Origin` header, so the allow-list stops other websites open in the same
browser from reading the stream. Non-browser local tools usually send no `Origin` header and are
accepted by default.

## 2. Message format

- UTF-8 JSON text frames. Binary frames are rejected with `BAD_MESSAGE`.
- Every message is an object with `"v": 1` and a `"type"`.
- Client messages are parsed strictly: unknown types or unknown fields → `BAD_MESSAGE`.
- Maximum client message size: 16 KiB. Larger frames close the connection with code `1009`.
- Rate limit: bursts of up to 20 messages, then 5 messages/s sustained. Excess messages are
  dropped, and a `RATE_LIMITED` error is sent at most once per second. The error carries no
  `subscriptionId`, so a client cannot tell which `subscribe` was dropped: clients should pace their
  messages below this limit and treat a `subscribe` that gets no answer as lost (see §5).
- **Observation objects contain exactly the seven contract fields** (`time`, `district`,
  `lot_name`, `occupancy_rate`, `traffic_density`, `pm25`, `cruising_minutes`). Connection
  metadata, provenance and errors are only ever carried in the envelope.

## 3. Client → server

### `subscribe`

```json
{
  "v": 1,
  "type": "subscribe",
  "id": "A-live",
  "mode": "live",
  "districts": ["Beşiktaş", "Kadıköy"],
  "intervalMs": 5000,
  "history": { "fromMs": 1796230800000, "toMs": 1796234400000, "maxRows": 2000 }
}
```

| Field | Rules |
|---|---|
| `id` | 1–64 characters of `[A-Za-z0-9_.:-]`, unique among this connection's live subscriptions |
| `mode` | `"live"` (history, if requested, then continuous updates) or `"snapshot"` (history only) |
| `districts` | `"all"` or a non-empty list of unique districts: `Beşiktaş`, `Kadıköy`, `Levent`, `Şişli` (NFC-normalised) |
| `intervalMs` | Required for `live`: one of `1000, 2000, 5000, 10000, 30000, 60000` |
| `history` | Required for `snapshot`, optional for `live` (`null` or omitted = none). `fromMs ≤ toMs`, non-negative integer epoch ms. `maxRows` 1–10 000 (default 2 000) |

### `unsubscribe`

```json
{ "v": 1, "type": "unsubscribe", "id": "A-live" }
```

### `ping`

```json
{ "v": 1, "type": "ping", "nonce": "health-check-1" }
```

`nonce` is a string of at most 64 characters and is echoed in the `pong`.

## 4. Server → client

### `hello` — sent immediately after the connection opens

```json
{
  "v": 1, "type": "hello",
  "protocol": "urban-mobility.v1", "serverVersion": "0.1.0", "contractVersion": "1.0.0",
  "provenance": "simulated",
  "districts": ["Beşiktaş", "Kadıköy", "Levent", "Şişli"],
  "lots": [{ "district": "Beşiktaş", "lot_name": "Beşiktaş Çarşı Katlı Otoparkı" }, "…"],
  "limits": {
    "tickMs": 1000, "allowedIntervalsMs": [1000, 2000, 5000, 10000, 30000, 60000],
    "historyResolutionMs": 60000, "historyWindowMinutes": 360,
    "maxSubscriptions": 10, "maxHistoryRows": 10000, "maxPayloadBytes": 16384
  },
  "history": { "oldestMs": 1796212800000, "newestMs": 1796234400000 },
  "serverTime": 1796234412345
}
```

A client should verify `protocol === "urban-mobility.v1"` before subscribing.

### `subscribed` — acknowledgement

```json
{ "v": 1, "type": "subscribed", "subscriptionId": "A-live", "mode": "live", "districts": ["Beşiktaş", "Kadıköy"], "intervalMs": 5000 }
```

### `history` — requested back-fill (one message)

```json
{
  "v": 1, "type": "history", "subscriptionId": "A-live", "mode": "live",
  "requested": { "fromMs": 1796230800000, "toMs": 1796234400000, "maxRows": 2000 },
  "available": { "fromMs": 1796212800000, "toMs": 1796234400000 },
  "truncated": false, "matched": 244,
  "observations": [ { "time": 1796230800000, "district": "Beşiktaş", "lot_name": "…", "occupancy_rate": 71.3, "traffic_density": 64.0, "pm25": 41.2, "cruising_minutes": 4.6 } ]
}
```

- One-minute resolution, ascending time order. Within the range, the bounds are inclusive.
- A `toMs` in the future is treated as "now".
- If more than `maxRows` rows match, the **most recent** `maxRows` rows are returned and `truncated` is `true`.
- `available` shows what the server holds, so a client can explain gaps (e.g. "range starts before available history").

### `observations` — live updates (live mode only)

```json
{ "v": 1, "type": "observations", "subscriptionId": "A-live", "observations": [ { "time": 1796234415000, "…": "…" } ] }
```

- The first `observations` message is sent **immediately** after subscribing and holds the current state.
- Afterwards, one message is sent at every tick where `time mod intervalMs = 0`, with one
  observation per facility in the selected districts.
- `time` is the simulation tick timestamp (whole seconds). It is not the send time.
- Under backpressure (more than 1 MiB of unsent data to this client), live updates are skipped
  rather than queued without limit. History, acknowledgements and errors are never skipped or
  shortened; instead, a client whose unsent data would exceed 48 MiB is disconnected (§5).

### `unsubscribed`

```json
{ "v": 1, "type": "unsubscribed", "subscriptionId": "A-live" }
```

### `pong`

```json
{ "v": 1, "type": "pong", "nonce": "health-check-1", "serverTime": 1796234412400 }
```

### `error`

```json
{ "v": 1, "type": "error", "code": "INTERVAL_OUT_OF_RANGE", "message": "\"intervalMs\" must be one of 1000, 2000, 5000, 10000, 30000, 60000", "subscriptionId": "A-live" }
```

| Code | Meaning |
|---|---|
| `BAD_JSON` | Frame is not valid JSON |
| `BAD_MESSAGE` | Wrong shape, unknown type or field, invalid id, districts or history, or a binary frame |
| `UNSUPPORTED_VERSION` | `v` is missing or not `1` |
| `INTERVAL_OUT_OF_RANGE` | `intervalMs` missing (live) or not an allowed value |
| `DUPLICATE_SUBSCRIPTION` | A live subscription with this `id` already exists on this connection |
| `TOO_MANY_SUBSCRIPTIONS` | Per-connection live subscription limit reached |
| `UNKNOWN_SUBSCRIPTION` | `unsubscribe` for an id that is not active |
| `RATE_LIMITED` | Messages are being dropped because of the rate limit |
| `INTERNAL_ERROR` | Unexpected server-side failure while handling the message |

Errors never close the connection. Only the conditions in §5 do.

## 5. Connection lifecycle

| Event | Behaviour |
|---|---|
| Heartbeat | The server sends a WebSocket ping every 30 s. A client that has not answered the previous ping is terminated (close `1006` on the client). Browsers answer pings automatically. |
| Message > 16 KiB | Connection closed with `1009` |
| Client does not read its data | A message that is never skipped (history, snapshot, acknowledgement, error) and would take this client's unsent data above 48 MiB (`maxBufferedBytes`) is not sent. The connection is closed with `1008` ("Client is not reading; too much unsent data") and terminated 1 s later if the close handshake has not finished, which releases its buffers (a client that is not reading never sees the close frame; it observes `1006`). Its subscriptions are removed. 48 MiB is above the largest legitimate burst: 20 maximum-size history replies (10 000 rows, about 1.7 MB each) |
| Server shutdown (SIGINT/SIGTERM) | Every client receives close `1001` ("Server shutting down"). Clients that do not close within 3 s are terminated. |
| Client disconnect | All of its subscriptions are removed immediately |

Clients should reconnect with exponential backoff and jitter, then re-send their `subscribe`
messages. Duplicate rows between a history back-fill and live data must be removed using the
composite key `(time, district, lot_name)`, never the timestamp alone.

**Acknowledgements.** An accepted `subscribe` is answered with `subscribed` (and, if requested,
`history`); a rejected one with an `error` carrying its id. A `subscribe` dropped by the rate limit
gets no answer at all. Re-sending it with the same id is safe: a live subscription the server
already holds is answered with `DUPLICATE_SUBSCRIPTION` and stays active (the Grafana plugin treats
that answer as an acknowledgement), and a repeated snapshot only returns its history again, whose
rows the composite key de-duplicates.

**Server restarts.** A restarted server builds a new simulated world (back-filled from
`now − HISTORY_MINUTES`), so values for timestamps that a client already holds may differ from
the previous run. The Grafana plugin keeps the first copy of every key, so rows already shown never
change, and asks only for the gap since its newest row.

**Health endpoint fields.** Besides status and versions, `/healthz` reports `clients`,
`liveSubscriptions`, `droppedMessages` (live updates skipped because of backpressure),
`overloadDisconnects` (connections closed because the client did not read its data), the history
window and `memory` (`rssBytes`, `heapUsedBytes`, `heapTotalBytes`) for long-running observation.

## 6. Time model (summary)

There is **one** simulated world, advanced in 1 s ticks. Subscriptions only sample it, so two
clients with different intervals receive identical values at shared ticks. History is recorded
every 60 s. See [SIMULATION.md §2](SIMULATION.md#2-one-world-three-time-scales).

## 7. Minimal client example (Node.js 24, built-in WebSocket)

```js
const ws = new WebSocket('ws://127.0.0.1:8080/v1/stream');
ws.onmessage = (event) => {
  const message = JSON.parse(event.data);
  if (message.type === 'hello') {
    ws.send(JSON.stringify({ v: 1, type: 'subscribe', id: 'demo', mode: 'live', districts: 'all', intervalMs: 2000 }));
  } else if (message.type === 'observations') {
    console.log(message.observations.length, 'observations at', new Date(message.observations[0].time).toISOString());
  } else if (message.type === 'error') {
    console.error(message.code, message.message);
  }
};
```
