import { TAPER_PROFILES } from "./taper-profiles";

/** Normalized price window with real Date instances. */
export interface PriceWindow {
  /* Window start time. */
  start: Date;
  /* Window end time. */
  end: Date;
  /* Price value for this window. */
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

export interface PriceSegment extends PriceWindow, LoadSegment {}

export interface PriceWindowWithMeta extends PriceWindow {
  /** Flag set when the price falls below `priceLimit`. */
  isCheap?: boolean;
  /** Flag set when the segment is marked as chargeable in the plan. */
  isChargeable?: boolean;
}

export interface TaperInfo {
  /** Soc where the taper begins. */
  kneeStartPct: number;
  /** Sorted empirical caps keyed by level. */
  empirical: ReadonlyArray<{
    power: number;
    level: number;
  }>;
  /** Nominal full charger output in watts. */
  nominalFullPowerW: number;
  /** Optional profile name used for these caps. */
  profileName?: string;
}

export interface AnalysisContext {
  maxChargerAmps: number;
  maxFuseAmps: number;
  nextDesiredDepartureTime: Date;
  dayAfterNextDesiredDepartureTime: Date;
  spotStart: Date;
}

export type SupportedTaperProfiles = keyof typeof TAPER_PROFILES;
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

export interface Calcs {
  /** Total wall energy that can be delivered across the provided windows. */
  capacityWallWh: (
    windows: PriceWindow[],
    rangeStart: Date,
    rangeEnd: Date,
    initialSoc: number,
  ) => number;
  /** Estimate when the requested wall Wh will be reached or `null` if impossible. */
  estimateReadyAt: (
    windows: PriceWindow[],
    rangeStart: Date,
    requiredWallWh: number,
    initialSoc: number,
  ) => Date | null;
  /** Available power for a single segment after taper and overrides. */
  segmentAvailablePowerW: (soc: number, segment: LoadSegment) => number;
  /** Expected max output power (pre-loss) for the current SoC. */
  expectedMaxPowerAtSoc: (soc: number) => number;
}

export interface EVChargeSettings {
  /** Number of phases being used for charging. */
  phaseCount: number;
  /** Nominal grid voltage. */
  voltage: number;
  /** Sorted empirical grind of power caps over SoC or empty when not provided. */
  empiricalTaperPoints?: ReadonlyArray<{ power: number; level: number }>;
  /** Named taper profile (if used). */
  taperProfileName?: string;
  /** SoC percentage when taper analysis kicks in. */
  taperKneeStartPct: number;
}

export interface EVChargeResult {
  /** Percentage still needed to reach the target SoC. */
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
}
