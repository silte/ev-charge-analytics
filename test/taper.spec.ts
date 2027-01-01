import { describe, expect, it } from "vitest";
import { createExpectedMaxPowerAtSoc, resolveTaperPoints } from "../src/taper.js";

describe("taper", () => {
  it("resolves named profiles and sorts taper points", () => {
    const resolved = resolveTaperPoints("Tesla-Model-S/X-LR-Raven");
    expect(resolved.profileName).toBe("Tesla-Model-S/X-LR-Raven");
    expect(resolved.points?.[0].level).toBeLessThan(
      resolved.points?.[1].level ?? 0,
    );
  });

  it("falls back to nominal power before the knee and caps after", () => {
    const points = [
      { power: 8000, level: 90 },
      { power: 6000, level: 95 },
    ];
    const expectedMax = createExpectedMaxPowerAtSoc(11000, points, 88);

    expect(expectedMax(50)).toBe(11000);
    expect(expectedMax(90)).toBe(8000);
    expect(expectedMax(96)).toBe(6000);
  });
});
