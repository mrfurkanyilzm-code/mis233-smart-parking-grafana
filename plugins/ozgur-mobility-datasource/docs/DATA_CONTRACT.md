# Data contract `urban-mobility` 1.0.0

**Owner:** Özgür Keş · **Consumers:** this data source, the Smart Parking AI panel, native Grafana panels

The data contract is the agreement between the WebSocket server, this plugin and the AI panel. The
field names, order, types and units below must not change without coordinating with every consumer.

## 1. Observation fields

One observation describes one parking facility at one moment.

| #   | Field              | JSON type | Grafana field type | Unit (Grafana unit id) | Valid range                              | Meaning                                                           |
| --- | ------------------ | --------- | ------------------ | ---------------------- | ---------------------------------------- | ----------------------------------------------------------------- |
| 1   | `time`             | integer   | `time`             | Unix epoch ms, UTC     | ≥ 2000-01-01, ≤ now + 1 day              | Simulation tick of the observation                                |
| 2   | `district`         | string    | `string`           | —                      | `Beşiktaş`, `Kadıköy`, `Levent`, `Şişli` | Analytical area (not necessarily an administrative district)      |
| 3   | `lot_name`         | string    | `string`           | —                      | 1–120 characters, no `\|`                | Parking facility name                                             |
| 4   | `occupancy_rate`   | number    | `number`           | percent (`percent`)    | 0–100                                    | Share of occupied spaces                                          |
| 5   | `traffic_density`  | number    | `number`           | percent (`percent`)    | 0–100                                    | Relative traffic density index                                    |
| 6   | `pm25`             | number    | `number`           | µg/m³ (`conμgm3`)      | 15–120                                   | Simulated PM2.5 **mass concentration** — not an emission quantity |
| 7   | `cruising_minutes` | number    | `number`           | minutes (`m`)          | 2–25                                     | Simulated average parking search (cruising) duration              |

Additional rules:

- An observation has **exactly** these seven keys; unknown or missing keys make it invalid.
- Numbers must be finite. Values are rounded to one decimal place by the server; numeric fields carry
  `decimals: 1`, `min` and `max` in their Grafana field config.
- Text fields are normalised to Unicode NFC, so Turkish characters compare reliably.
- The identity of an observation is the **composite key** `time|district|lot_name`. Eight facilities
  legitimately share each timestamp, so `time` alone is never used as a key. Duplicates are dropped and
  the first copy is kept.

### Facilities

| District | Facility (`lot_name`)            |
| -------- | -------------------------------- |
| Beşiktaş | Beşiktaş Çarşı Katlı Otoparkı    |
| Beşiktaş | Beşiktaş İskele Açık Otoparkı    |
| Kadıköy  | Kadıköy Rıhtım İSPARK            |
| Kadıköy  | Kadıköy Bahariye Katlı Otoparkı  |
| Levent   | Levent Metro & Plaza Garajı      |
| Levent   | Levent Büyükdere Ofis Otoparkı   |
| Şişli    | Nişantaşı Valikonağı Otoparkı    |
| Şişli    | Şişli Mecidiyeköy Katlı Otoparkı |

The names are representative and describe simulated facilities, not real facility data. Four of them
are the names already used by the AI panel.

### Example

```json
{
  "time": 1796234400000,
  "district": "Kadıköy",
  "lot_name": "Kadıköy Rıhtım İSPARK",
  "occupancy_rate": 72.4,
  "traffic_density": 58.1,
  "pm25": 34.7,
  "cruising_minutes": 6.3
}
```

## 2. The DataFrame the plugin returns

Each query returns **one long-format DataFrame**: one row per observation, sorted by `time`
(ascending), at most _Max rows_ rows.

| Metric selection          | Fields in the frame                                | AI panel compatible |
| ------------------------- | -------------------------------------------------- | ------------------- |
| **All metrics** (default) | all seven, in contract order                       | **yes**             |
| Parking occupancy         | `time`, `district`, `lot_name`, `occupancy_rate`   | no                  |
| Traffic density           | `time`, `district`, `lot_name`, `traffic_density`  | no                  |
| PM2.5 concentration       | `time`, `district`, `lot_name`, `pm25`             | no                  |
| Parking search duration   | `time`, `district`, `lot_name`, `cruising_minutes` | no                  |

