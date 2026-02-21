# EV Charge Analytics

Package up the Node-RED charging logic as a reusable TypeScript module. `EVChargeAnalytics` normalizes price data, applies taper-aware charge caps, and figures out the earliest charge-start segments that meet a target SoC while respecting scheduled loads.

## Usage

```ts
import { EVChargeAnalytics } from "ev-charge-analytics";

const analytics = new EVChargeAnalytics({
  batteryLevel: 30,
  targetBatteryLevel: 90,
  maxAmps: 16,
  wallWhPerBatteryPercentage: 900 / 0.92,
  priceLimit: 0.35,
  desiredDepartureTime: "07:00",
  prices: [
    /* hourly spots as Dates */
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

Read the `settings` object on the returned result to confirm which defaults or overrides the analyzer used.

## Configuration notes

- `phaseCount` and `voltage` let the class support three-phase chargers, single-phase systems, and alternate grid voltages.
- `prices` accepts hourly price windows (no more daily/futures buckets).
- `empiricalTaperPoints` can be replaced with different cap curves when working with non-Tesla battery managers.
- Scheduled loads accept `ampsUsage` and `gridVoltageDrop`, letting you model current draw and cumulative grid voltage sag from competing appliances.
- Provide `wallWhPerBatteryPercentage`, the number of wall watt-hours that raises the battery by one percentage point (e.g., a Tesla Model S/X LR Raven with Wall Connector setup it is around `900 / 0.92`).
- The `empiricalTaperPoints` property also accepts a known profile name (e.g. `"Tesla-Model-S/X-LR-Raven"`). Omit it entirely if you prefer to always run at nominal max power.

## Example scenarios

### Tesla Model S/X LR

```ts
const modelSLR = new EVChargeAnalytics({
  batteryLevel: 40,
  targetBatteryLevel: 95,
  maxAmps: 16,
  wallWhPerBatteryPercentage: 900 / 0.92,
  priceLimit: 0.18,
  desiredDepartureTime: "06:00",
  phaseCount: 3,
  voltage: 230,
  empiricalTaperPoints: "Tesla-Model-S/X-LR-Raven",
});
const modelSResult = modelSLR.analyze();
```

### Tesla WallConnector (single-phase export minded)

```ts
const wallConnector = new EVChargeAnalytics({
  batteryLevel: 20,
  targetBatteryLevel: 80,
  maxAmps: 11,
  wallWhPerBatteryPercentage: 900 / 0.92,
  priceLimit: 0.25,
  desiredDepartureTime: "08:30",
  phaseCount: 1,
  voltage: 230,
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

## Remaining work

- Hook the TS package into your Node-RED flow by calling `new EVChargeAnalytics(config).analyze()` from a function node and passing the result directly onto `msg`.
- Author regression tests that exercise `capacityWallWh` and `estimateReadyAt` with seed pricing and load data.
