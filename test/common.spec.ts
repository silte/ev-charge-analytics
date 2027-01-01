import { describe, expect, it } from "vitest";
import { toNumber, clamp, ChargeAmountConverter } from "../src/common.js";

describe("common utilities", () => {
  it("coerces values to numbers with safe fallback", () => {
    expect(toNumber("5.5")).toBe(5.5);
    expect(toNumber(undefined)).toBe(0);
    expect(toNumber("not-a-number")).toBe(0);
  });

  it("clamps overlapping windows and returns null when no intersection", () => {
    const start = new Date("2026-02-15T00:00:00Z");
    const end = new Date("2026-02-15T02:00:00Z");
    const min = new Date("2026-02-15T01:00:00Z");
    const max = new Date("2026-02-15T03:00:00Z");

    const overlap = clamp(start, end, min, max);
    expect(overlap?.[0].toISOString()).toBe(min.toISOString());
    expect(overlap?.[1].toISOString()).toBe(end.toISOString());

    const noOverlap = clamp(start, end, new Date("2026-02-15T02:30:00Z"), max);
    expect(noOverlap).toBeNull();
  });

  describe("ChargeAmountConverter", () => {
    const converter = new ChargeAmountConverter(900 / 0.92);

    it("converts wall Wh to battery percentage", () => {
      expect(converter.wallWhToBatteryPercentage(10000)).toBeCloseTo(10.222, 3);
    });

    it("converts battery percentage to wall Wh", () => {
      expect(converter.batteryPercentageToWallWh(5)).toBeCloseTo(4891.304, 3);
    });
  });
});