`frame.refId` equals the query's `refId`. Field names are exactly the contract names; no
`displayName` or label renames them.

### Metadata

Status information never enters the data fields. It is carried in frame metadata:

- `meta.custom.provenance` is always `"simulated"`.
- `meta.custom.protocol`, `contractVersion`, `serverVersion`: what produced the data.
- `meta.custom.contractComplete`: `true` only for _All metrics_.
- `meta.custom.query`: mode, district, metric and interval of the query.
- `meta.custom.connection`: `state` (`connecting`, `connected`, `reconnecting`, `disconnected`,
  `failed`), `stale`, `lastObservationTime`, `reconnectAttempt`, `nextRetryInMs`.
- `meta.notices`: human-readable messages shown by Grafana in the panel header.

| Notice                                                                                                    | Severity | When                                  |
| --------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------- |
| "Simulated data: generated by the Urban Mobility simulator, not measured by real Istanbul sensors."       | info     | always                                |
| "Single-metric output is NOT compatible with the Smart Parking AI panel …"                                | warning  | single metric selected                |
| "Stale data: connection lost; last update …; reconnecting (attempt n, next try in s)."                    | warning  | connection lost after data arrived    |
| "Not connected; no data received yet; reconnecting …"                                                     | warning  | server unreachable before any data    |
| "The selected time range ends in the past, so live streaming is disabled; showing a historical snapshot." | info     | live query on a past range            |
| "The selected range starts before the server's available history (oldest: …)."                            | info     | range older than the server's history |
| "History was truncated to the most recent N rows (Max rows)."                                             | info     | history larger than Max rows          |
| "N observations failed contract validation and were dropped."                                             | warning  | invalid observations received         |

## 3. Time semantics

- The simulation advances in **1-second ticks**. Every observation's `time` is a tick timestamp (a
  multiple of 1000 ms), not the moment the message was sent.
- A live subscription with interval _I_ receives the ticks where `time mod I = 0`. Clients with
  different intervals see **identical values** at shared ticks.
- History has **one-minute resolution** (`time mod 60000 = 0`). A live observation on a minute
  boundary has the same key and values as the history row, so history and live data merge without
  duplicates.

## 4. Where the contract is defined

| File                                                   | Role                                                                                                             |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `ws-server/src/contract/mobility-contract.json`        | **Canonical** machine-readable definition (fields, units, ranges, districts, facilities, intervals, time limits) |
| `ws-server/src/contract/contract-fixtures.json`        | 7 valid and 25 invalid example observations with the expected rejection reasons                                  |
| `ws-server/src/contract/{observation,validate,key}.ts` | Types, constants, validator and composite key, derived from the JSON                                             |
| `plugins/ozgur-mobility-datasource/src/contract/*`     | Identical copies used by the plugin (the plugin build cannot import files outside `src/`)                        |

Automated consistency checks run in both packages:

1. `ws-server`: `npm run contract:check` — the two JSON files are deeply equal in both packages and
   have the same SHA-256 hash.
2. Plugin Jest: `src/contract/consistency.test.ts` — the same JSON comparison from the plugin side, and
   `validate.ts` and `key.ts` are identical in both packages apart from `.ts` import suffixes.
3. Both validators run the same fixture file, so a logic difference is detected even when the files
   still match.

## 5. Changing the contract

1. Agree on the change with every consumer (at least the AI panel owner).
2. Edit the canonical files in `ws-server/src/contract/` and raise `contractVersion`
   (major for removed or renamed fields or changed units, minor for additive changes).
3. Copy the changed files to `plugins/ozgur-mobility-datasource/src/contract/`.
4. Run `npm run contract:check` and `npm test` in `ws-server/`, and `npm run test:ci` in the plugin.
5. Update this document, [TEAMMATE_INTEGRATION.md](TEAMMATE_INTEGRATION.md) and
   [ws-server/docs/PROTOCOL.md](../../../ws-server/docs/PROTOCOL.md).
