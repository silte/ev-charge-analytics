import type { PriceCacheData, PriceSegment, PriceWindow } from "./types.js";
import { clonePriceWindow } from "./common.js";
import type { SegmentsWithLoadAmpsFn } from "./segments.js";

/** Deep-clones and normalises a list of raw `PriceWindow` entries, defaulting to `[]` when undefined. */
export const normalizePriceWindowList = (list?: PriceWindow[]): PriceWindow[] =>
  (list ?? []).map(clonePriceWindow);

/**
 * Builds the full `PriceCacheData` structure by intersecting every `PriceWindow`
 * with the load-segment slices produced by `segmentsWithLoadAmps`, then
 * partitioning the result into all-prices and eligible-prices collections.
 * @param priceWindows       Raw hourly price windows from config.
 * @param spotStart          Current time rounded to the nearest 15-minute boundary.
 * @param priceLimit         Maximum price value for an eligible segment.
 * @param segmentsWithLoadAmps Factory for slicing a time range into load-annotated segments.
 */
export const buildPriceCacheData = (
  priceWindows: PriceWindow[] | undefined,
  spotStart: Date,
  priceLimit: number,
  segmentsWithLoadAmps: SegmentsWithLoadAmpsFn,
): PriceCacheData => {
  const pricesAllWithPastSpots = normalizePriceWindowList(priceWindows);

  const pricesAll = pricesAllWithPastSpots.filter((p) => p.end > spotStart);
  const pricesEligible = pricesAll.filter((p) => p.value <= priceLimit);

  const priceSegmentsAll: PriceSegment[] = [];
  for (const window of pricesAll) {
    const segments = segmentsWithLoadAmps(window.start, window.end);
    for (const segment of segments) {
      if (segment.end <= spotStart) continue;
      priceSegmentsAll.push({
        start: segment.start,
        end: segment.end,
        value: window.value,
        loadAmps: segment.loadAmps,
        gridVoltageDrop: segment.gridVoltageDrop ?? 0,
      });
    }
  }

  const priceSegmentsEligible = priceSegmentsAll.filter(
    (segment) => segment.value <= priceLimit,
  );

  return {
    pricesAllWithPastSpots,
    pricesAll,
    pricesEligible,
    priceSegmentsAll,
    priceSegmentsEligible,
  };
};
