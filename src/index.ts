import type {
  EVChargeConfig,
  EVChargeResult,
  EVChargeSettings,
  LoadSegment,
  PriceCacheData,
  PriceSegment,
  PriceWindow,
  ScheduledLoad,
} from "./types";
import { buildPriceCacheData } from "./prices";
import {
  calculatePowerFromAmps,
  clamp,
  hoursBetween,
  toNumber,
  ChargeAmountConverter,
} from "./common";
import { normalizeScheduledLoad, createSegmentsWithLoadAmps } from "./segments";
import { resolveTaperPoints, createExpectedMaxPowerAtSoc } from "./taper";

const DEFAULT_VOLTAGE = 230;

type AmpsConfiguration = {
  maxChargerAmps: number;
  maxFuseAmps: number;
};

export class EVChargeAnalytics {
  private readonly settings: EVChargeSettings;
  private readonly chargeAmountConverter: ChargeAmountConverter;
  private readonly currentBatteryLevel: number;
  private readonly targetBatteryLevel: number;
  private readonly batteryChargeDeltaPercentage: number;
  private readonly priceLimit: number;
  private readonly ampsConfig: AmpsConfiguration;

  private readonly _prices: PriceWindow[];
  private readonly _scheduledLoads: ScheduledLoad[];
  private readonly _desiredDepartureTime: string;

  private get segmentsWithLoadAmps(): (
    start: Date,
    end: Date,
  ) => LoadSegment[] {
    const scheduledLoads = (this._scheduledLoads ?? []).map(
      normalizeScheduledLoad,
    );

    return createSegmentsWithLoadAmps(scheduledLoads);
  }

  private get priceData(): PriceCacheData {
    const priceCacheWindows = this._prices;
    const spotStart = this.getSpotStart();

    return buildPriceCacheData(
      priceCacheWindows,
      spotStart,
      this.priceLimit,
      this.segmentsWithLoadAmps,
    );
  }

  constructor(config: EVChargeConfig) {
    this._desiredDepartureTime = config.desiredDepartureTime ?? "00:00";
    this._scheduledLoads = config.scheduledLoads ?? [];
    this._prices = config.prices ?? [];
    this.priceLimit = toNumber(config.priceLimit);

    this.ampsConfig = {
      maxChargerAmps: toNumber(config.maxChargerAmps),
      maxFuseAmps: toNumber(config.maxFuseAmps),
    };

    const taperResolution = resolveTaperPoints(config.empiricalTaperPoints);
    const sortedTaperPoints = taperResolution.points;
    const taperKneeStartPct = sortedTaperPoints?.[0]?.level ?? 0;

    this.settings = {
      phaseCount: config.phaseCount,
      voltage: toNumber(config.voltage) || DEFAULT_VOLTAGE,
      empiricalTaperPoints: sortedTaperPoints,
      taperProfileName: taperResolution.profileName,
      taperKneeStartPct,
    };

    const wallWhPerBatteryPercentage = toNumber(
      config.wallWhPerBatteryPercentage,
    );
    if (wallWhPerBatteryPercentage <= 0) {
      throw new Error("wallWhPerBatteryPercentage must be a positive number");
    }

    this.chargeAmountConverter = new ChargeAmountConverter(
      wallWhPerBatteryPercentage,
    );

    this.targetBatteryLevel = toNumber(config.targetBatteryLevel ?? 100);

    this.currentBatteryLevel = Math.max(
      0,
      Math.min(100, toNumber(config.batteryLevel)),
    );
    this.batteryChargeDeltaPercentage = Math.max(
      0,
      this.targetBatteryLevel - this.currentBatteryLevel,
    );
  }

