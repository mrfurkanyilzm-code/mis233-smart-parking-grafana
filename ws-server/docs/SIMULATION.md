# Simulation Methodology

**Component:** `ws-server/src/simulation/` · **Author:** Özgür Keş · **Model version:** 1.0 (core model, no anomaly scenarios)

> **Data provenance.** Every observation produced by this server is **simulated**. The model is not
> connected to, trained on, or calibrated against real Istanbul parking, traffic, or air-quality
> sensors. "Live" means the data is transmitted in real time over WebSocket, not that it is measured.
> Facility names are representative labels only; they do not describe the real state of any facility.

## 1. Purpose

The simulator gives the Grafana data source and the AI visualization panel a coherent, reproducible
stream of observations that follows the shared seven-field contract
(`src/contract/mobility-contract.json`). It is designed to be **plausible and internally consistent**,
not to make empirical claims.

## 2. One world, three time scales

| Concept | Value | Meaning |
|---|---|---|
| Internal step (Δt) | 1000 ms | The single world advances exactly once per wall-clock second (`t = k·1000`). |
| Subscription interval | 1, 2, 5, 10, 30 or 60 s | Subscriptions **sample** the world at ticks where `t mod interval = 0`. They never advance or alter it. |
| History resolution | 60 000 ms | At ticks where `t mod 60000 = 0`, the state of every lot is stored in a bounded ring buffer. |

Consequences:

- Every client observes the **same world**. A 2 s and a 5 s subscriber receive identical values at `t = 10 s`.
- An observation's `time` is the **tick timestamp**, not the moment the message is sent.
- The live observation at a minute boundary is identical to the history record for that minute, so
  merging history and live data is safe with the composite key `(time, district, lot_name)`.
- On start-up, the world is created at `now − HISTORY_MINUTES` and advanced with the same 1 s steps up to
  `now` (back-fill). History and live data are therefore **one continuous process**. A test verifies
  that advancing in one shot or tick by tick gives identical results.
- If the process is paused for longer than 24 h of ticks (e.g. laptop sleep), the world is
  **re-anchored** at the current time (state reset to its targets) instead of replaying every missed tick.

## 3. Reproducibility

- Seeded generator: `mulberry32` (32-bit), normal variates by Box–Muller.
- Independent random streams: stream 0 for the city-wide PM2.5 drift, stream `i + 1` for lot `i`,
  derived with a splitmix32-style finaliser.
- Every tick draws random numbers in a fixed order, so `(seed, start time)` fully determines the output.
- At start-up every state variable is set to its target value for that time (warm start), so there is
  no artificial burn-in transient.
- The generator is **not** cryptographically secure and is used only for simulation noise.

## 4. Model

All coefficients are defined in `src/simulation/config.ts`. The tables below reproduce them.

### 4.1 Local time

Istanbul local time is computed with a fixed UTC+3 offset, because Turkey has not used daylight
saving time since 2016. Saturday and Sunday are treated as weekend days. Public holidays are not modelled.

### 4.2 Daily demand index

For local hour `h`:

```
demand(h) = clamp( w_m·g(h; 8.5, 1.2) + w_d·g(h; 13.0, 3.0) + w_e·g(h; 18.0, 1.5), 0, 1 )
g(h; c, s) = exp(−½·((h − c)/s)²)
```

| District | Weekday w_m / w_d / w_e | Weekend w_m / w_d / w_e | PM2.5 background (µg/m³) | Qualitative assumption |
|---|---|---|---|---|
| Beşiktaş | 0.80 / 0.70 / 0.95 | 0.35 / 0.75 / 0.90 | 24 | Mixed commercial and residential use, strong evening activity |
| Kadıköy | 0.60 / 0.60 / 1.00 | 0.30 / 0.80 / 1.00 | 22 | Leisure and residential hub, evening- and weekend-oriented |
| Levent | 1.00 / 0.90 / 0.80 | 0.15 / 0.30 / 0.25 | 25 | Business district, busy on weekdays and quiet at weekends |
| Şişli | 0.90 / 0.80 / 0.95 | 0.40 / 0.75 / 0.80 | 27 | Dense commercial area, busy throughout the week |

Note: Levent is treated as an analytical area, not an administrative district.

### 4.3 Facility targets

`target = night + (peak − night)·demand`

| District | Lot | Occupancy night → peak (%) | Traffic night → peak (%) |
|---|---|---|---|
| Beşiktaş | Beşiktaş Çarşı Katlı Otoparkı | 35 → 94 | 20 → 88 |
| Beşiktaş | Beşiktaş İskele Açık Otoparkı | 25 → 86 | 18 → 84 |
| Kadıköy | Kadıköy Rıhtım İSPARK | 30 → 92 | 18 → 85 |
| Kadıköy | Kadıköy Bahariye Katlı Otoparkı | 28 → 88 | 15 → 80 |
| Levent | Levent Metro & Plaza Garajı | 12 → 90 | 12 → 90 |
| Levent | Levent Büyükdere Ofis Otoparkı | 10 → 95 | 12 → 92 |
| Şişli | Nişantaşı Valikonağı Otoparkı | 32 → 96 | 22 → 90 |
| Şişli | Şişli Mecidiyeköy Katlı Otoparkı | 30 → 93 | 25 → 93 |

