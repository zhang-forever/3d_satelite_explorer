import { describe, expect, it } from "vitest";

import { SceneStore } from "@/lib/sceneStore";
import type { RecordMeta } from "@/lib/explorer-types";

function meta(id: string, name: string, noradId: string, objectId: string | null): RecordMeta {
  return {
    id,
    name,
    objectId,
    noradId,
    epoch: "2026-09-30T00:00:00Z",
    objectType: "payload",
    groupId: "active",
    regime: "LEO",
    inclinationDeg: 51.6,
    isSso: false,
    launchYear: null
  };
}

const rows = [
  meta("1", "SWISS CUBE", "10001", "2020-001A"),
  meta("2", "MISSILE TRACKER", "10002", null),
  meta("3", "ISS (ZARYA)", "25544", "1998-067A"),
  meta("4", "PROJECT ISS RELAY", "25545", "1998-067B"),
  meta("5", "KISS SAT", "10005", null),
  meta("6", "25544 RELAY", "10006", "2024-001A"),
  meta("7", "STARLINK-1007", "44713", "2019-029F")
];

function loadedStore() {
  const store = new SceneStore();
  store.setCatalogRecords(rows);
  store.applyWorkerSnapshot({
    requestId: 1,
    version: 1,
    atMs: 1_000,
    scene: new Float32Array(rows.length * 3),
    ecf: new Float32Array(rows.length * 3),
    geo: new Float32Array(rows.length * 3).map((_, index) => (index % 3 === 2 ? 420 : 0)),
    speed: new Float32Array(rows.length).fill(7.6),
    flags: new Uint8Array(rows.length).fill(1)
  });
  return store;
}

describe("ranked search", () => {
  it("orders exact ids, name prefixes, word starts and substrings", () => {
    const store = loadedStore();
    const hits = store.getSearchResults(40, "iss").map((object) => object.name);
    expect(hits).toEqual([
      "ISS (ZARYA)", // name prefix
      "PROJECT ISS RELAY", // word start
      "SWISS CUBE", // substring, earliest record breaks ties
      "MISSILE TRACKER",
      "KISS SAT"
    ]);
  });

  it("puts an exact NORAD match ahead of names containing the digits", () => {
    const store = loadedStore();
    const hits = store.getSearchResults(40, "25544").map((object) => object.name);
    expect(hits[0]).toBe("ISS (ZARYA)");
    expect(hits).toContain("25544 RELAY");
  });

  it("matches international designators and honors the limit", () => {
    const store = loadedStore();
    const designator = store.getSearchResults(10, "1998-067").map((object) => object.noradId);
    expect(designator).toEqual(["25544", "25545"]);
    expect(store.getSearchResults(2, "iss")).toHaveLength(2);
    expect(store.getSearchResults(10, "  ")).toEqual([]);
  });

  it("uses the supplied query before the filter effect has updated the store", () => {
    const store = loadedStore();
    expect(store.getSearchResults(10, "starlink").map((object) => object.objectId)).toEqual([
      "2019-029F"
    ]);
  });
});
