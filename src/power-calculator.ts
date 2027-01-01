import type { EVChargeSettings, LoadSegment } from "./types.js";
import { calculatePowerFromAmps } from "./common.js";
import { createExpectedMaxPowerAtSoc } from "./taper.js";

/** Amps configuration extracted from `EVChargeConfig` for circuit-level constraint calculations. */
export type AmpsConfiguration = {
  /** Rated current limit of the EVSE/charger (amps). */
  maxChargerAmps: number;
  /** Fuse or breaker limit protecting the circuit (amps). */
  maxFuseAmps: number;
};

type PowerSettings = Pick<
  EVChargeSettings,
  "phaseCount" | "voltage" | "empiricalTaperPoints" | "taperKneeStartPct"
>;

/**
 * Calculates available charging power for a given segment, applying the fuse
 * constraint, voltage drop, phase count, and SoC-dependent taper cap.
 */
export class ChargePowerCalculator {
  /**
   * @param ampsConfig Circuit fuse and charger amp limits.
   * @param settings   Resolved phase, voltage, and taper settings.
   */
  constructor(
    private readonly ampsConfig: AmpsConfiguration,
    private readonly settings: PowerSettings,
  ) {}

  /**
   * Returns the taper-capped maximum charger output in watts at the given SoC.
   * Equals nominal full power when no taper profile is configured or SoC is
   * below the knee.
   * @param soc Current battery state of charge (0–100).
   */
  expectedMaxPowerAtSoc(soc: number): number {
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

  /**
   * Returns the wall watts deliverable during `segment` at the given SoC,
   * respecting both the fuse headroom (`maxFuseAmps − loadAmps`) and the
   * taper cap from `expectedMaxPowerAtSoc`.
   * @param soc     Current battery state of charge (0–100).
   * @param segment Load segment carrying `loadAmps` and `gridVoltageDrop`.
   */
  segmentAvailablePowerW(soc: number, segment: LoadSegment): number {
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

  /**
   * Back-calculates the amps per phase consumed by `wallWh` of energy,
   * distributing load across phases as needed and capping at `maxChargerAmps`.
   * @param wallWh Wall watt-hours to convert.
   */
  wallWhToAmps(wallWh: number): number {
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

  /**
   * Returns the effective voltage for a segment after subtracting any
   * `gridVoltageDrop`. Always returns at least 1 V to avoid division by zero.
   */
  private getVoltageForSegment(segment: LoadSegment): number {
    const drop = segment.gridVoltageDrop ?? 0;
    return Math.max(1, this.settings.voltage - drop);
  }
}
