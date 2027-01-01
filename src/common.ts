import type { PriceWindow } from "./types.js";

/** Milliseconds in one hour. */
export const HOUR_MS = 1000 * 60 * 60;

/**
 * Coerces a value that may arrive as a string, number, or undefined to a finite
 * number. Returns `0` for `NaN`, `Infinity`, or `undefined`.
 */
export const toNumber = (value: number | string | undefined): number => {
  const numeric = Number(value ?? 0);
  return Number.isFinite(numeric) ? numeric : 0;
};

/** Returns a deep copy of a `PriceWindow`, normalising `value` through `toNumber`. */
export const clonePriceWindow = (window: PriceWindow): PriceWindow => ({
  start: new Date(window.start),
  end: new Date(window.end),
  value: toNumber(window.value),
});

/**
 * Clamps `[start, end]` to the intersection with `[min, max]`.
 * Returns `null` when the two ranges do not overlap.
 */
export const clamp = (
  start: Date,
  end: Date,
  min: Date,
  max: Date,
): [Date, Date] | null => {
  const s = new Date(Math.max(start.getTime(), min.getTime()));
  const e = new Date(Math.min(end.getTime(), max.getTime()));
  return s < e ? [s, e] : null;
};

/** Converts milliseconds to fractional hours. */
export const hours = (ms: number) => ms / HOUR_MS;

/** Returns the number of hours between two dates (can be negative if `a > b`). */
export const hoursBetween = (a: Date, b: Date) =>
  hours(b.getTime() - a.getTime());

/**
 * Calculates AC power in watts from current, voltage, and phase count.
 * `P = I × V × phases`
 */
export const calculatePowerFromAmps = (
  amps: number,
  voltage: number,
  phaseCount: number,
) => amps * voltage * phaseCount;

/**
 * Converts between wall watt-hours and battery SoC percentage using a fixed
 * `wallWhPerBatteryPercentage` loss-adjusted constant.
 */
export class ChargeAmountConverter {
  /** @param wallWhPerBatteryPercentage Wall Wh required to raise the battery by one percentage point. */
  constructor(private readonly wallWhPerBatteryPercentage: number) {}

  /** Converts wall watt-hours to the equivalent battery SoC percentage change. */
  wallWhToBatteryPercentage(wh: number) {
    return wh / this.wallWhPerBatteryPercentage;
  }

  /** Converts a battery SoC percentage change to the required wall watt-hours. */
  batteryPercentageToWallWh(percentage: number) {
    return percentage * this.wallWhPerBatteryPercentage;
  }
}
