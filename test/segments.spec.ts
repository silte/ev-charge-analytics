import { describe, expect, it } from "vitest";
import {
  createSegmentsWithLoadAmps,
  normalizeScheduledLoad,
} from "../src/segments.js";
import type { ScheduledLoad } from "../src/types.js";

describe("segments", () => {
  const baseStart = new Date("2026-02-15T00:00:00Z");
  const baseEnd = new Date("2026-02-15T02:00:00Z");

  const load = (
    startOffset: number,
    endOffset: number,
    ampsUsage = 2,
    drop = 1,
  ): ScheduledLoad => ({
    start: new Date(baseStart.getTime() + startOffset * 60 * 60 * 1000),
    end: new Date(baseStart.getTime() + endOffset * 60 * 60 * 1000),
    ampsUsage,
    gridVoltageDrop: drop,
  });

  it("normalizes scheduled load values", () => {
    const raw: ScheduledLoad = {
      start: baseStart,
      end: baseEnd,
      ampsUsage: 3,
      gridVoltageDrop: 2,
    };

    const normalized = normalizeScheduledLoad(raw);
    expect(normalized.ampsUsage).toBe(3);
    expect(normalized.gridVoltageDrop).toBe(2);
  });

  it("builds segments with reduced current and aggregated voltage drop", () => {
    const scheduledLoads = [load(0, 1), load(0.5, 1.5, 3, 4)];
    const segmentsWithLoadAmps = createSegmentsWithLoadAmps(scheduledLoads);

    const segments = segmentsWithLoadAmps(baseStart, baseEnd);

    expect(segments).toHaveLength(4);

    expect(segments[0]).toEqual({
      start: new Date("2026-02-15T00:00:00Z"),
      end: new Date("2026-02-15T00:30:00Z"),
      loadAmps: 2,
      gridVoltageDrop: 1,
    });

    expect(segments[1]).toEqual({
      start: new Date("2026-02-15T00:30:00Z"),
      end: new Date("2026-02-15T01:00:00Z"),
      loadAmps: 5,
      gridVoltageDrop: 5,
    });

    expect(segments[2]).toEqual({
      start: new Date("2026-02-15T01:00:00Z"),
      end: new Date("2026-02-15T01:30:00Z"),
      loadAmps: 3,
      gridVoltageDrop: 4,
    });

    expect(segments[3]).toEqual({
      start: new Date("2026-02-15T01:30:00Z"),
      end: new Date("2026-02-15T02:00:00Z"),
      loadAmps: 0,
      gridVoltageDrop: 0,
    });
  });

  it("returns full current when no overlaps are present", () => {
    const segmentsWithLoadAmps = createSegmentsWithLoadAmps([]);
    const segments = segmentsWithLoadAmps(baseStart, baseEnd);
    expect(segments[0].loadAmps).toBe(0);
    expect(segments[0].gridVoltageDrop).toBe(0);
  });
});
