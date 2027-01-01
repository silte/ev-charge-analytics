import { TAPER_PROFILES } from "./taper-profiles.js";
import type { SupportedTaperProfiles, TaperProfile } from "./types.js";

const normalizeTaperPoints = (
  points?: ReadonlyArray<{ power: number; level: number }>,
) => {
  if (!points || points.length === 0) return undefined;
  return [...points].sort((a, b) => a.level - b.level);
};

/**
 * Resolves the supplied taper configuration into a sorted array of empirical
 * power-cap points and an optional profile name.
 * - If `supplied` is a profile name string, looks it up in `TAPER_PROFILES`.
 * - If `supplied` is a raw array, sorts it ascending by `level` and returns it.
 * - If `supplied` is omitted, returns an empty object (no taper).
 */
export const resolveTaperPoints = (
  supplied?: TaperProfile | SupportedTaperProfiles,
) => {
  if (!supplied) return {};

  if (typeof supplied === "string") {
    const profile = TAPER_PROFILES[supplied];
    return {
      profileName: supplied,
      points: normalizeTaperPoints(profile),
    };
  }

  return {
    points: normalizeTaperPoints(supplied),
  };
};

/**
 * Returns a function that maps a battery SoC percentage to the maximum charger
 * output in watts, applying linear interpolation over the empirical taper points.
 * Returns `nominalFullPowerW` when no taper is configured or SoC is below the knee.
 * @param nominalFullPowerW Full charger output at nominal conditions (watts).
 * @param points            Empirical taper profile, sorted ascending by `level`.
 * @param kneeStartPct      SoC % below which taper is not applied.
 */
export const createExpectedMaxPowerAtSoc =
  (nominalFullPowerW: number, points?: TaperProfile, kneeStartPct?: number) =>
  (soc: number): number => {
    if (!points || points.length === 0 || soc < (kneeStartPct ?? 0)) {
      return nominalFullPowerW;
    }

    const socLevel = points
      .toSorted((a, b) => a.level - b.level)
      .reverse()
      .find((entry) => entry.level <= soc);

    return socLevel
      ? Math.min(socLevel.power, nominalFullPowerW)
      : nominalFullPowerW;
  };