  analyze(): EVChargeResult {
    const energyToFullWallWh =
      this.chargeAmountConverter.batteryPercentageToWallWh(
        this.batteryChargeDeltaPercentage,
      );

    const { nextDesiredDepartureTime, dayAfterNextDesiredDepartureTime } =
      this.getDesiredDepartureTimes();

    const energyBeforeNextDesiredDepartureTimeWallWh = this.capacityWallWh(
      this.priceData.pricesEligible,
      new Date(),
      nextDesiredDepartureTime,
      this.currentBatteryLevel,
      this.segmentsWithLoadAmps,
      this.chargeAmountConverter,
    );

    const energyBeforeDayAfterNextDesiredDepartureTimeWallWh =
      this.capacityWallWh(
        this.priceData.pricesEligible,
        new Date(),
        dayAfterNextDesiredDepartureTime,
        this.currentBatteryLevel,
        this.segmentsWithLoadAmps,
        this.chargeAmountConverter,
      );

    const potentialChargeAtDesiredDepartureTime = Number(
      (
        this.currentBatteryLevel +
        this.chargeAmountConverter.wallWhToBatteryPercentage(
          energyBeforeNextDesiredDepartureTimeWallWh,
        )
      ).toFixed(1),
    );
    const potentialChargeAtDesiredDepartureTimeDayAfter = Number(
      (
        this.currentBatteryLevel +
        this.chargeAmountConverter.wallWhToBatteryPercentage(
          energyBeforeDayAfterNextDesiredDepartureTimeWallWh,
        )
      ).toFixed(1),
    );

    const { mostExpensive: mostExpensiveRequiredSpot } = this.buildChargingPlan(
      { priceLimit: null },
    );

    const { readyAtTime: chargeCompletedDate, chargingSegments } =
      this.buildChargingPlan({ priceLimit: this.priceLimit });

    const sortedChargeableStarts = chargingSegments
      .map((segment) => segment.start.getTime())
      .toSorted((a, b) => a - b);
    const nextChargeStartDate = sortedChargeableStarts.length
      ? new Date(sortedChargeableStarts[0])
      : null;

    let nextChargeStartTime: string | undefined;
    if (nextChargeStartDate) {
      nextChargeStartTime = nextChargeStartDate.toISOString();
    }

    const chargeCompletedTime = chargeCompletedDate
      ? chargeCompletedDate.toISOString()
      : undefined;

    return {
      energyToFullWallWh,
      energyBeforeNextDesiredDepartureTimeWallWh,
      energyBeforeDayAfterNextDesiredDepartureTimeWallWh,
      potentialChargeAtDesiredDepartureTime,
      potentialChargeAtDesiredDepartureTimeDayAfter,
      mostExpensiveRequiredSpot: mostExpensiveRequiredSpot ?? "100",
      chargeCompletedTime,
      nextChargeStartTime,
    } satisfies EVChargeResult;
  }

  private getDesiredDepartureTimes(): {
    nextDesiredDepartureTime: Date;
    dayAfterNextDesiredDepartureTime: Date;
  } {
    const [hh, mm = 0] = String(this._desiredDepartureTime)
      .split(":")
      .map((part) => Number(part.trim()));

    const nextDesiredDepartureTime = new Date();
    nextDesiredDepartureTime.setHours(
      Number.isFinite(hh) ? hh : 0,
      Number.isFinite(mm) ? mm : 0,
      0,
      0,
    );

    if (nextDesiredDepartureTime <= new Date()) {
      nextDesiredDepartureTime.setDate(nextDesiredDepartureTime.getDate() + 1);
    }

    const dayAfterNextDesiredDepartureTime = new Date(nextDesiredDepartureTime);
    dayAfterNextDesiredDepartureTime.setDate(
      dayAfterNextDesiredDepartureTime.getDate() + 1,
    );

    return {
      nextDesiredDepartureTime,
      dayAfterNextDesiredDepartureTime,
    };
  }

  private getSpotStart(): Date {
    const spotStart = new Date();
    const minute = spotStart.getMinutes();
    const quarterMinute = Math.floor(minute / 15) * 15;
    spotStart.setMinutes(quarterMinute, 0, 0);

    return spotStart;
  }

  private expectedMaxPowerAtSoc(soc: number): number {
    const chargerFullPowerW = calculatePowerFromAmps(
      this.ampsConfig.maxChargerAmps,
      this.settings.voltage,
      this.settings.phaseCount,
    );

    return createExpectedMaxPowerAtSoc(
      chargerFullPowerW,
      this.settings.empiricalTaperPoints,
      this.settings.taperKneeStartPct,
    )(soc);
  }

  private segmentAvailablePowerW(soc: number, segment: LoadSegment): number {
    const loadAmps = segment.loadAmps ?? 0;
    const availableCurrent = Math.max(
      0,
      this.ampsConfig.maxFuseAmps - loadAmps,
    );
    if (availableCurrent <= 0) {
      return 0;
    }

    const voltage = this.getVoltageForSegment(segment);
    const rawW = calculatePowerFromAmps(
      availableCurrent,
      voltage,
      this.settings.phaseCount,
    );
    const capW = this.expectedMaxPowerAtSoc(soc);

    return Math.min(rawW, capW);
  }

