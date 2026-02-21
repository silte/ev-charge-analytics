import type { PriceWindow } from "./types";

export const HOUR_MS = 1000 * 60 * 60;

export const toNumber = (value: number | string | undefined): number => {
  const numeric = Number(value ?? 0);
  return Number.isFinite(numeric) ? numeric : 0;
};

export const clonePriceWindow = (window: PriceWindow): PriceWindow => ({
  start: new Date(window.start),
  end: new Date(window.end),
  value: toNumber(window.value),
});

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

export const hours = (ms: number) => ms / HOUR_MS;
export const hoursBetween = (a: Date, b: Date) =>
  hours(b.getTime() - a.getTime());

export const calculatePowerFromAmps = (
  amps: number,
  voltage: number,
  phaseCount: number,
) => amps * voltage * phaseCount;

export class ChargeAmountConverter {
  constructor(private readonly wallWhPerBatteryPercentage: number) {}

  wallWhToBatteryPercentage(wh: number) {
    return wh / this.wallWhPerBatteryPercentage;
  }

  batteryPercentageToWallWh(percentage: number) {
    return percentage * this.wallWhPerBatteryPercentage;
  }
}
