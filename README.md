# EV Charge Analytics

Package up the Node-RED charging logic as a reusable TypeScript module. `EVChargeAnalytics` normalizes price data, applies taper-aware charge caps, and figures out the earliest charge-start segments that meet a target SoC while respecting scheduled loads.

<!-- Run `npx doctoc --notitle README.md` to update the content -->

<!-- START doctoc generated TOC please keep comment here to allow auto update -->
<!-- DON'T EDIT THIS SECTION, INSTEAD RE-RUN doctoc TO UPDATE -->

- [EV Charge Analytics](#ev-charge-analytics)
  - [Usage](#usage)
  - [Configuration notes](#configuration-notes)
  - [Example scenarios](#example-scenarios)
    - [Tesla Model S/X LR](#tesla-model-sx-lr)
    - [Tesla WallConnector (single-phase)](#tesla-wallconnector-single-phase)
  - [Result fields](#result-fields)
  - [Node-RED integration](#node-red-integration)

<!-- END doctoc generated TOC please keep comment here to allow auto update -->

## Usage

```ts
import { EVChargeAnalytics } from "ev-charge-analytics";

const analytics = new EVChargeAnalytics({
  batteryLevel: 30,
  targetBatteryLevel: 90,
  maxChargerAmps: 16,
  maxFuseAmps: 16,
  phaseCount: 3,
  wallWhPerBatteryPercentage: 900 / 0.92,
  priceLimit: 0.35,
  desiredDepartureTime: "07:00",
  prices: [
    // one entry per spot: { start: Date, end: Date, value: number (snt/kWh) }
    {
      start: new Date("2026-02-16T02:00:00.000Z"),
      end: new Date("2026-02-16T02:15:00.000Z"),
      value: 0.09,
    },
    // ...
  ],
  scheduledLoads: [
    {
      start: new Date("2026-02-15T22:00:00.000Z"),
      end: new Date("2026-02-16T05:30:00.000Z"),
      ampsUsage: 6,
      gridVoltageDrop: 6,
    },
  ],
});

const result = analytics.analyze();
```

Call `analytics.getSettings()` after construction to inspect which taper profile, voltage, and phase count were resolved.

## Configuration notes

- `maxChargerAmps` (required) — the rated current limit of the EVSE/charger.
- `maxFuseAmps` (required) — the fuse/breaker limit protecting the circuit; the lower of `maxChargerAmps` and `maxFuseAmps` is used as the effective ceiling.
- `phaseCount` (required) — number of AC phases; use `1` for single-phase or `3` for three-phase. Together with `voltage` this determines nominal charger output wattage.
- `voltage` (optional, default `230` V) — grid voltage override for non-European grids.
- `prices` accepts hourly price windows (no more daily/futures buckets).
- `empiricalTaperPoints` can be replaced with different cap curves when working with non-Tesla battery managers. Accepts a raw point array or a named profile string (e.g. `"Tesla-Model-S/X-LR-Raven"`). Omit it entirely to always run at nominal max power.
- Scheduled loads accept `ampsUsage` and optional `gridVoltageDrop`, letting you model current draw and cumulative grid voltage sag from competing appliances.
- Provide `wallWhPerBatteryPercentage`, the number of wall watt-hours that raises the battery by one percentage point (e.g., a Tesla Model S/X LR Raven with Wall Connector setup it is around `900 / 0.92`).
- `desiredDepartureTime` (optional, default `"00:00"`) — target departure time as `HH:mm`; the analyzer treats the next future occurrence as the planning horizon.

## Example scenarios

### Tesla Model S/X LR

```ts
const modelSLR = new EVChargeAnalytics({
  batteryLevel: 40,
  targetBatteryLevel: 95,
  maxChargerAmps: 16,
  maxFuseAmps: 16,
  phaseCount: 3,
  voltage: 230,
  wallWhPerBatteryPercentage: 900 / 0.92,
  priceLimit: 0.18,
  desiredDepartureTime: "06:00",
  empiricalTaperPoints: "Tesla-Model-S/X-LR-Raven",
});
const modelSResult = modelSLR.analyze();
console.log(modelSLR.getSettings()); // inspect resolved taper profile
```

### Tesla WallConnector (single-phase)

```ts
const wallConnector = new EVChargeAnalytics({
  batteryLevel: 20,
  targetBatteryLevel: 80,
  maxChargerAmps: 11,
  maxFuseAmps: 16,
  phaseCount: 1,
  voltage: 230,
  wallWhPerBatteryPercentage: 900 / 0.92,
  priceLimit: 0.25,
  desiredDepartureTime: "08:30",
  empiricalTaperPoints: "Tesla-Model-S/X-LR-Raven",
  scheduledLoads: [
    {
      start: new Date("2026-02-16T18:00:00.000Z"),
      end: new Date("2026-02-16T22:30:00.000Z"),
      ampsUsage: 5,
      gridVoltageDrop: 8,
    },
  ],
});
const wallConnectorResult = wallConnector.analyze();
```

## Result fields

| Field                                                | Type                  | Description                                                                           |
| ---------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------- |
| `energyToFullWallWh`                                 | `number`              | Wall Wh required to reach the target SoC from the current level.                      |
| `energyBeforeNextDesiredDepartureTimeWallWh`         | `number`              | Wall Wh deliverable across eligible windows before the next departure.                |
| `energyBeforeDayAfterNextDesiredDepartureTimeWallWh` | `number`              | Same, extended to the day-after departure slot.                                       |
| `potentialChargeAtDesiredDepartureTime`              | `number`              | Forecasted SoC (%) at the desired departure time.                                     |
| `potentialChargeAtDesiredDepartureTimeDayAfter`      | `number`              | Forecasted SoC (%) at the day-after departure.                                        |
| `mostExpensiveRequiredSpot`                          | `number \| "100"`     | Highest price slot needed to reach the target; `"100"` when unreachable.              |
| `chargeCompletedTime`                                | `string \| undefined` | ISO 8601 datetime when charging will finish, if determinable.                         |
| `nextChargeStartTime`                                | `string \| undefined` | ISO 8601 datetime of the earliest chargeable window start.                            |
| `chargingSegments`                                   | `PriceSegment[]`      | Planned charging segments sorted by start time (`start`, `end`, `value`, `loadAmps`). |

## Node-RED integration

Call `new EVChargeAnalytics(config).analyze()` from a function node and assign the result to `msg.payload`.
