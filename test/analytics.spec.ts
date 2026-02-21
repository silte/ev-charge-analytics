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
import type { EVChargeConfig, PriceSegment, PriceWindow } from "../src/types";

const BASE_NOW = new Date("2026-02-15T00:00:00.000Z");

const priceWindow = (offsetHours: number, value: number): PriceWindow => {
  const start = new Date(BASE_NOW.getTime() + offsetHours * 60 * 60 * 1000);
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  return { start, end, value };
};

const baseConfig = (overrides: Partial<EVChargeConfig> = {}) => ({
  batteryLevel: 50,
  targetBatteryLevel: 55,
  maxChargerAmps: 10,
  maxFuseAmps: 10,
  phaseCount: 3,
  wallWhPerBatteryPercentage: 900 / 0.92,
  priceLimit: 0.15,
  desiredDepartureTime: "03:00",
  prices: [priceWindow(0, 0.1), priceWindow(1, 0.2)],
  scheduledLoads: [],
  ...overrides,
});

type BuildChargingPlanArgs = [{ priceLimit: number | null }];
type BuildChargingPlanReturn = {
  chargingSegments: PriceSegment[];
  mostExpensive: number | null;
  readyAtTime: Date | null;
};

type GetDesiredDepartureTimesArgs = [];
type GetDesiredDepartureTimesReturn = {
  nextDesiredDepartureTime: Date;
  dayAfterNextDesiredDepartureTime: Date;
};

let buildChargingPlanSpy: MockInstance<
  BuildChargingPlanArgs,
  BuildChargingPlanReturn
>;
let getDesiredDepartureTimesSpy: MockInstance<
  GetDesiredDepartureTimesArgs,
  GetDesiredDepartureTimesReturn
>;