Four of these names match the fallback records in the teammate's AI panel, for consistency.

### 4.4 Temporal dynamics (Ornstein–Uhlenbeck)

Each state variable relaxes toward its target with time constant τ and has a random component with
long-run standard deviation σ (Euler–Maruyama, Δt = 1 s):

```
x ← x + (target − x)·Δt/τ + σ·√(2Δt/τ)·ε,   ε ~ N(0, 1)
```

| Variable | τ | σ | Target |
|---|---|---|---|
| Occupancy (%) | 1200 s (20 min) | 2.5 | facility occupancy target |
| Traffic density (%) | 480 s (8 min) | 4.0 | facility traffic target + 0.3 × max(0, cruising − 3) |
| Cruising noise (min) | 300 s | 0.5 | 0 |
| PM2.5 local noise (µg/m³) | 600 s | 2.0 | 0 |
| PM2.5 regional drift (µg/m³, city-wide) | 10 800 s (3 h) | 6.0 | 0 |

Occupancy responds more slowly than traffic, so parking fills up after traffic rises. The traffic
target includes a small coupling term: vehicles searching for parking are assumed to add to local
traffic. This is a modelling assumption, not a measured effect.

### 4.5 Parking search (cruising) duration

```
cruising = 3 + 19·logistic((occupancy − 85)/4) + 0.04·max(0, traffic − 50) + noise
```

Search time stays near its baseline at moderate occupancy and rises steeply as a facility approaches
capacity. This qualitative shape is inspired by the general discussion of "cruising for parking" in
the transport literature (the term was popularised by D. Shoup, *Cruising for parking*, Transport
Policy, 2006). The numbers above are **illustrative and not fitted** to that work or to any dataset.

### 4.6 PM2.5 concentration

```
pm25 = background(district) + regionalDrift + 0.25·traffic + 0.6·cruising + localNoise
```

This is a **designed correlation for demonstration**, not an emission or dispersion model.

- PM2.5 **concentration** (µg/m³) is not the same as the **quantity of emissions** caused by vehicles
  searching for parking. Real concentrations depend on meteorology, regional transport, other sources
  and secondary aerosol formation, none of which are modelled.
- Correlations in this simulated data **do not show** that the same relationship exists in real Istanbul traffic.
- Any downstream emission estimate (e.g. CO₂ per minute of cruising) needs its own documented
  assumptions, coefficients and units.

### 4.7 Output rounding and contract bounds

Internal state is unrounded. Each emitted value is rounded to one decimal place and then clamped to
the contract range (occupancy and traffic 0–100 %, PM2.5 15–120 µg/m³, cruising 2–25 min). Because
clamping happens after rounding, rounding can never move a value out of range. The contract's PM2.5
floor of 15 µg/m³ is a project convention. Real measurements can be lower.

## 5. Measured behaviour (development run, not a validation study)

A 7-day calibration run (seed 42, starting Monday 2026-11-30 00:00 Istanbul time, 604 800 ticks ×
8 lots = 4 838 400 observations) produced:

| Quantity | Result |
|---|---|
| Value ranges | occupancy 0.8–100, traffic 0–100, PM2.5 15–83.8, cruising 2–24.7 |
| Largest change between consecutive 1 s ticks | occupancy 0.6, traffic 1.4, PM2.5 0.8, cruising 0.6 |
| Share clamped at cruising floor (2 min) | 1.7 % (mostly at night) |
| Share clamped at PM2.5 floor (15 µg/m³) | 0.18 % |
| Run time for 7 simulated days | ≈ 1.8 s on an Apple M-series laptop |

These figures describe the **software's behaviour**. They are not evidence about real-world mobility.
The automated tests (`test/simulation.test.ts`) assert the properties that matter (ranges, continuity,
peaks, reproducibility, one shared world), using a different seed.

## 6. History store

- Minute-resolution ring buffer sized `(HISTORY_MINUTES + 1) × lot count`. The default is 360 min
  (2 888 observations) and the maximum is 1 440 min (at most 11 528 observations), so memory use is
  fixed, independent of uptime.
- Duplicates by `(time, district, lot_name)` are ignored, and so are out-of-order inserts.
- Queries are inclusive time ranges with an optional district filter. If `maxRows` is exceeded, the
  most recent rows are kept and the result is flagged as truncated.

## 7. Limitations

- Synthetic data only. No real sensors, no calibration, no validation against measurements.
- Facility capacities, prices, events, weather, holidays, Ramadan schedules and school calendars are not modelled.
- Lots in the same district share their demand curve. Their independent noise does not represent real spatial correlation.
- The city-wide PM2.5 drift is a single random process, not a meteorological model.
- Anomaly scenarios (event surge, traffic incident, pollution episode) are not implemented. They were evaluated as an optional extension and deferred.
