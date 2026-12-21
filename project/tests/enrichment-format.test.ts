// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  formatLaunchSite,
  formatMHz,
  formatOpsStatus,
  formatOwner,
  formatRcs
} from "@/lib/enrichmentFormat";

describe("SATCAT label formatting", () => {
  it("localises known codes and falls back to the raw code", () => {
    expect(formatOwner("PRC", "zh")).toBe("中国");
    expect(formatOwner("PRC", "en")).toBe("China");
    expect(formatOwner("XYZ", "en")).toBe("XYZ");
    expect(formatOwner(undefined, "en")).toBeNull();

    expect(formatLaunchSite("WSC", "zh")).toContain("文昌");
    expect(formatLaunchSite("SOMEWHERE", "en")).toBe("SOMEWHERE");

    expect(formatOpsStatus("+", "en")).toBe("Operational");
    expect(formatOpsStatus("-", "zh")).toBe("非运行");
    expect(formatOpsStatus("?", "zh")).toBe("?");
  });

  it("summarises radar cross-section with a size class", () => {
    expect(formatRcs(399.0524, "en")).toBe("399 m² (L)");
    expect(formatRcs(0.42, "zh")).toBe("0.42 m² (中)");
    expect(formatRcs(0.04, "en")).toBe("0.04 m² (S)");
    expect(formatRcs(undefined, "en")).toBeNull();
  });

  it("formats Hz as MHz compactly", () => {
    expect(formatMHz(145_800_000)).toBe("145.8 MHz");
    expect(formatMHz(437_812_345)).toBe("437.812 MHz");
    expect(formatMHz(0)).toBe("");
  });
});
