import type { PriceCacheData, PriceSegment, PriceWindow } from "./types";
import { clonePriceWindow } from "./common";
import type { SegmentsWithLoadAmpsFn } from "./segments";

export const normalizePriceWindowList = (list?: PriceWindow[]): PriceWindow[] =>
  (list ?? []).map(clonePriceWindow);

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
