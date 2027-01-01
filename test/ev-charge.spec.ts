import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EVChargeAnalytics } from "../src/index.js";
import type { EVChargeConfig, PriceWindow } from "../src/types.js";

const BASE_NOW = new Date("2026-02-15T00:00:00.000Z");

const createPriceWindow = (offsetHours: number, value: number): PriceWindow => {
  const start = new Date(BASE_NOW.getTime() + offsetHours * 60 * 60 * 1000);
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  return { start, end, value };
};

const buildConfig = (overrides: Partial<EVChargeConfig> = {}) => ({
  batteryLevel: 50,
  targetBatteryLevel: 80,
  maxChargerAmps: 10,
  maxFuseAmps: 10,
  phaseCount: 3,
  wallWhPerBatteryPercentage: 900 / 0.92,
  priceLimit: 1,
  desiredDepartureTime: "07:00",
  prices: [createPriceWindow(0, 0.1), createPriceWindow(1, 0.2)],
  scheduledLoads: [],
  ...overrides,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(BASE_NOW);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("EVChargeAnalytics", () => {
  describe("analyze", () => {
    it("returns sane EVChargeResult shape for nominal case", () => {
      const analytics = new EVChargeAnalytics(buildConfig());
      const result = analytics.analyze();

      expect(result.energyToFullWallWh).toBeGreaterThanOrEqual(0);
      expect(
        result.potentialChargeAtDesiredDepartureTime,
      ).toBeGreaterThanOrEqual(0);
      expect(result.potentialChargeAtDesiredDepartureTime).toBeLessThanOrEqual(
        100,
      );
      expect(
        result.potentialChargeAtDesiredDepartureTimeDayAfter,
      ).toBeGreaterThanOrEqual(result.potentialChargeAtDesiredDepartureTime);
    });

    it("applies a named taper profile when requested", () => {
      const analytics = new EVChargeAnalytics(
        buildConfig({
          batteryLevel: 95,
          targetBatteryLevel: 100,
          empiricalTaperPoints: "Tesla-Model-S/X-LR-Raven",
        }),
      );
      analytics.analyze();

      const settings = analytics.getSettings();
      expect(settings?.taperProfileName).toBe("Tesla-Model-S/X-LR-Raven");
      expect((settings?.empiricalTaperPoints?.length ?? 0) > 0).toBe(true);
      expect(settings?.taperKneeStartPct).toBeGreaterThan(0);
    });

    it("handles malformed desiredDepartureTime safely", () => {
      const analytics = new EVChargeAnalytics(
        buildConfig({ desiredDepartureTime: "not-a-time" }),
      );
      const result = analytics.analyze();

      expect(result.energyToFullWallWh).toBeGreaterThanOrEqual(0);
      expect(
        result.potentialChargeAtDesiredDepartureTime,
      ).toBeGreaterThanOrEqual(0);
    });
  });

  describe("chargingSegments", () => {
    it("returns an array on EVChargeResult", () => {
      const result = new EVChargeAnalytics(buildConfig()).analyze();
      expect(Array.isArray(result.chargingSegments)).toBe(true);
    });

    it("each segment has required PriceSegment fields", () => {
      const result = new EVChargeAnalytics(buildConfig()).analyze();
      for (const segment of result.chargingSegments) {
        const s = segment;
        expect(s.start).toBeInstanceOf(Date);
        expect(s.end).toBeInstanceOf(Date);
        expect(typeof s.value).toBe("number");
        expect(typeof s.loadAmps).toBe("number");
        expect(s.end.getTime()).toBeGreaterThan(s.start.getTime());
      }
    });

    it("segments are sorted ascending by start time", () => {
      const result = new EVChargeAnalytics(
        buildConfig({
          prices: [
            createPriceWindow(0, 0.3),
            createPriceWindow(1, 0.1),
            createPriceWindow(2, 0.2),
          ],
        }),
      ).analyze();

      const starts = result.chargingSegments.map((s) => s.start.getTime());
      expect(starts).toEqual([...starts].sort((a, b) => a - b));
    });

    it("segment prices do not exceed priceLimit", () => {
      const priceLimit = 0.15;
      const result = new EVChargeAnalytics(
        buildConfig({
          priceLimit,
          prices: [
            createPriceWindow(0, 0.1),
            createPriceWindow(1, 0.2),
            createPriceWindow(2, 0.1),
          ],
        }),
      ).analyze();

      for (const segment of result.chargingSegments) {
        expect(segment.value).toBeLessThanOrEqual(priceLimit);
      }
    });

    it("nextChargeStartTime matches the earliest chargingSegment start", () => {
      const result = new EVChargeAnalytics(
        buildConfig({
          prices: [
            createPriceWindow(0, 0.3),
            createPriceWindow(1, 0.1),
            createPriceWindow(2, 0.2),
          ],
        }),
      ).analyze();

      if (result.chargingSegments.length > 0) {
        expect(result.nextChargeStartTime).toBe(
          result.chargingSegments[0].start.toISOString(),
        );
      }
    });

    it("returns empty chargingSegments when battery is already full", () => {
      const result = new EVChargeAnalytics(
        buildConfig({ batteryLevel: 80, targetBatteryLevel: 80 }),
      ).analyze();

      expect(result.chargingSegments).toHaveLength(0);
    });

    it("returns empty chargingSegments when no prices are below priceLimit", () => {
      const result = new EVChargeAnalytics(
        buildConfig({
          priceLimit: 0.05,
          prices: [createPriceWindow(0, 0.1), createPriceWindow(1, 0.2)],
        }),
      ).analyze();

      expect(result.chargingSegments).toHaveLength(0);
    });
  });
});
