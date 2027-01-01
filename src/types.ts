import { TAPER_PROFILES } from "./taper-profiles.js";

/** Normalized price window with real Date instances. */
export interface PriceWindow {
  /** Window start time (inclusive). */
  start: Date;
  /** Window end time (exclusive). */
  end: Date;
  /** Spot price value for this window (e.g. €/kWh). */
  value: number;
}

/** Scheduled load affecting the charging window. */
export interface ScheduledLoad {
  /** Schedule start time. */
  start: Date;
  /** Schedule end time. */
  end: Date;
  /** Current those loads consume (subtract from the charger cap). */
  ampsUsage: number;
  /** Grid voltage drop (volts subtracted from charger voltage when overlapping). */
  gridVoltageDrop?: number;
}

/** Internal cache of price and load-segment data derived from raw config inputs. */
export interface PriceCacheData {
  /** Hourly prices including already-started spots. */
  pricesAllWithPastSpots: PriceWindow[];
  /** Hourly prices yet to start. */
  pricesAll: PriceWindow[];
  /** Hourly prices that meet the price limit. */
  pricesEligible: PriceWindow[];
  /** Price windows split per load segment with amps/voltage info. */
  priceSegmentsAll: PriceSegment[];
  /** Eligible price segments with amps metadata. */
  priceSegmentsEligible: PriceSegment[];
}

export interface LoadSegment {
  /** Segment start time. */
  start: Date;
  /** Segment end time. */
  end: Date;
  /** Total amps already consumed by overlapping scheduled loads. */
  loadAmps: number;
  /** Combined grid voltage drop from overlapping loads. */
  gridVoltageDrop?: number;
}

/** A `PriceWindow` subdivided by overlapping `ScheduledLoad` boundaries, annotated with load metadata. */
export interface PriceSegment extends PriceWindow, LoadSegment {}

/** Union of all built-in taper profile names. Extends automatically when new profiles are added to `TAPER_PROFILES`. */
export type SupportedTaperProfiles = keyof typeof TAPER_PROFILES;

/** Ordered array of empirical power-cap points, sorted ascending by `level` (SoC %). */
export interface TaperProfile extends ReadonlyArray<{
  power: number;
  level: number;
}> {}

export interface EVChargeConfig {
  /** Current battery SOC percentage. */
  batteryLevel?: number;
  /** Target SOC to reach before departure. */
  targetBatteryLevel: number;
  /** Charger max in amps. */
  maxChargerAmps: number;
  /** Fuse max in amps. */
  maxFuseAmps: number;
  /** Upper price boundary for charging segments. */
  priceLimit: number;
  /** Desired departure time as HH:mm. */
  desiredDepartureTime?: string;
  /** Cached price windows (hourly spots). */
  prices?: PriceWindow[];
  /** Scheduled home/EV loads to honor. */
  scheduledLoads?: ScheduledLoad[];
  /** Phase count for the charger. */
  phaseCount: number;
  /** Grid voltage override (defaults to 230 V). */
  voltage?: number;
  /** Wall Wh required to raise battery percentage by one point (after losses). */
  wallWhPerBatteryPercentage: number;
  /** Empirical taper curve or profile name to look up (no taper if omitted). */
  empiricalTaperPoints?: TaperProfile | SupportedTaperProfiles;
}

/** Resolved runtime settings derived from `EVChargeConfig` and used throughout the analysis. */
export interface EVChargeSettings {
  /** Number of AC phases used for charging (1 or 3). */
  phaseCount: number;
  /** Nominal grid voltage in volts (default 230 V). */
  voltage: number;
  /** Sorted empirical power-cap points over SoC, or `undefined` when no taper is configured. */
  empiricalTaperPoints?: ReadonlyArray<{ power: number; level: number }>;
  /** Named taper profile that was resolved, if a profile string was supplied. */
  taperProfileName?: string;
  /** SoC percentage at which taper interpolation begins (first `level` entry). */
  taperKneeStartPct: number;
}

export interface EVChargeResult {
  /** Total wall Wh required to hit the target SoC. */
  energyToFullWallWh: number;
  /** Wall Wh possible before the desired departure today. */
  energyBeforeNextDesiredDepartureTimeWallWh: number;
  /** Wall Wh possible before the day-after departure. */
  energyBeforeDayAfterNextDesiredDepartureTimeWallWh: number;
  /** Forecasted SoC at the desired departure. */
  potentialChargeAtDesiredDepartureTime: number;
  /** Forecasted SoC by the next day-after slot. */
  potentialChargeAtDesiredDepartureTimeDayAfter: number;
  /** Highest price slot needed to reach the target SoC. */
  mostExpensiveRequiredSpot: number | "100";
  /** ISO string when the run will finish, if determinable. */
  chargeCompletedTime?: string;
  /** When the next chargeable window starts, if any. */
  nextChargeStartTime?: string;
  /** Ordered list of segments scheduled for charging (sorted by start time). */
  chargingSegments: PriceSegment[];
}
