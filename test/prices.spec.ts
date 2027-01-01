import { describe, expect, it } from "vitest";
import { buildPriceCacheData } from "../src/prices.js";
import { createSegmentsWithLoadAmps } from "../src/segments.js";
import type { PriceWindow, ScheduledLoad } from "../src/types.js";

describe("price helpers", () => {
  const spotStart = new Date("2026-02-15T00:00:00Z");

  it("filters past prices and marks eligible windows", () => {
    const priceWindows: PriceWindow[] = [
      {
        start: new Date("2026-02-14T23:00:00Z"),
        end: new Date("2026-02-15T00:00:00Z"),
        value: 0.2,
      },
      {
        start: new Date("2026-02-15T00:00:00Z"),
        end: new Date("2026-02-15T01:00:00Z"),
        value: 0.3,
      },
      {
        start: new Date("2026-02-15T01:00:00Z"),
        end: new Date("2026-02-15T02:00:00Z"),
        value: 0.9,
      },
    ];

    const result = buildPriceCacheData(
      priceWindows,
      spotStart,
      0.5,
      createSegmentsWithLoadAmps([]),
    );

    expect(result.pricesAll).toHaveLength(2);
    expect(result.pricesEligible).toHaveLength(1);
    expect(result.pricesEligible[0].value).toBe(0.3);
  });

  it("clones price windows before returning them", () => {
    const rawWindow = {
      start: new Date("2026-02-15T00:00:00Z"),
      end: new Date("2026-02-15T01:00:00Z"),
      value: 0.2,
    };
    const priceWindows: PriceWindow[] = [rawWindow];

    const result = buildPriceCacheData(
      priceWindows,
      spotStart,
      1,
      createSegmentsWithLoadAmps([]),
    );

    result.pricesAllWithPastSpots[0].value = 42;
    expect(priceWindows[0].value).toBe(0.2);
  });

  it("splits price windows across load segments", () => {
    const scheduledLoads: ScheduledLoad[] = [
      {
        start: new Date("2026-02-15T00:15:00Z"),
        end: new Date("2026-02-15T00:45:00Z"),
        ampsUsage: 2,
      },
    ];
    const segmentsWithLoadAmps = createSegmentsWithLoadAmps(scheduledLoads);
    const priceWindows: PriceWindow[] = [
      {
        start: new Date("2026-02-15T00:00:00Z"),
        end: new Date("2026-02-15T01:00:00Z"),
        value: 0.2,
      },
    ];

    const result = buildPriceCacheData(
      priceWindows,
      spotStart,
      0.3,
      segmentsWithLoadAmps,
    );

    expect(result.priceSegmentsAll).toHaveLength(3);

    expect(result.priceSegmentsAll[0]).toEqual({
      start: new Date("2026-02-15T00:00:00Z"),
      end: new Date("2026-02-15T00:15:00Z"),
      value: 0.2,
      loadAmps: 0,
      gridVoltageDrop: 0,
    });

    expect(result.priceSegmentsAll[1]).toEqual({
      start: new Date("2026-02-15T00:15:00Z"),
      end: new Date("2026-02-15T00:45:00Z"),
      value: 0.2,
      loadAmps: 2,
      gridVoltageDrop: 0,
    });

    expect(result.priceSegmentsAll[2]).toEqual({
      start: new Date("2026-02-15T00:45:00Z"),
      end: new Date("2026-02-15T01:00:00Z"),
      value: 0.2,
      loadAmps: 0,
      gridVoltageDrop: 0,
    });

    expect(result.priceSegmentsEligible).toHaveLength(3);
    expect(result.priceSegmentsEligible).toEqual(result.priceSegmentsAll);
  });
});