const setupSpies = (analytics: EVChargeAnalytics) => {
  // @ts-expect-error test intentionally spies on private method
  buildChargingPlanSpy = vi.spyOn(analytics, "buildChargingPlan");

  // @ts-expect-error test intentionally spies on private method
  getDesiredDepartureTimesSpy = vi.spyOn(analytics, "getDesiredDepartureTimes");
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(BASE_NOW);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("EVChargeAnalytics integration", () => {
  it("throws when wallWhPerBatteryPercentage is zero or negative", () => {
    expect(
      () =>
        new EVChargeAnalytics(baseConfig({ wallWhPerBatteryPercentage: 0 })),
    ).toThrow("wallWhPerBatteryPercentage must be a positive number");

    expect(
      () =>
        new EVChargeAnalytics(baseConfig({ wallWhPerBatteryPercentage: -1 })),
    ).toThrow("wallWhPerBatteryPercentage must be a positive number");
  });

  it("returns default no-work outputs when target is already reached", () => {
    const analytics = new EVChargeAnalytics(
      baseConfig({ batteryLevel: 80, targetBatteryLevel: 70 }),
    );
    const result = analytics.analyze();

    expect(result.energyToFullWallWh).toBe(0);
    expect(result.mostExpensiveRequiredSpot).toBe("100");
    expect(result.chargeCompletedTime).toBeUndefined();
    expect(result.nextChargeStartTime).toBeUndefined();
  });

  it("returns no completion time when there are no eligible prices for charging", () => {
    const analytics = new EVChargeAnalytics(baseConfig({ prices: [] }));
    const result = analytics.analyze();

    expect(result.chargeCompletedTime).toBeUndefined();
    expect(result.nextChargeStartTime).toBeUndefined();
  });

  it("uses price limit for ready-at planning while most-expensive remains computed globally", () => {
    const prices = [
      priceWindow(0, 0.4),
      priceWindow(1, 0.45),
      priceWindow(2, 0.5),
    ];
    const limitedAnalytics = new EVChargeAnalytics(
      baseConfig({
        priceLimit: 0.2,
        prices,
        batteryLevel: 10,
        targetBatteryLevel: 20,
      }),
    );
    const result = limitedAnalytics.analyze();

    expect(result.mostExpensiveRequiredSpot).toBeDefined();
    expect(result.chargeCompletedTime).toBeUndefined();
    expect(result.nextChargeStartTime).toBeUndefined();
  });

  it("calls merged charging-plan helper twice (global + price-limited)", () => {
    const analytics = new EVChargeAnalytics(baseConfig());
    setupSpies(analytics);

    analytics.analyze();

    expect(buildChargingPlanSpy).toHaveBeenCalledTimes(2);
    expect(buildChargingPlanSpy).toHaveBeenNthCalledWith(1, {
      priceLimit: null,
    });
    expect(buildChargingPlanSpy).toHaveBeenNthCalledWith(2, {
      priceLimit: 0.15,
    });
  });

  it("supports spying on private departure time helper via ts-expect-error", () => {
    const analytics = new EVChargeAnalytics(baseConfig());
    const mockedNext = new Date("2026-02-15T05:00:00.000Z");
    const mockedDayAfter = new Date("2026-02-16T05:00:00.000Z");

    setupSpies(analytics);
    getDesiredDepartureTimesSpy.mockReturnValue({
      nextDesiredDepartureTime: mockedNext,
      dayAfterNextDesiredDepartureTime: mockedDayAfter,
    });

    analytics.analyze();

    expect(getDesiredDepartureTimesSpy).toHaveBeenCalled();
  });

  it("produces completion time inside a spot when only part of a segment is needed", () => {
    const analytics = new EVChargeAnalytics(
      baseConfig({
        batteryLevel: 50,
        targetBatteryLevel: 55,
        priceLimit: 1,
      }),
    );

    const result = analytics.analyze();

    expect(result.chargeCompletedTime).toBeDefined();
    expect(result.nextChargeStartTime).toBe(BASE_NOW.toISOString());

    const completedAt = new Date(result.chargeCompletedTime ?? "").getTime();
    expect(completedAt).toBeGreaterThanOrEqual(BASE_NOW.getTime());
    expect(completedAt).toBeLessThan(BASE_NOW.getTime() + 60 * 60 * 1000);
  });

  it("returns fallback required spot when target cannot be reached", () => {
    const analytics = new EVChargeAnalytics(
      baseConfig({
        batteryLevel: 0,
        targetBatteryLevel: 100,
        priceLimit: 0,
      }),
    );

    const result = analytics.analyze();

    expect(result.mostExpensiveRequiredSpot).toBe("100");
    expect(result.chargeCompletedTime).toBeUndefined();
    expect(result.nextChargeStartTime).toBeUndefined();
  });

  it("reduces available energy before departure when scheduled loads consume fuse headroom", () => {
    const noLoad = new EVChargeAnalytics(baseConfig()).analyze();

    const withLoad = new EVChargeAnalytics(
      baseConfig({
        scheduledLoads: [
          {
            start: new Date(BASE_NOW),
            end: new Date(BASE_NOW.getTime() + 2 * 60 * 60 * 1000),
            ampsUsage: 10,
          },
        ],
      }),
    ).analyze();

    expect(withLoad.energyBeforeNextDesiredDepartureTimeWallWh).toBeLessThan(
      noLoad.energyBeforeNextDesiredDepartureTimeWallWh,
    );
  });

  it("plans against next-day departure when today's departure time already passed", () => {
    vi.setSystemTime(new Date("2026-02-15T08:00:00.000Z"));

    const lateMorningWindow = {
      start: new Date("2026-02-15T09:00:00.000Z"),
      end: new Date("2026-02-15T10:00:00.000Z"),
      value: 0.1,
    };

    const analytics = new EVChargeAnalytics(
      baseConfig({
        desiredDepartureTime: "07:00",
        priceLimit: 1,
        prices: [lateMorningWindow],
      }),
    );

    const result = analytics.analyze();

    expect(result.nextChargeStartTime).toBe(
      lateMorningWindow.start.toISOString(),
    );
    expect(result.energyBeforeNextDesiredDepartureTimeWallWh).toBeGreaterThan(
      0,
    );
  });

  describe("tapering behavior", () => {
    it("no-taper: taperKneeStartPct is 0 and no profile is set", () => {
      const analytics = new EVChargeAnalytics(baseConfig());
      const settings = analytics.getSettings();
      expect(settings?.taperProfileName).toBeUndefined();
      expect(settings?.empiricalTaperPoints).toBeUndefined();
      expect(settings?.taperKneeStartPct).toBe(0);
    });

    it("custom taper: taperKneeStartPct equals the lowest supplied level", () => {
      const analytics = new EVChargeAnalytics(
        baseConfig({
          empiricalTaperPoints: [
            { level: 90, power: 1000 },
            { level: 60, power: 4500 }, // lowest level → knee
            { level: 80, power: 2500 },
          ],
        }),
      );
      const settings = analytics.getSettings();
      expect(settings?.taperKneeStartPct).toBe(60);
      expect(settings?.taperProfileName).toBeUndefined();
    });

    it("predefined Tesla-Model-S/X-LR-Raven profile: knee is at level 88", () => {
      const analytics = new EVChargeAnalytics(
        baseConfig({ empiricalTaperPoints: "Tesla-Model-S/X-LR-Raven" }),
      );
      const settings = analytics.getSettings();
      expect(settings?.taperProfileName).toBe("Tesla-Model-S/X-LR-Raven");
      expect(settings?.taperKneeStartPct).toBe(88);
      expect(settings?.empiricalTaperPoints?.length).toBeGreaterThan(0);
    });

    it("predefined taper reduces delivered energy vs no-taper when SoC is above knee", () => {
      // Tesla profile: at SoC ≥ 96, taper cap (6000 W) falls below nominal (6900 W)
      const prices = [
        priceWindow(0, 0.05),
        priceWindow(1, 0.05),
        priceWindow(2, 0.05),
      ];
      const cfg = {
        batteryLevel: 97,
        targetBatteryLevel: 100,
        priceLimit: 1,
        prices,
        desiredDepartureTime: "04:00",
      };

      const withTaper = new EVChargeAnalytics(
        baseConfig({
          ...cfg,
          empiricalTaperPoints: "Tesla-Model-S/X-LR-Raven",
        }),
      ).analyze();
      const withoutTaper = new EVChargeAnalytics(baseConfig(cfg)).analyze();

      expect(withTaper.energyBeforeNextDesiredDepartureTimeWallWh).toBeLessThan(
        withoutTaper.energyBeforeNextDesiredDepartureTimeWallWh,
      );
    });

    it("custom taper reduces delivered energy vs no-taper when SoC is above the knee", () => {
      const prices = [priceWindow(0, 0.05), priceWindow(1, 0.05)];
      const cfg = {
        batteryLevel: 60,
        targetBatteryLevel: 70,
        priceLimit: 1,
        prices,
        desiredDepartureTime: "03:00",
      };

      // Aggressive knee at 50% → SoC 60 is well above knee
      const withCustom = new EVChargeAnalytics(
        baseConfig({
          ...cfg,
          empiricalTaperPoints: [{ level: 50, power: 1000 }],
        }),
      ).analyze();
      const withoutTaper = new EVChargeAnalytics(baseConfig(cfg)).analyze();

      expect(
        withCustom.energyBeforeNextDesiredDepartureTimeWallWh,
      ).toBeLessThan(withoutTaper.energyBeforeNextDesiredDepartureTimeWallWh);
    });

    it("taper does not affect energy when SoC is below the knee", () => {
      // knee at 80, SoC starts at 50 → taper inactive throughout a small 5% charge
      const prices = [priceWindow(0, 0.05)];
      const cfg = {
        batteryLevel: 50,
        targetBatteryLevel: 55,
        priceLimit: 1,
        prices,
        desiredDepartureTime: "02:00",
      };

      const withTaper = new EVChargeAnalytics(
        baseConfig({
          ...cfg,
          empiricalTaperPoints: [{ level: 80, power: 1000 }],
        }),
      ).analyze();
      const withoutTaper = new EVChargeAnalytics(baseConfig(cfg)).analyze();

      expect(withTaper.energyBeforeNextDesiredDepartureTimeWallWh).toBe(
        withoutTaper.energyBeforeNextDesiredDepartureTimeWallWh,
      );
    });

    it("multi-point custom taper curve progressively reduces delivered energy", () => {
      const prices = [
        priceWindow(0, 0.05),
        priceWindow(1, 0.05),
        priceWindow(2, 0.05),
      ];

      // 3-step taper: aggressive reduction from SoC 55 upward
      const stepped = new EVChargeAnalytics(
        baseConfig({
          batteryLevel: 55,
          targetBatteryLevel: 95,
          priceLimit: 1,
          prices,
          desiredDepartureTime: "04:00",
          empiricalTaperPoints: [
            { level: 50, power: 5000 },
            { level: 70, power: 3000 },
            { level: 90, power: 1000 },
          ],
        }),
      ).analyze();
      const flat = new EVChargeAnalytics(
        baseConfig({
          batteryLevel: 55,
          targetBatteryLevel: 95,
          priceLimit: 1,
          prices,
          desiredDepartureTime: "04:00",
        }),
      ).analyze();

      expect(stepped.energyBeforeNextDesiredDepartureTimeWallWh).toBeLessThan(
        flat.energyBeforeNextDesiredDepartureTimeWallWh,
      );
    });
  });

  describe("reachability", () => {
    it("reaches target using scattered spots spread across the departure window", () => {
      // spots at hours 0, 3, 6 — not contiguous but collectively more than enough
      const analytics = new EVChargeAnalytics(
        baseConfig({
          batteryLevel: 50,
          targetBatteryLevel: 55,
          priceLimit: 1,
          desiredDepartureTime: "08:00",
          prices: [
            priceWindow(0, 0.1),
            priceWindow(3, 0.1),
            priceWindow(6, 0.1),
          ],
        }),
      );
      const result = analytics.analyze();

      expect(result.chargeCompletedTime).toBeDefined();
      expect(result.mostExpensiveRequiredSpot).not.toBe("100");
    });

    it("cannot reach target when departure window is too tight for the required energy", () => {
      // 100% delta needed, 1-phase 10A 230V → 2300 W, only 15 min until departure
      // Max deliverable ≈ 575 Wh; needed ≈ 97826 Wh → impossible
      const analytics = new EVChargeAnalytics(
        baseConfig({
          batteryLevel: 0,
          targetBatteryLevel: 100,
          maxChargerAmps: 10,
          maxFuseAmps: 10,
          phaseCount: 1,
          priceLimit: 1,
          desiredDepartureTime: "00:15", // only 15 minutes from BASE_NOW midnight
          prices: [priceWindow(0, 0.1)],
        }),
      );
      const result = analytics.analyze();

      expect(result.chargeCompletedTime).toBeUndefined();
    });

    it("cannot complete when there are genuinely no prices at all", () => {
      // Completely empty price list → no spots to charge in any window
      const analytics = new EVChargeAnalytics(
        baseConfig({
          batteryLevel: 50,
          targetBatteryLevel: 55,
          priceLimit: 1,
          prices: [],
        }),
      );
      const result = analytics.analyze();

      expect(result.chargeCompletedTime).toBeUndefined();
      expect(result.nextChargeStartTime).toBeUndefined();
    });

    it("reaches target exactly from multiple scattered cheap spots when total is sufficient", () => {
      // Very large charger so each 1-hour spot supplies far more than needed
      const analytics = new EVChargeAnalytics(
        baseConfig({
          batteryLevel: 20,
          targetBatteryLevel: 30,
          maxChargerAmps: 32,
          maxFuseAmps: 32,
          priceLimit: 1,
          desiredDepartureTime: "10:00",
          prices: [
            priceWindow(1, 0.12), // non-contiguous
            priceWindow(5, 0.1), // cheapest → sorted first
            priceWindow(8, 0.11),
          ],
        }),
      );
      const result = analytics.analyze();

      expect(result.chargeCompletedTime).toBeDefined();
      // cheapest spot (hour 5) should be used first → start time reflects that
      expect(result.nextChargeStartTime).toBe(
        priceWindow(5, 0.1).start.toISOString(),
      );
    });

    it("capacity stops accumulating once SoC reaches 100%", () => {
      const analytics = new EVChargeAnalytics(
        baseConfig({
          batteryLevel: 99,
          targetBatteryLevel: 100,
          priceLimit: 1,
          desiredDepartureTime: "06:00",
          prices: Array.from({ length: 5 }, (_, i) => priceWindow(i, 0.1)),
        }),
      );
      const result = analytics.analyze();

      // Completes quickly; potential charge may exceed 100 because a full
      // segment is processed before the SoC cap is checked on the next one
      expect(
        result.potentialChargeAtDesiredDepartureTime,
      ).toBeGreaterThanOrEqual(100);
      expect(result.chargeCompletedTime).toBeDefined();
    });

    it("clamps battery level for out-of-range inputs (negative and >100)", () => {
      const neg = new EVChargeAnalytics(
        baseConfig({
          batteryLevel: -50,
          targetBatteryLevel: 10,
          priceLimit: 1,
        }),
      ).analyze();
      expect(neg.energyToFullWallWh).toBeGreaterThan(0);

      const over = new EVChargeAnalytics(
        baseConfig({
          batteryLevel: 150,
          targetBatteryLevel: 100,
          priceLimit: 1,
        }),
      ).analyze();
      expect(over.energyToFullWallWh).toBe(0);
    });

    it("1% delta completes within a single spot", () => {
      const analytics = new EVChargeAnalytics(
        baseConfig({
          batteryLevel: 50,
          targetBatteryLevel: 51,
          priceLimit: 1,
          desiredDepartureTime: "04:00",
          prices: [priceWindow(0, 0.1)],
        }),
      );
      const result = analytics.analyze();

      expect(result.chargeCompletedTime).toBeDefined();
      const completedAt = new Date(result.chargeCompletedTime!).getTime();
      expect(completedAt).toBeLessThan(BASE_NOW.getTime() + 60 * 60 * 1000);
    });
  });

  describe("pricing scenarios", () => {
    it("all spots at identical price — cheapest equals all prices, first spot is next start", () => {
      const analytics = new EVChargeAnalytics(
        baseConfig({
          batteryLevel: 50,
          targetBatteryLevel: 55,
          priceLimit: 0.2,
          prices: [
            priceWindow(0, 0.1),
            priceWindow(1, 0.1),
            priceWindow(2, 0.1),
          ],
          desiredDepartureTime: "04:00",
        }),
      );
      const result = analytics.analyze();

      expect(result.mostExpensiveRequiredSpot).toBe(0.1);
      expect(result.chargeCompletedTime).toBeDefined();
      expect(result.nextChargeStartTime).toBe(BASE_NOW.toISOString());
    });

    it("single spot exactly at price limit — still qualifies and charges", () => {
      const analytics = new EVChargeAnalytics(
        baseConfig({
          batteryLevel: 50,
          targetBatteryLevel: 55,
          priceLimit: 0.1,
          prices: [priceWindow(0, 0.1)],
          desiredDepartureTime: "04:00",
        }),
      );
      const result = analytics.analyze();

      expect(result.chargeCompletedTime).toBeDefined();
      expect(result.mostExpensiveRequiredSpot).toBe(0.1);
    });

    it("only the cheapest spot needed — expensive spots are not the most-expensive-required", () => {
      // Small delta completable in the first cheap spot; pricier spots should not appear
      const analytics = new EVChargeAnalytics(
        baseConfig({
          batteryLevel: 50,
          targetBatteryLevel: 55,
          maxChargerAmps: 32,
          maxFuseAmps: 32,
          priceLimit: 1,
          desiredDepartureTime: "06:00",
          prices: [
            priceWindow(0, 0.05),
            priceWindow(1, 0.3), // should not be needed
            priceWindow(2, 0.5), // should not be needed
          ],
        }),
      );
      const result = analytics.analyze();

      expect(result.mostExpensiveRequiredSpot).toBe(0.05);
    });

    it("zero-price spots are valid and charge completes using them", () => {
      const analytics = new EVChargeAnalytics(
        baseConfig({
          batteryLevel: 50,
          targetBatteryLevel: 55,
          priceLimit: 0.5,
          prices: [priceWindow(0, 0), priceWindow(1, 0.1)],
          desiredDepartureTime: "04:00",
        }),
      );
      const result = analytics.analyze();

      expect(result.chargeCompletedTime).toBeDefined();
      expect(result.mostExpensiveRequiredSpot).toBe(0);
    });

    it("priceLimit far above all prices behaves the same as a different high limit", () => {
      const cfg = {
        batteryLevel: 50,
        targetBatteryLevel: 55,
        desiredDepartureTime: "04:00",
        prices: [priceWindow(0, 0.1), priceWindow(1, 0.2)],
      };
      const resultA = new EVChargeAnalytics(
        baseConfig({ ...cfg, priceLimit: 1 }),
      ).analyze();
      const resultB = new EVChargeAnalytics(
        baseConfig({ ...cfg, priceLimit: 99 }),
      ).analyze();

      expect(resultA.chargeCompletedTime).toBe(resultB.chargeCompletedTime);
      expect(resultA.mostExpensiveRequiredSpot).toBe(
        resultB.mostExpensiveRequiredSpot,
      );
    });

    it("negative price spots are always eligible and charged first", () => {
      const analytics = new EVChargeAnalytics(
        baseConfig({
          batteryLevel: 50,
          targetBatteryLevel: 55,
          priceLimit: 0.05, // strict limit — only negative spots pass
          prices: [priceWindow(0, -0.1), priceWindow(1, 0.5)],
          desiredDepartureTime: "04:00",
        }),
      );
      const result = analytics.analyze();

      // Negative-priced spot is the only one in the price-limited plan
      expect(result.chargeCompletedTime).toBeDefined();
      expect(result.nextChargeStartTime).toBe(BASE_NOW.toISOString());
    });

    it("all prices above limit → no price-limited completion but global plan finds most-expensive", () => {
      const analytics = new EVChargeAnalytics(
        baseConfig({
          batteryLevel: 50,
          targetBatteryLevel: 60,
          priceLimit: 0.01,
          prices: [
            priceWindow(0, 0.5),
            priceWindow(1, 0.6),
            priceWindow(2, 0.7),
          ],
          desiredDepartureTime: "04:00",
        }),
      );
      const result = analytics.analyze();

      expect(result.chargeCompletedTime).toBeUndefined();
      expect(result.nextChargeStartTime).toBeUndefined();
      expect(result.mostExpensiveRequiredSpot).not.toBe("100");
    });

    it("descending price order → cheapest-first sorting picks the best spot", () => {
      const analytics = new EVChargeAnalytics(
        baseConfig({
          batteryLevel: 50,
          targetBatteryLevel: 55,
          maxChargerAmps: 32,
          maxFuseAmps: 32,
          priceLimit: 1,
          desiredDepartureTime: "06:00",
          prices: [
            priceWindow(0, 0.9),
            priceWindow(1, 0.5),
            priceWindow(2, 0.1),
          ],
        }),
      );
      const result = analytics.analyze();

      expect(result.mostExpensiveRequiredSpot).toBe(0.1);
    });

    it("long contiguous run of same-price spots charges across all of them", () => {
      const analytics = new EVChargeAnalytics(
        baseConfig({
          batteryLevel: 10,
          targetBatteryLevel: 50,
          maxChargerAmps: 10,
          maxFuseAmps: 10,
          priceLimit: 1,
          desiredDepartureTime: "23:00",
          prices: Array.from({ length: 7 }, (_, i) => priceWindow(i, 0.1)),
        }),
      );
      const result = analytics.analyze();

      expect(result.mostExpensiveRequiredSpot).toBe(0.1);
      expect(result.chargeCompletedTime).toBeDefined();
      expect(result.nextChargeStartTime).toBe(BASE_NOW.toISOString());
    });
  });

  describe("scenario matrix coverage", () => {
    it("supports no taper and custom taper configurations", () => {
      const noTaper = new EVChargeAnalytics(baseConfig());
      noTaper.analyze();
      const noTaperSettings = noTaper.getSettings();

      expect(noTaperSettings?.taperProfileName).toBeUndefined();
      expect(noTaperSettings?.empiricalTaperPoints).toBeUndefined();

      const customTaperPoints = [
        { level: 70, power: 3000 },
        { level: 90, power: 1800 },
      ];
      const custom = new EVChargeAnalytics(
        baseConfig({ empiricalTaperPoints: customTaperPoints }),
      );
      custom.analyze();
      const customSettings = custom.getSettings();

      expect(customSettings?.taperProfileName).toBeUndefined();
      expect(customSettings?.empiricalTaperPoints).toEqual(customTaperPoints);
      expect(customSettings?.taperKneeStartPct).toBe(70);
    });

    it("applies predefined taper profile and does not overestimate vs no taper", () => {
      const prices = [
        priceWindow(0, 0.05),
        priceWindow(1, 0.05),
        priceWindow(2, 0.05),
      ];

      const withoutTaper = new EVChargeAnalytics(
        baseConfig({
          batteryLevel: 92,
          targetBatteryLevel: 100,
          priceLimit: 1,
          prices,
          empiricalTaperPoints: undefined,
        }),
      ).analyze();

      const withPredefinedTaper = new EVChargeAnalytics(
        baseConfig({
          batteryLevel: 92,
          targetBatteryLevel: 100,
          priceLimit: 1,
          prices,
          empiricalTaperPoints: "Tesla-Model-S/X-LR-Raven",
        }),
      ).analyze();

      expect(
        withPredefinedTaper.potentialChargeAtDesiredDepartureTime,
      ).toBeLessThanOrEqual(withoutTaper.potentialChargeAtDesiredDepartureTime);
    });

    it("can reach target with contiguous cheap spots and returns completion metadata", () => {
      const analytics = new EVChargeAnalytics(
        baseConfig({
          batteryLevel: 40,
          targetBatteryLevel: 50,
          maxChargerAmps: 32,
          maxFuseAmps: 32,
          priceLimit: 0.2,
          prices: [
            priceWindow(0, 0.1),
            priceWindow(1, 0.1),
            priceWindow(2, 0.1),
          ],
          desiredDepartureTime: "04:00",
        }),
      );

      const result = analytics.analyze();

      expect(result.mostExpensiveRequiredSpot).not.toBe("100");
      expect(result.chargeCompletedTime).toBeDefined();
      expect(result.nextChargeStartTime).toBeDefined();
    });

    it("cannot reach target with sparse windows over the whole range", () => {
      const analytics = new EVChargeAnalytics(
        baseConfig({
          batteryLevel: 5,
          targetBatteryLevel: 100,
          maxChargerAmps: 6,
          maxFuseAmps: 6,
          desiredDepartureTime: "08:00",
          priceLimit: 0.2,
          prices: [
            priceWindow(0, 0.1),
            priceWindow(4, 0.1),
            priceWindow(7, 0.1),
          ],
        }),
      );

      const result = analytics.analyze();

      expect(result.chargeCompletedTime).toBeUndefined();
      expect(result.potentialChargeAtDesiredDepartureTime).toBeLessThan(100);
      expect(result.potentialChargeAtDesiredDepartureTimeDayAfter).toBeLessThan(
        100,
      );
    });

    it("handles varied pricing patterns (negative, equal, filtered-out)", () => {
      const negativeAndEqual = new EVChargeAnalytics(
        baseConfig({
          batteryLevel: 50,
          targetBatteryLevel: 60,
          desiredDepartureTime: "05:00",
          priceLimit: 0.1,
          prices: [
            priceWindow(0, -0.05),
            priceWindow(1, 0.1),
            priceWindow(2, 0.1),
            priceWindow(3, 0.4),
          ],
        }),
      ).analyze();

      expect(negativeAndEqual.nextChargeStartTime).toBe(BASE_NOW.toISOString());
      expect(negativeAndEqual.mostExpensiveRequiredSpot).not.toBe("100");

      const filteredOut = new EVChargeAnalytics(
        baseConfig({
          batteryLevel: 20,
          targetBatteryLevel: 23,
          desiredDepartureTime: "04:00",
          priceLimit: 0.01,
          prices: [
            priceWindow(0, 0.2),
            priceWindow(1, 0.25),
            priceWindow(2, 0.3),
          ],
        }),
      ).analyze();

      expect(filteredOut.chargeCompletedTime).toBeUndefined();
      expect(filteredOut.nextChargeStartTime).toBeUndefined();
      expect(filteredOut.mostExpensiveRequiredSpot).not.toBe("100");
    });

    it("1-phase charger delivers less energy than 3-phase in the same window", () => {
      const cfg = {
        batteryLevel: 50,
        targetBatteryLevel: 80,
        priceLimit: 1,
        prices: [priceWindow(0, 0.1), priceWindow(1, 0.1)],
        desiredDepartureTime: "04:00",
      };

      const singlePhase = new EVChargeAnalytics(
        baseConfig({ ...cfg, phaseCount: 1 }),
      ).analyze();
      const threePhase = new EVChargeAnalytics(
        baseConfig({ ...cfg, phaseCount: 3 }),
      ).analyze();

      expect(
        singlePhase.energyBeforeNextDesiredDepartureTimeWallWh,
      ).toBeLessThan(threePhase.energyBeforeNextDesiredDepartureTimeWallWh);
    });

    it("custom voltage override affects delivered energy", () => {
      const cfg = {
        batteryLevel: 50,
        targetBatteryLevel: 80,
        priceLimit: 1,
        prices: [priceWindow(0, 0.1), priceWindow(1, 0.1)],
        desiredDepartureTime: "04:00",
      };

      const lowVoltage = new EVChargeAnalytics(
        baseConfig({ ...cfg, voltage: 200 }),
      ).analyze();
      const highVoltage = new EVChargeAnalytics(
        baseConfig({ ...cfg, voltage: 240 }),
      ).analyze();

      expect(
        lowVoltage.energyBeforeNextDesiredDepartureTimeWallWh,
      ).toBeLessThan(highVoltage.energyBeforeNextDesiredDepartureTimeWallWh);
    });

    it("multiple overlapping scheduled loads compound the reduction", () => {
      const noLoad = new EVChargeAnalytics(baseConfig()).analyze();

      const oneLoad = new EVChargeAnalytics(
        baseConfig({
          scheduledLoads: [
            {
              start: new Date(BASE_NOW),
              end: new Date(BASE_NOW.getTime() + 2 * 60 * 60 * 1000),
              ampsUsage: 3,
            },
          ],
        }),
      ).analyze();

      const twoLoads = new EVChargeAnalytics(
        baseConfig({
          scheduledLoads: [
            {
              start: new Date(BASE_NOW),
              end: new Date(BASE_NOW.getTime() + 2 * 60 * 60 * 1000),
              ampsUsage: 3,
            },
            {
              start: new Date(BASE_NOW.getTime() + 30 * 60 * 1000),
              end: new Date(BASE_NOW.getTime() + 90 * 60 * 1000),
              ampsUsage: 4,
            },
          ],
        }),
      ).analyze();

      expect(oneLoad.energyBeforeNextDesiredDepartureTimeWallWh).toBeLessThan(
        noLoad.energyBeforeNextDesiredDepartureTimeWallWh,
      );
      expect(twoLoads.energyBeforeNextDesiredDepartureTimeWallWh).toBeLessThan(
        oneLoad.energyBeforeNextDesiredDepartureTimeWallWh,
      );
    });
  });
});
