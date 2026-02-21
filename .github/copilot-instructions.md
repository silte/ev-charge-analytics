# Copilot Instructions

## Project overview

`ev-charge-analytics` is a TypeScript ESM library that calculates optimal EV charging schedules from hourly spot prices, configured home loads, a taper profile, and a target battery SoC. It is framework-agnostic and designed for use in Node-RED function nodes and similar automation pipelines.

## Repository layout

```
src/
  index.ts           – EVChargeAnalytics class (public API entry point)
  types.ts           – All interfaces and types (EVChargeConfig, EVChargeResult, EVChargeSettings, …)
  common.ts          – Pure math helpers (clamp, hoursBetween, ChargeAmountConverter, …)
  prices.ts          – Builds PriceCacheData from raw price windows
  segments.ts        – Merges scheduled loads into LoadSegment / PriceSegment arrays
  taper.ts           – Resolves empiricalTaperPoints from a named profile or raw array
  taper-profiles.ts  – TAPER_PROFILES constant (keyed by profile name string)
  power-calculator.ts– ChargePowerCalculator: amps → watts, taper attenuation per segment
test/
  *.spec.ts          – Vitest unit tests, one file per source module + integration spec
```

## Technology choices

- **Language**: TypeScript 5, strict mode, ESM (`"type": "module"`)
- **Build**: `tsc` → `dist/`
- **Test**: Vitest (`vitest run`); fake timers via `vi.useFakeTimers()` / `vi.setSystemTime()`
- **No runtime dependencies** — only `devDependencies`

## Core types (src/types.ts)

| Type                     | Purpose                                                                                                                                       |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `EVChargeConfig`         | Constructor input — required: `targetBatteryLevel`, `maxChargerAmps`, `maxFuseAmps`, `phaseCount`, `wallWhPerBatteryPercentage`, `priceLimit` |
| `EVChargeSettings`       | Resolved runtime settings returned by `getSettings()`                                                                                         |
| `EVChargeResult`         | Return type of `analyze()` — includes `chargingSegments: PriceSegment[]` sorted by start time                                                 |
| `PriceWindow`            | `{ start, end, value }` — one hourly price slot                                                                                               |
| `ScheduledLoad`          | `{ start, end, ampsUsage, gridVoltageDrop? }` — overlapping home load                                                                         |
| `LoadSegment`            | Sub-slice of a window with summed `loadAmps` and `gridVoltageDrop`                                                                            |
| `PriceSegment`           | Intersection of `PriceWindow` and `LoadSegment`                                                                                               |
| `TaperProfile`           | `ReadonlyArray<{ power: number; level: number }>` sorted ascending by `level`                                                                 |
| `SupportedTaperProfiles` | `keyof typeof TAPER_PROFILES` — currently `"Tesla-Model-S/X-LR-Raven"`                                                                        |

## Base logic — segments × prices

Everything in the library is built on the intersection of **load segments** and **price windows**.

### 1. Load segments (`segments.ts`)

`createSegmentsWithLoadAmps` takes the full list of `ScheduledLoad` entries and a `[start, end]` query range and returns a set of non-overlapping `LoadSegment` slices that cover that range exactly. The algorithm:

1. Collects every boundary timestamp from the scheduled loads that overlaps the query range, plus the range endpoints themselves.
2. Sorts those timestamps and creates one segment per consecutive pair.
3. For each sub-segment, sums the `ampsUsage` and `gridVoltageDrop` of every load that overlaps it.

The result is a flat list where each slice has a _constant_ `loadAmps` and `gridVoltageDrop` — no load changes mid-slice.

### 2. Price segments (`prices.ts`)

`buildPriceCacheData` iterates over the raw hourly `PriceWindow` list and calls `segmentsWithLoadAmps(window.start, window.end)` for every window. Each returned `LoadSegment` is promoted to a `PriceSegment` by annotating it with the window's `value`. This produces two flat arrays:

- `priceSegmentsAll` — every sub-slice tagged with its price, regardless of the price limit.
- `priceSegmentsEligible` — the same, filtered to `value ≤ priceLimit`.

A single original hourly window can therefore expand into **multiple `PriceSegment` entries** whenever scheduled loads start or stop mid-hour.

### 3. Available power per segment (`power-calculator.ts`)

`ChargePowerCalculator.segmentAvailablePowerW(soc, segment)` converts a `PriceSegment` into watts using:

```
availableCurrent = max(0, maxFuseAmps − segment.loadAmps)
effectiveVoltage = voltage − segment.gridVoltageDrop
rawW             = availableCurrent × effectiveVoltage × phaseCount
capW             = taperCapAtSoC(soc)           // linear interpolation or full power
availablePowerW  = min(rawW, capW)
```

`maxChargerAmps` acts as the taper ceiling; `maxFuseAmps` minus home load amps is the circuit constraint. The lower of the two wins.

### 4. Charging plan (`index.ts — buildChargingPlan`)

The greedy planner:

1. Takes `priceSegmentsAll` (or `priceSegmentsEligible` depending on context), clips each segment to `[now, nextDeparture]`.
2. Sorts ascending by `value` (cheapest first), then ascending by `start` as a tie-breaker.
3. Accumulates `availablePowerW × segmentHours` wall Wh, tracking simulated SoC so the taper cap adjusts dynamically.
4. Stops as soon as accumulated Wh ≥ `energyToFullWallWh`, recording the fractional `readyAtTime` inside that final segment.

The same iteration runs twice — once with `priceLimit = null` (all segments) to determine `mostExpensiveRequiredSpot`, and once with the real limit to determine `chargeCompletedTime` and `nextChargeStartTime`.

## Key implementation details

- **Effective amps cap** = `Math.min(maxChargerAmps, maxFuseAmps) - loadAmps` for each segment.
- **Voltage drop**: `gridVoltageDrop` is subtracted from the configured `voltage` before computing watts.
- **Taper**: once SoC ≥ `taperKneeStartPct`, power is linearly interpolated between the empirical `power` points.
- **Charging plan** builds greedily: cheapest segments first within the `[now, nextDeparture]` window.
- `mostExpensiveRequiredSpot` returns `"100"` (string) when the target is unreachable within the window.

## Coding conventions

- All source files use **named exports only**; `index.ts` is the sole class export.
- New interfaces belong in `types.ts`; keep `src/` modules focused on a single concern.
- Write tests in `test/<module>.spec.ts`; use `vi.setSystemTime()` to pin `new Date()` calls.
- Prefer `toSorted` / `toReversed` (non-mutating) over `sort` / `reverse`.
- Use `toNumber()` from `common.ts` whenever casting config values that might arrive as strings.
- No `any`; prefer `unknown` with type guards when needed.

## Adding a new taper profile

1. Add an entry to `TAPER_PROFILES` in `src/taper-profiles.ts`.  
   Points must be sorted **ascending by `level`** (SoC %).
2. The `SupportedTaperProfiles` union type updates automatically via `keyof typeof TAPER_PROFILES`.
3. Add at least one test in `test/taper.spec.ts` covering the new profile name.

## Running locally

```bash
npm run build   # compile TypeScript
npm test        # run all Vitest specs
```
