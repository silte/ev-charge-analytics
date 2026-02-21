import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";
import { EVChargeAnalytics } from "../src/index";
import type { EVChargeConfig, LoadSegment, PriceWindow } from "../src/types";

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

  describe("expectedMaxPowerAtSoc", () => {
    type ExpectedMaxPowerAtSocArgs = [soc: number];
    type ExpectedMaxPowerAtSocReturn = number; // NOSONAR

    it("returns full charger power when no taper is configured", () => {
      const analytics = new EVChargeAnalytics(buildConfig());
      const expectedMaxPowerAtSoc: (
        ...args: ExpectedMaxPowerAtSocArgs
      ) => ExpectedMaxPowerAtSocReturn =
        // @ts-expect-error test intentionally accesses private method
        analytics.expectedMaxPowerAtSoc.bind(analytics);
      // 10A * 3ph * 230V = 6900 W nominal
      expect(expectedMaxPowerAtSoc(0)).toBeCloseTo(6900, 5);
      expect(expectedMaxPowerAtSoc(50)).toBeCloseTo(6900, 5);
      expect(expectedMaxPowerAtSoc(99)).toBeCloseTo(6900, 5);
    });

    it("returns full power below the taper knee", () => {
      const analytics = new EVChargeAnalytics(
        buildConfig({ empiricalTaperPoints: [{ level: 80, power: 1500 }] }),
      );
      const expectedMaxPowerAtSoc: (
        ...args: ExpectedMaxPowerAtSocArgs
      ) => ExpectedMaxPowerAtSocReturn =
        // @ts-expect-error test intentionally accesses private method
        analytics.expectedMaxPowerAtSoc.bind(analytics);
      // SoC=70 is below knee at 80 → no restriction
      expect(expectedMaxPowerAtSoc(70)).toBeCloseTo(6900, 5);
    });

    it("returns reduced power above the taper knee when cap is below nominal", () => {
      const analytics = new EVChargeAnalytics(
        buildConfig({ empiricalTaperPoints: [{ level: 80, power: 1500 }] }),
      );
      const expectedMaxPowerAtSoc: (
        ...args: ExpectedMaxPowerAtSocArgs
      ) => ExpectedMaxPowerAtSocReturn =
        // @ts-expect-error test intentionally accesses private method
        analytics.expectedMaxPowerAtSoc.bind(analytics);
      // SoC=90 is above knee at 80 → capped at 1500 W
      expect(expectedMaxPowerAtSoc(90)).toBe(1500);
    });

    it("never returns more than nominal even if taper point power exceeds it", () => {
      const analytics = new EVChargeAnalytics(
        // taper power (50000 W) is far above nominal (6900 W)
        buildConfig({ empiricalTaperPoints: [{ level: 80, power: 50000 }] }),
      );
      const expectedMaxPowerAtSoc: (
        ...args: ExpectedMaxPowerAtSocArgs
      ) => ExpectedMaxPowerAtSocReturn =
        // @ts-expect-error test intentionally accesses private method
        analytics.expectedMaxPowerAtSoc.bind(analytics);
      expect(expectedMaxPowerAtSoc(90)).toBeCloseTo(6900, 5);
    });

    it("predefined Tesla profile reduces power only above its effective knee", () => {
      // Tesla profile knee at 88; power cap only falls below 6900 at level ≥ 95 (6000 W)
      const analytics = new EVChargeAnalytics(
        buildConfig({ empiricalTaperPoints: "Tesla-Model-S/X-LR-Raven" }),
      );
      const expectedMaxPowerAtSoc: (
        ...args: ExpectedMaxPowerAtSocArgs
      ) => ExpectedMaxPowerAtSocReturn =
        // @ts-expect-error test intentionally accesses private method
        analytics.expectedMaxPowerAtSoc.bind(analytics);
      // SoC=90 → taper point level=88 applies, power=10000 > 6900 → still 6900
      expect(expectedMaxPowerAtSoc(90)).toBeCloseTo(6900, 5);
      // SoC=96 → taper point level=95 applies, power=6000 < 6900 → 6000
      expect(expectedMaxPowerAtSoc(96)).toBe(6000);
      // SoC=97 → taper point level=97 applies, power=4400 < 6900 → 4400
      expect(expectedMaxPowerAtSoc(97)).toBe(4400);
    });

    it("multi-point custom curve returns correct cap at each step", () => {
      const analytics = new EVChargeAnalytics(
        buildConfig({
          empiricalTaperPoints: [
            { level: 60, power: 5000 },
            { level: 80, power: 3000 },
            { level: 95, power: 1000 },
          ],
        }),
      );
      const expectedMaxPowerAtSoc: (
        ...args: ExpectedMaxPowerAtSocArgs
      ) => ExpectedMaxPowerAtSocReturn =
        // @ts-expect-error test intentionally accesses private method
        analytics.expectedMaxPowerAtSoc.bind(analytics);
      // Below knee (60) → nominal 6900
      expect(expectedMaxPowerAtSoc(50)).toBeCloseTo(6900, 5);
      // At knee exactly → cap 5000
      expect(expectedMaxPowerAtSoc(60)).toBe(5000);
      // Between first and second taper points → still 5000
      expect(expectedMaxPowerAtSoc(75)).toBe(5000);
      // At second point → cap 3000
      expect(expectedMaxPowerAtSoc(80)).toBe(3000);
      // At third point → cap 1000
      expect(expectedMaxPowerAtSoc(95)).toBe(1000);
      // Above all points → still 1000
      expect(expectedMaxPowerAtSoc(99)).toBe(1000);
    });

    it("SoC exactly at knee boundary returns taper-capped power", () => {
      const analytics = new EVChargeAnalytics(
        buildConfig({ empiricalTaperPoints: [{ level: 80, power: 2000 }] }),
      );
      const expectedMaxPowerAtSoc: (
        ...args: ExpectedMaxPowerAtSocArgs
      ) => ExpectedMaxPowerAtSocReturn =
        // @ts-expect-error test intentionally accesses private method
        analytics.expectedMaxPowerAtSoc.bind(analytics);
      // Exactly at knee → taper applies
      expect(expectedMaxPowerAtSoc(80)).toBe(2000);
      // One below knee → nominal
      expect(expectedMaxPowerAtSoc(79)).toBeCloseTo(6900, 5);
    });
  });

  describe("segmentAvailablePowerW", () => {
    type SegmentAvailablePowerWArgs = [soc: number, segment: LoadSegment];
    type SegmentAvailablePowerWReturn = number; // NOSONAR

    let analytics: EVChargeAnalytics;
    let segmentAvailablePowerWSpy: MockInstance<
      SegmentAvailablePowerWArgs,
      SegmentAvailablePowerWReturn
    >;

    const setupSpies = (instance: EVChargeAnalytics) => {
      // @ts-expect-error test intentionally spies on private method
      segmentAvailablePowerWSpy = vi.spyOn(instance, "segmentAvailablePowerW");
    };

    beforeEach(() => {
      analytics = new EVChargeAnalytics(buildConfig());
      setupSpies(analytics);
    });

    it("accounts for grid voltage drop when computing segment availability", () => {
      const segment: LoadSegment = {
        start: new Date(BASE_NOW.getTime() + 2 * 60 * 60 * 1000),
        end: new Date(BASE_NOW.getTime() + 3 * 60 * 60 * 1000),
        loadAmps: 4,
        gridVoltageDrop: 30,
      };

      const settings = analytics.getSettings();
      if (!settings) {
        throw new Error("Missing analysis metadata");
      }

      // @ts-expect-error test intentionally accesses private method
      const expectedMaxPowerAtSoc = analytics.expectedMaxPowerAtSoc.bind(
        analytics,
      ) as (soc: number) => number;
      const cap = expectedMaxPowerAtSoc(30);
      const expectedVoltage = Math.max(1, settings.voltage - 30);
      const availableCurrent = Math.max(0, 10 - segment.loadAmps);
      const expectedRaw =
        availableCurrent * expectedVoltage * settings.phaseCount;
      const expectedPower = Math.min(expectedRaw, cap);

      const segmentAvailablePowerW: (
        ...args: SegmentAvailablePowerWArgs
      ) => SegmentAvailablePowerWReturn =
        // @ts-expect-error test intentionally accesses private method
        analytics.segmentAvailablePowerW.bind(analytics);
      expect(segmentAvailablePowerW(30, segment)).toBeCloseTo(expectedPower, 6);
      expect(segmentAvailablePowerWSpy).toHaveBeenCalledWith(30, segment);
    });

    it("returns zero available power when load exceeds fuse current", () => {
      const strictAnalytics = new EVChargeAnalytics(
        buildConfig({ maxFuseAmps: 8 }),
      );
      // @ts-expect-error test intentionally spies on private method
      const strictSegmentAvailablePowerWSpy: MockInstance<
        SegmentAvailablePowerWArgs,
        SegmentAvailablePowerWReturn
        // @ts-expect-error test intentionally spies on private method
      > = vi.spyOn(strictAnalytics, "segmentAvailablePowerW");

      const overloaded: LoadSegment = {
        start: new Date(BASE_NOW),
        end: new Date(BASE_NOW.getTime() + 60 * 60 * 1000),
        loadAmps: 12,
        gridVoltageDrop: 0,
      };

      const segmentAvailablePowerW: (
        ...args: SegmentAvailablePowerWArgs
      ) => SegmentAvailablePowerWReturn =
        // @ts-expect-error test intentionally accesses private method
        strictAnalytics.segmentAvailablePowerW.bind(strictAnalytics);
      expect(segmentAvailablePowerW(50, overloaded)).toBe(0);
      expect(strictSegmentAvailablePowerWSpy).toHaveBeenCalledWith(
        50,
        overloaded,
      );
    });

    it("returns full power when segment has no load and no voltage drop", () => {
      const segment: LoadSegment = {
        start: new Date(BASE_NOW),
        end: new Date(BASE_NOW.getTime() + 60 * 60 * 1000),
        loadAmps: 0,
        gridVoltageDrop: 0,
      };

      const segmentAvailablePowerW: (
        ...args: SegmentAvailablePowerWArgs
      ) => SegmentAvailablePowerWReturn =
        // @ts-expect-error test intentionally accesses private method
        analytics.segmentAvailablePowerW.bind(analytics);
      // 10A * 230V * 3ph = 6900 W
      expect(segmentAvailablePowerW(50, segment)).toBeCloseTo(6900, 5);
    });

    it("returns zero when load exactly equals fuse capacity", () => {
      const segment: LoadSegment = {
        start: new Date(BASE_NOW),
        end: new Date(BASE_NOW.getTime() + 60 * 60 * 1000),
        loadAmps: 10,
        gridVoltageDrop: 0,
      };

      const segmentAvailablePowerW: (
        ...args: SegmentAvailablePowerWArgs
      ) => SegmentAvailablePowerWReturn =
        // @ts-expect-error test intentionally accesses private method
        analytics.segmentAvailablePowerW.bind(analytics);
      expect(segmentAvailablePowerW(50, segment)).toBe(0);
    });

    it("is capped by taper when SoC is above the knee", () => {
      const tapered = new EVChargeAnalytics(
        buildConfig({
          empiricalTaperPoints: [{ level: 50, power: 2000 }],
        }),
      );
      const segment: LoadSegment = {
        start: new Date(BASE_NOW),
        end: new Date(BASE_NOW.getTime() + 60 * 60 * 1000),
        loadAmps: 0,
        gridVoltageDrop: 0,
      };

      // Raw = 10A * 230V * 3ph = 6900, taper caps to 2000
      const segmentAvailablePowerW: (
        ...args: SegmentAvailablePowerWArgs
      ) => SegmentAvailablePowerWReturn =
        // @ts-expect-error test intentionally accesses private method
        tapered.segmentAvailablePowerW.bind(tapered);
      expect(segmentAvailablePowerW(60, segment)).toBe(2000);
    });

    it("handles undefined gridVoltageDrop gracefully", () => {
      const segment: LoadSegment = {
        start: new Date(BASE_NOW),
        end: new Date(BASE_NOW.getTime() + 60 * 60 * 1000),
        loadAmps: 0,
      };

      const segmentAvailablePowerW: (
        ...args: SegmentAvailablePowerWArgs
      ) => SegmentAvailablePowerWReturn =
        // @ts-expect-error test intentionally accesses private method
        analytics.segmentAvailablePowerW.bind(analytics);
      expect(segmentAvailablePowerW(50, segment)).toBeCloseTo(6900, 5);
    });
  });

  describe("wallWhToAmps", () => {
    type WallWhToAmpsArgs = [wallWh: number];
    type WallWhToAmpsReturn = number; // NOSONAR

    let analytics: EVChargeAnalytics;
    let wallWhToAmpsSpy: MockInstance<WallWhToAmpsArgs, WallWhToAmpsReturn>;

    const setupSpies = (instance: EVChargeAnalytics) => {
      // @ts-expect-error test intentionally spies on private method
      wallWhToAmpsSpy = vi.spyOn(instance, "wallWhToAmps");
    };

    beforeEach(() => {
      analytics = new EVChargeAnalytics(
        buildConfig({ maxChargerAmps: 16, phaseCount: 3, voltage: 230 }),
      );
      setupSpies(analytics);
    });

    it("chooses minimum phases and caps per-phase amps", () => {
      const wallWhToAmps: (...args: WallWhToAmpsArgs) => WallWhToAmpsReturn =
        // @ts-expect-error test intentionally accesses private method
        analytics.wallWhToAmps.bind(analytics);
      expect(wallWhToAmps(0)).toBe(0);
      expect(wallWhToAmps(230 * 16 * 1)).toBeCloseTo(16, 6);
      expect(wallWhToAmps(230 * 16 * 2)).toBeCloseTo(16, 6);
      expect(wallWhToAmps(230 * 16 * 2.5)).toBeCloseTo(13.333333, 5);
      expect(wallWhToAmps(230 * 16 * 10)).toBe(16);

      expect(wallWhToAmpsSpy).toHaveBeenCalledTimes(5);
    });

    it("single-phase config: cannot spread across phases → amps capped at maxChargerAmps", () => {
      const single = new EVChargeAnalytics(
        buildConfig({ phaseCount: 1, voltage: 230, maxChargerAmps: 16 }),
      );
      const wallWhToAmps: (...args: WallWhToAmpsArgs) => WallWhToAmpsReturn =
        // @ts-expect-error test intentionally accesses private method
        single.wallWhToAmps.bind(single);
      // 1 phase only available; double the single-phase max → still capped at 16A
      expect(wallWhToAmps(230 * 16 * 2)).toBe(16);
      // Partial load on 1 phase
      expect(wallWhToAmps(230 * 8)).toBeCloseTo(8, 6);
    });

    it("2-phase config: distributes load across two phases before capping", () => {
      const dual = new EVChargeAnalytics(
        buildConfig({ phaseCount: 2, voltage: 230, maxChargerAmps: 16 }),
      );
      const wallWhToAmps: (...args: WallWhToAmpsArgs) => WallWhToAmpsReturn =
        // @ts-expect-error test intentionally accesses private method
        dual.wallWhToAmps.bind(dual);
      // Exactly 1 phase worth of power → requiredPhases=1, use 1 phase
      expect(wallWhToAmps(230 * 16 * 1)).toBeCloseTo(16, 6);
      // Between 1 and 2 phases worth → requiredPhases=2, use 2 phases
      expect(wallWhToAmps(230 * 16 * 1.5)).toBeCloseTo(12, 5);
      // 3 phases worth, but only 2 available → capped across 2 phases
      expect(wallWhToAmps(230 * 16 * 3)).toBe(16);
    });

    it("returns zero for negative input", () => {
      const wallWhToAmps: (...args: WallWhToAmpsArgs) => WallWhToAmpsReturn =
        // @ts-expect-error test intentionally accesses private method
        analytics.wallWhToAmps.bind(analytics);
      expect(wallWhToAmps(-500)).toBe(0);
    });

    it("returns proportional amps for very small input on a single phase", () => {
      const wallWhToAmps: (...args: WallWhToAmpsArgs) => WallWhToAmpsReturn =
        // @ts-expect-error test intentionally accesses private method
        analytics.wallWhToAmps.bind(analytics);
      // 100 W on 1 phase → 100 / 230 ≈ 0.4348 A
      expect(wallWhToAmps(100)).toBeCloseTo(100 / 230, 4);
    });
  });
});
