import { describe, expect, it } from "vitest";
import { EVChargeAnalytics } from "@silte/ev-charge-analytics";
import type { EVChargeConfig } from "@silte/ev-charge-analytics";

describe("package entry point", () => {
  it("exposes its ESM runtime and public TypeScript types", () => {
    const config: Pick<EVChargeConfig, "maxChargerAmps"> = {
      maxChargerAmps: 16,
    };

    expect(typeof EVChargeAnalytics).toBe("function");
    expect(config.maxChargerAmps).toBe(16);
  });
});
