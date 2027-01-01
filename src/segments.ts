import { clamp, toNumber } from "./common.js";
import type { LoadSegment, ScheduledLoad } from "./types.js";

const sumDefined = (values: (number | undefined)[]): number =>
  values.reduce<number>((sum, value) => sum + (value ?? 0), 0);

/** Normalises a raw `ScheduledLoad` entry, coercing string values and clamping amps to ≥ 0. */
export const normalizeScheduledLoad = (load: ScheduledLoad): ScheduledLoad => ({
  start: new Date(load.start),
  end: new Date(load.end),
  ampsUsage:
    load.ampsUsage === undefined ? 0 : Math.max(0, toNumber(load.ampsUsage)),
  gridVoltageDrop:
    load.gridVoltageDrop === undefined
      ? undefined
      : toNumber(load.gridVoltageDrop),
});

/** Function returned by `createSegmentsWithLoadAmps` that slices a time range into `LoadSegment` entries. */
export type SegmentsWithLoadAmpsFn = (start: Date, end: Date) => LoadSegment[];

/**
 * Returns a factory function that, given a `[start, end]` query range, produces
 * non-overlapping `LoadSegment` slices covering that range exactly. Each slice
 * carries the summed `loadAmps` and `gridVoltageDrop` of all `scheduledLoads`
 * that overlap it.
 * @param scheduledLoads Pre-normalised list of scheduled home/EV loads.
 */
export const createSegmentsWithLoadAmps = (
  scheduledLoads: ScheduledLoad[],
): SegmentsWithLoadAmpsFn => {
  return (start, end) => {
    const points = new Set<number>([start.getTime(), end.getTime()]);

    for (const { start: loadStart, end: loadEnd } of scheduledLoads) {
      const overlap = clamp(start, end, loadStart, loadEnd);
      if (!overlap) continue;
      const [overlapStart, overlapEnd] = overlap;
      points.add(overlapStart.getTime());
      points.add(overlapEnd.getTime());
    }

    const times = [...points]
      .sort((a, b) => a - b)
      .map((time) => new Date(time));

    const segments: LoadSegment[] = [];
    for (let i = 0; i < times.length - 1; i++) {
      const segmentStart = times[i];
      const segmentEnd = times[i + 1];
      if (segmentEnd <= segmentStart) continue;

      const overlaps: ScheduledLoad[] = [];
      for (const load of scheduledLoads) {
        if (clamp(segmentStart, segmentEnd, load.start, load.end)) {
          overlaps.push(load);
        }
      }

      const totalUsage = overlaps.reduce(
        (sum, load) => sum + load.ampsUsage,
        0,
      );

      const voltageDrop = sumDefined(
        overlaps.map((load) => load.gridVoltageDrop),
      );

      segments.push({
        start: segmentStart,
        end: segmentEnd,
        loadAmps: totalUsage,
        gridVoltageDrop: voltageDrop || 0,
      });
    }

    return segments;
  };
};
