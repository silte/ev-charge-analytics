import { describe, expect, it } from "vitest";
import { ChargePowerCalculator } from "../src/power-calculator.js";
import { resolveTaperPoints } from "../src/taper.js";
import type { EVChargeConfig, LoadSegment } from "../src/types.js";

const BASE_NOW = new Date("2026-02-15T00:00:00.000Z");

const buildCalculator = (
  overrides: Pick<
    Partial<EVChargeConfig>,
    | "maxChargerAmps"
    | "maxFuseAmps"
    | "phaseCount"
    | "voltage"
    | "empiricalTaperPoints"
  > = {},
): ChargePowerCalculator => {
  const taperResolution = resolveTaperPoints(overrides.empiricalTaperPoints);
  const sortedTaperPoints = taperResolution.points;
  return new ChargePowerCalculator(
    {
      maxChargerAmps: overrides.maxChargerAmps ?? 10,
      maxFuseAmps: overrides.maxFuseAmps ?? 10,
    },
    {
      voltage: overrides.voltage ?? 230,
      phaseCount: overrides.phaseCount ?? 3,
      empiricalTaperPoints: sortedTaperPoints,
      taperKneeStartPct: sortedTaperPoints?.[0]?.level ?? 0,
    },
  );
};

describe("ChargePowerCalculator", () => {
  describe("expectedMaxPowerAtSoc", () => {
    it("returns full charger power when no taper is configured", () => {
      const calc = buildCalculator();
      // 10A * 3ph * 230V = 6900 W nominal
      expect(calc.expectedMaxPowerAtSoc(0)).toBeCloseTo(6900, 5);
      expect(calc.expectedMaxPowerAtSoc(50)).toBeCloseTo(6900, 5);
      expect(calc.expectedMaxPowerAtSoc(99)).toBeCloseTo(6900, 5);
    });

    it("returns full power below the taper knee", () => {
      const calc = buildCalculator({
        empiricalTaperPoints: [{ level: 80, power: 1500 }],
      });
      // SoC=70 is below knee at 80 → no restriction
      expect(calc.expectedMaxPowerAtSoc(70)).toBeCloseTo(6900, 5);
    });

    it("returns reduced power above the taper knee when cap is below nominal", () => {
      const calc = buildCalculator({
        empiricalTaperPoints: [{ level: 80, power: 1500 }],
      });
      // SoC=90 is above knee at 80 → capped at 1500 W
      expect(calc.expectedMaxPowerAtSoc(90)).toBe(1500);
    });

    it("never returns more than nominal even if taper point power exceeds it", () => {
      // taper power (50000 W) is far above nominal (6900 W)
      const calc = buildCalculator({
        empiricalTaperPoints: [{ level: 80, power: 50000 }],
      });
      expect(calc.expectedMaxPowerAtSoc(90)).toBeCloseTo(6900, 5);
    });

    it("predefined Tesla profile reduces power only above its effective knee", () => {
      // Tesla profile knee at 88; power cap only falls below 6900 at level ≥ 95 (6000 W)
      const calc = buildCalculator({
        empiricalTaperPoints: "Tesla-Model-S/X-LR-Raven",
      });
      // SoC=90 → taper point level=88 applies, power=10000 > 6900 → still 6900
      expect(calc.expectedMaxPowerAtSoc(90)).toBeCloseTo(6900, 5);
      // SoC=96 → taper point level=95 applies, power=6000 < 6900 → 6000
      expect(calc.expectedMaxPowerAtSoc(96)).toBe(6000);
      // SoC=97 → taper point level=97 applies, power=4400 < 6900 → 4400
      expect(calc.expectedMaxPowerAtSoc(97)).toBe(4400);
    });

    it("multi-point custom curve returns correct cap at each step", () => {
      const calc = buildCalculator({
        empiricalTaperPoints: [
          { level: 60, power: 5000 },
          { level: 80, power: 3000 },
          { level: 95, power: 1000 },
        ],
      });
      // Below knee (60) → nominal 6900
      expect(calc.expectedMaxPowerAtSoc(50)).toBeCloseTo(6900, 5);
      // At knee exactly → cap 5000
      expect(calc.expectedMaxPowerAtSoc(60)).toBe(5000);
      // Between first and second taper points → still 5000
      expect(calc.expectedMaxPowerAtSoc(75)).toBe(5000);
      // At second point → cap 3000
      expect(calc.expectedMaxPowerAtSoc(80)).toBe(3000);
      // At third point → cap 1000
      expect(calc.expectedMaxPowerAtSoc(95)).toBe(1000);
      // Above all points → still 1000
      expect(calc.expectedMaxPowerAtSoc(99)).toBe(1000);
    });

    it("SoC exactly at knee boundary returns taper-capped power", () => {
      const calc = buildCalculator({
        empiricalTaperPoints: [{ level: 80, power: 2000 }],
      });
      // Exactly at knee → taper applies
      expect(calc.expectedMaxPowerAtSoc(80)).toBe(2000);
      // One below knee → nominal
      expect(calc.expectedMaxPowerAtSoc(79)).toBeCloseTo(6900, 5);
    });
  });

  describe("segmentAvailablePowerW", () => {
    it("accounts for grid voltage drop when computing segment availability", () => {
      const calc = buildCalculator();
      const segment: LoadSegment = {
        start: new Date(BASE_NOW.getTime() + 2 * 60 * 60 * 1000),
        end: new Date(BASE_NOW.getTime() + 3 * 60 * 60 * 1000),
        loadAmps: 4,
        gridVoltageDrop: 30,
      };

      const cap = calc.expectedMaxPowerAtSoc(30);
      const expectedVoltage = Math.max(1, 230 - 30);
      const availableCurrent = Math.max(0, 10 - segment.loadAmps);
      const expectedRaw = availableCurrent * expectedVoltage * 3;
      const expectedPower = Math.min(expectedRaw, cap);

      expect(calc.segmentAvailablePowerW(30, segment)).toBeCloseTo(
        expectedPower,
        6,
      );
    });

    it("returns zero available power when load exceeds fuse current", () => {
      const calc = buildCalculator({ maxFuseAmps: 8 });
      const overloaded: LoadSegment = {
        start: new Date(BASE_NOW),
        end: new Date(BASE_NOW.getTime() + 60 * 60 * 1000),
        loadAmps: 12,
        gridVoltageDrop: 0,
      };
      expect(calc.segmentAvailablePowerW(50, overloaded)).toBe(0);
    });

    it("returns full power when segment has no load and no voltage drop", () => {
      const calc = buildCalculator();
      const segment: LoadSegment = {
        start: new Date(BASE_NOW),
        end: new Date(BASE_NOW.getTime() + 60 * 60 * 1000),
        loadAmps: 0,
        gridVoltageDrop: 0,
      };
      // 10A * 230V * 3ph = 6900 W
      expect(calc.segmentAvailablePowerW(50, segment)).toBeCloseTo(6900, 5);
    });

    it("returns zero when load exactly equals fuse capacity", () => {
      const calc = buildCalculator();
      const segment: LoadSegment = {
        start: new Date(BASE_NOW),
        end: new Date(BASE_NOW.getTime() + 60 * 60 * 1000),
        loadAmps: 10,
        gridVoltageDrop: 0,
      };
      expect(calc.segmentAvailablePowerW(50, segment)).toBe(0);
    });

    it("is capped by taper when SoC is above the knee", () => {
      const calc = buildCalculator({
        empiricalTaperPoints: [{ level: 50, power: 2000 }],
      });
      const segment: LoadSegment = {
        start: new Date(BASE_NOW),
        end: new Date(BASE_NOW.getTime() + 60 * 60 * 1000),
        loadAmps: 0,
        gridVoltageDrop: 0,
      };
      // Raw = 10A * 230V * 3ph = 6900, taper caps to 2000
      expect(calc.segmentAvailablePowerW(60, segment)).toBe(2000);
    });

    it("handles undefined gridVoltageDrop gracefully", () => {
      const calc = buildCalculator();
      const segment: LoadSegment = {
        start: new Date(BASE_NOW),
        end: new Date(BASE_NOW.getTime() + 60 * 60 * 1000),
        loadAmps: 0,
      };
      expect(calc.segmentAvailablePowerW(50, segment)).toBeCloseTo(6900, 5);
    });
  });

  describe("wallWhToAmps", () => {
    it("chooses minimum phases and caps per-phase amps", () => {
      const calc = buildCalculator({
        maxChargerAmps: 16,
        phaseCount: 3,
        voltage: 230,
      });
      expect(calc.wallWhToAmps(0)).toBe(0);
      expect(calc.wallWhToAmps(230 * 16 * 1)).toBeCloseTo(16, 6);
      expect(calc.wallWhToAmps(230 * 16 * 2)).toBeCloseTo(16, 6);
      expect(calc.wallWhToAmps(230 * 16 * 2.5)).toBeCloseTo(13.333333, 5);
      expect(calc.wallWhToAmps(230 * 16 * 10)).toBe(16);
    });

    it("single-phase config: cannot spread across phases → amps capped at maxChargerAmps", () => {
      const calc = buildCalculator({
        phaseCount: 1,
        voltage: 230,
        maxChargerAmps: 16,
      });
      // 1 phase only available; double the single-phase max → still capped at 16A
      expect(calc.wallWhToAmps(230 * 16 * 2)).toBe(16);
      // Partial load on 1 phase
      expect(calc.wallWhToAmps(230 * 8)).toBeCloseTo(8, 6);
    });

    it("2-phase config: distributes load across two phases before capping", () => {
      const calc = buildCalculator({
        phaseCount: 2,
        voltage: 230,
        maxChargerAmps: 16,
      });
      // Exactly 1 phase worth of power → requiredPhases=1, use 1 phase
      expect(calc.wallWhToAmps(230 * 16 * 1)).toBeCloseTo(16, 6);
      // Between 1 and 2 phases worth → requiredPhases=2, use 2 phases
      expect(calc.wallWhToAmps(230 * 16 * 1.5)).toBeCloseTo(12, 5);
      // 3 phases worth, but only 2 available → capped across 2 phases
      expect(calc.wallWhToAmps(230 * 16 * 3)).toBe(16);
    });

    it("returns zero for negative input", () => {
      const calc = buildCalculator({ maxChargerAmps: 16 });
      expect(calc.wallWhToAmps(-500)).toBe(0);
    });

    it("returns proportional amps for very small input on a single phase", () => {
      const calc = buildCalculator({ maxChargerAmps: 16 });
      // 100 W on 1 phase → 100 / 230 ≈ 0.4348 A
      expect(calc.wallWhToAmps(100)).toBeCloseTo(100 / 230, 4);
    });
  });
});
