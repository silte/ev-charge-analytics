import { TAPER_PROFILES } from "./taper-profiles";
import type { SupportedTaperProfiles, TaperProfile } from "./types";

const normalizeTaperPoints = (
  points?: ReadonlyArray<{ power: number; level: number }>,
) => {
  if (!points || points.length === 0) return undefined;
  return [...points].sort((a, b) => a.level - b.level);
};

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