  private capacityWallWh(
    windows: PriceWindow[],
    rangeStart: Date,
    rangeEnd: Date,
    initialSoc: number,
    segmentsWithLoadAmps: (start: Date, end: Date) => LoadSegment[],
    chargeAmountConverter: ChargeAmountConverter,
  ): number {
    if (rangeEnd <= rangeStart) return 0;
    let totalWallWh = 0;
    let estSoC = initialSoc;

    for (const { start, end } of windows) {
      const clipped = clamp(start, end, rangeStart, rangeEnd);
      if (!clipped) {
        continue;
      }

      const [ws, we] = clipped;
      if (we <= ws) {
        continue;
      }

      const segments = segmentsWithLoadAmps(ws, we);

      for (const segment of segments) {
        if (estSoC >= 100) {
          return totalWallWh;
        }

        const availablePowerW = this.segmentAvailablePowerW(estSoC, segment);
        const segmentHours = hoursBetween(segment.start, segment.end);
        const segWallWh = availablePowerW * segmentHours;
        totalWallWh += segWallWh;

        estSoC = Math.min(
          100,
          estSoC + chargeAmountConverter.wallWhToBatteryPercentage(segWallWh),
        );
      }
    }

    return totalWallWh;
  }

  private buildChargingPlan({ priceLimit }: { priceLimit: number | null }): {
    chargingSegments: PriceSegment[];
    mostExpensive: number | null;
    readyAtTime: Date | null;
  } {
    const now = new Date();

    const energyToFullWallWh =
      this.chargeAmountConverter.batteryPercentageToWallWh(
        this.batteryChargeDeltaPercentage,
      );

    if (energyToFullWallWh <= 0) {
      return {
        chargingSegments: [],
        mostExpensive: null,
        readyAtTime: null,
      };
    }

    const { nextDesiredDepartureTime } = this.getDesiredDepartureTimes();
    const chargingSegments: PriceSegment[] = [];

    let simulatedStateOfCharge = this.currentBatteryLevel;
    let accWh = 0;

    for (const spot of this.priceData.priceSegmentsAll
      .toSorted((a, b) => a.start.getTime() - b.start.getTime())
      .toSorted((a, b) => a.value - b.value)
      .filter(({ value }) => priceLimit === null || value <= priceLimit)) {
      const clipped = clamp(
        spot.start,
        spot.end,
        now,
        nextDesiredDepartureTime,
      );
      if (!clipped) continue;

      const [segmentStart, segmentEnd] = clipped;
      if (segmentEnd <= segmentStart) continue;

      const availableWallW = this.segmentAvailablePowerW(
        simulatedStateOfCharge,
        spot,
      );

      const segmentWallWh =
        availableWallW * hoursBetween(segmentStart, segmentEnd);
      if (segmentWallWh <= 0) continue;

      simulatedStateOfCharge = Math.min(
        this.targetBatteryLevel,
        simulatedStateOfCharge +
          this.chargeAmountConverter.wallWhToBatteryPercentage(segmentWallWh),
      );

      accWh += segmentWallWh;
      const isLastSegment = accWh >= energyToFullWallWh;

      let readyAtTime = new Date(segmentEnd);

      if (isLastSegment) {
        const remainingWallWh = energyToFullWallWh - (accWh - segmentWallWh);
        const hoursNeeded = remainingWallWh / availableWallW;
        readyAtTime = new Date(
          segmentStart.getTime() + hoursNeeded * 3600 * 1000,
        );
      }

      chargingSegments.push({
        start: new Date(segmentStart),
        end: readyAtTime,
        value: spot.value,
        loadAmps: this.wallWhToAmps(segmentWallWh),
      });

      if (isLastSegment) {
        return {
          chargingSegments,
          mostExpensive: spot.value,
          readyAtTime,
        };
      }
    }

    return {
      chargingSegments,
      mostExpensive: null,
      readyAtTime: null,
    };
  }

  private getVoltageForSegment(segment: LoadSegment): number {
    const drop = segment.gridVoltageDrop ?? 0;
    return Math.max(1, this.settings.voltage - drop);
  }

  private wallWhToAmps(wallWh: number): number {
    const powerW = Math.max(0, wallWh);
    const voltage = this.settings.voltage;
    const maxPhases = Math.max(1, Math.floor(this.settings.phaseCount));
    const maxChargerAmps = Math.max(0, this.ampsConfig.maxChargerAmps);
    if (powerW === 0 || voltage <= 0 || maxChargerAmps <= 0) {
      return 0;
    }

    const maxPowerPerPhase = voltage * maxChargerAmps;
    const requiredPhases = Math.ceil(powerW / maxPowerPerPhase);
    const phasesToUse = Math.min(maxPhases, Math.max(1, requiredPhases));
    const ampsPerPhase = powerW / (voltage * phasesToUse);

    return Math.min(ampsPerPhase, maxChargerAmps);
  }

  getSettings(): EVChargeSettings | undefined {
    return this.settings;
  }
}
