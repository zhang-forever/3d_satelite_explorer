import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SATCAT = {
  "25544": { owner: "ISS", launch: "1998-11-20", site: "TYMSC", rcs: 399.05, status: "+", type: "PAY" },
  "43017": { owner: "US", launch: "2017-11-18", site: "AFWTR", status: "+", type: "PAY" }
};

const TRANSMITTERS = {
  "25544": [{ mode: "FM", downlinkHz: 145800000, uplinkHz: 437800000, description: "Voice" }],
  "43017": [{ mode: "FM", downlinkHz: 145975000, uplinkHz: 435250000 }]
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("enrichment data loaders", () => {
  it("loads satcat and transmitter indexes and exposes lookup helpers", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/data/satcat.json") return jsonResponse(SATCAT);
      if (url === "/data/transmitters.json") return jsonResponse(TRANSMITTERS);
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { getSatcatEntry, getTransmitters, loadSatcatIndex, loadTransmittersIndex } =
      await import("@/lib/enrichment");
    const satcat = await loadSatcatIndex();
    expect(satcat.size).toBe(2);
    expect(satcat.get("25544")).toEqual(SATCAT["25544"]);
    expect(getSatcatEntry(satcat, 43017)).toEqual(SATCAT["43017"]);
    expect(getSatcatEntry(satcat, "99999")).toBeUndefined();

    const transmitters = await loadTransmittersIndex();
    expect(getTransmitters(transmitters, 25544)).toEqual(TRANSMITTERS["25544"]);
    expect(transmitters.get("43017")).toEqual(TRANSMITTERS["43017"]);
    expect(getTransmitters(transmitters, "99999")).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("shares one in-flight request and caches results across calls", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      return String(input) === "/data/satcat.json" ? jsonResponse(SATCAT) : jsonResponse(TRANSMITTERS);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { loadSatcatIndex, loadTransmittersIndex } = await import("@/lib/enrichment");
    const satcatMaps = await Promise.all([loadSatcatIndex(), loadSatcatIndex(), loadSatcatIndex()]);
    expect(new Set(satcatMaps).size).toBe(1);
    expect(await loadSatcatIndex()).toBe(satcatMaps[0]);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const transmitterMaps = await Promise.all([loadTransmittersIndex(), loadTransmittersIndex()]);
    expect(transmitterMaps[0]).toBe(transmitterMaps[1]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("fails soft with empty maps and warns once when requests fail or are invalid", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      return String(input) === "/data/satcat.json"
        ? jsonResponse({ error: "boom" }, 500)
        : new Response("{not json", { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const { loadSatcatIndex, loadTransmittersIndex } = await import("@/lib/enrichment");
    expect((await loadSatcatIndex()).size).toBe(0);
    expect((await loadTransmittersIndex()).size).toBe(0);
    expect((await loadSatcatIndex()).size).toBe(0);
    expect((await loadTransmittersIndex()).size).toBe(0);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("fails soft when fetch rejects or the top-level payload is not an object", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));

    const { loadSatcatIndex, loadTransmittersIndex } = await import("@/lib/enrichment");
    expect((await loadSatcatIndex()).size).toBe(0);
    expect((await loadTransmittersIndex()).size).toBe(0);
    expect(warn).toHaveBeenCalledTimes(2);

    vi.resetModules();
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse([1, 2, 3])));
    const second = await import("@/lib/enrichment");
    expect((await second.loadSatcatIndex()).size).toBe(0);
    expect((await second.loadTransmittersIndex()).size).toBe(0);
  });

  it("ignores malformed entries and invalid keys while keeping valid data", async () => {
    const satcatPayload = {
      "25544": { owner: "ISS", type: "PAY", extra: "ignored" },
      "1": "not-an-object",
      "2": { rcs: "heavy" },
      "3": {},
      "4": { owner: "" },
      "5": { rcs: 12.5, decay: "2025-01-02" },
      abc: { owner: "US" }
    };
    const transmittersPayload = {
      "25544": [
        { mode: "FM", downlinkHz: 145800000, uplinkHz: 437800000, description: "Voice" },
        { mode: "FM", downlinkHz: 145800000, uplinkHz: 437800000, description: "Voice" },
        { mode: "FM" },
        { downlinkHz: 0 },
        { downlinkHz: "145.8" },
        { uplinkHz: 145900000, mode: "CW" },
        "bad"
      ],
      "43017": [],
      "99999": { mode: "FM" },
      abc: [{ downlinkHz: 1 }]
    };
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      return String(input) === "/data/satcat.json"
        ? jsonResponse(satcatPayload)
        : jsonResponse(transmittersPayload);
    }));

    const { loadSatcatIndex, loadTransmittersIndex } = await import("@/lib/enrichment");
    const satcat = await loadSatcatIndex();
    expect(Object.fromEntries(satcat)).toEqual({
      "5": { rcs: 12.5, decay: "2025-01-02" },
      "25544": { owner: "ISS", type: "PAY" }
    });

    const transmitters = await loadTransmittersIndex();
    expect(Object.keys(Object.fromEntries(transmitters))).toEqual(["25544"]);
    expect(transmitters.get("25544")).toEqual([
      { mode: "FM", downlinkHz: 145800000, uplinkHz: 437800000, description: "Voice" },
      { mode: "CW", uplinkHz: 145900000 }
    ]);
  });

  it("prefixes asset URLs with the configured base path", async () => {
    vi.stubEnv("NEXT_PUBLIC_BASE_PATH", "/orbital-field");
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/orbital-field/data/satcat.json") return jsonResponse(SATCAT);
      throw new Error(`Unexpected fetch: ${String(input)}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { loadSatcatIndex } = await import("@/lib/enrichment");
    await loadSatcatIndex();
    expect(fetchMock).toHaveBeenCalledWith("/orbital-field/data/satcat.json");
  });
});
