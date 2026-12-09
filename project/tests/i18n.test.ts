import { describe, expect, it } from "vitest";
import { copy } from "@/lib/i18n";

describe("i18n", () => {
  it("keeps the zh and en key sets identical", () => {
    expect(Object.keys(copy.zh).sort()).toEqual(Object.keys(copy.en).sort());
  });

  it("covers every string the analysis panels ask for", () => {
    const required: Array<keyof typeof copy.zh> = [
      "colorMode", "colorByGroup", "colorByClass", "colorByAltitude", "colorByShadow",
      "regimeLeo", "regimeMeo", "regimeGeo", "regimeHeo",
      "sunlit", "eclipsed", "orbitSunlit", "orbitEclipsed", "secondaryOrbit",
      "orbitalElements", "regime", "apogee", "perigee", "inclination", "eccentricity",
      "raan", "argOfPericenter", "meanAnomaly", "bstar",
      "jumpToTca", "compareOrbit", "clearCompare"
    ];
    for (const key of required) {
      expect(copy.zh[key]).toBeTruthy();
      expect(copy.en[key]).toBeTruthy();
    }
  });
});
