import { type TaperProfile } from "./types";

export const TAPER_PROFILES = {
  "Tesla-Model-S/X-LR-Raven": [
    { power: 10000, level: 88 },
    { power: 9700, level: 92 },
    { power: 8200, level: 93 },
    { power: 6000, level: 95 },
    { power: 4400, level: 97 },
  ],
} satisfies Record<string, TaperProfile>;
