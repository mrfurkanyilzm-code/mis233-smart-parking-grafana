# Audit remediation evidence: F2 and F3 (2026-12-09)

Real runs on macOS (Apple Silicon), Node 24, Grafana 13.3.2 (`grafana/grafana:13.3.2`, published on
`127.0.0.1:3000`). All data is simulated. Local paths in the outputs are replaced with `<repo>`,
`<clean-clone-of-main>` and `<scratch>`.

## F2: a query could stay in Loading indefinitely

**Cause.** The server drops messages above its rate limit (bursts of 20, then 5 per second) and sends
`RATE_LIMITED` without a subscription id. A dropped `subscribe` was never answered, so its query
waited forever. In the audit, 25 simultaneous queries on one connection left 5 of them in Loading.

**Fix (plugin only; the server and the protocol are unchanged).**

- Subscribe and unsubscribe messages are paced by a client-side budget (bursts of 16, then 4 per
  second), below the server's limit. A queued subscribe is withdrawn when its query is replaced.
- Every subscribe must be answered within 5 s. Otherwise it is re-sent with the same id (at most
  3 attempts per socket, also paced), then the query ends with `LoadingState.Error` and a clear
  message. A `DUPLICATE_SUBSCRIPTION` answer to a re-sent subscribe counts as an acknowledgement,
  so a slow answer never creates a second subscription or an error.
- Acknowledgement and send timers are cleared on cancellation, completion, disconnection and
  disposal. Reconnection, stale-data handling and the seven-field frame are unchanged.

| File | Content |
| --- | --- |
| [f2-before-main.txt](f2-before-main.txt) | The new real-server regression test run against unfixed `main` (3b6fdbc): fails, the 25 queries never all finish |
| [f2-regression-tests.txt](f2-regression-tests.txt) | The 14 new F2 tests (9 with a fault-injecting test server, 5 against the real ws-server), all passing |

## F3: unbounded outbound buffering for a client that does not read

**Cause.** History and snapshot replies are never skipped. A client that requested snapshots without
reading them made the server buffer them until the heartbeat dropped the client (about 60 s).

**Fix (ws-server only).** A message that is never skipped and would take a client's unsent data above
48 MiB (`maxBufferedBytes`) is not sent. The connection is closed with code 1008 and terminated 1 s
later if the close handshake has not finished, which releases its buffers. Its subscriptions are
removed, and the event is counted as `overloadDisconnects` in `/healthz`. Valid replies are never
truncated. 48 MiB is above the largest legitimate burst (20 maximum-size history replies, about
33 MB). Live updates keep the existing 1 MiB skip rule.

| File | Content |
| --- | --- |
| [f3-memory-before-after.txt](f3-memory-before-after.txt) | Same diagnostic before and after. Before: heap 291 MB after 60 s, released only by the heartbeat. After: the client is closed between 20 and 30 s, when its unsent data reaches 48 MiB, and memory returns to the baseline at once. Also shows that 20 maximum-size replies to a reading client are still delivered |

## Regression checks after the fix

| File | Content |
| --- | --- |
| [test-summary.txt](test-summary.txt) | ws-server 145/145 (5 new), contract check 4/4, plugin Jest 184/184 (14 new), coverage |
| [playwright.txt](playwright.txt) | 19/19 end-to-end tests against the real Grafana with the rebuilt plugin |
| [integration-two-panel-check.txt](integration-two-panel-check.txt) | The provisioned two-panel dashboard (AI and KPI panels, not modified) receives live data, shows the stale state when the server stops and recovers about 1.5 s after the restart; no subscription is left afterwards |
