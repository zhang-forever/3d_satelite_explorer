// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useRendezvousScan } from "@/hooks/useOrbitAnalysis";
import type { IndexedRecord } from "@/lib/explorer-types";
import { scanRendezvous, type OmmRecord } from "@/lib/orbit";

const record: OmmRecord = {
  OBJECT_NAME: "TEST PRIMARY",
  OBJECT_ID: "1998-067A",
  NORAD_CAT_ID: 25544,
  EPOCH: "2026-04-28T04:47:58.358400",
  MEAN_MOTION: 15.49001185,
  ECCENTRICITY: 0.0000001,
  INCLINATION: 51.632,
  RA_OF_ASC_NODE: 187.5201,
  ARG_OF_PERICENTER: 0,
  MEAN_ANOMALY: 313.492,
  BSTAR: 0,
  MEAN_MOTION_DOT: 0,
  MEAN_MOTION_DDOT: 0
};

class MockWorker {
  static instances: MockWorker[] = [];
  messages: Array<Record<string, unknown>> = [];
  terminated = false;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  constructor() {
    MockWorker.instances.push(this);
  }
  postMessage(message: Record<string, unknown>) {
    this.messages.push(message);
  }
  terminate() {
    this.terminated = true;
  }
}

const indexedRecords: IndexedRecord[] = [
  {
    groupId: "active",
    record,
    catalog: {
      id: "active",
      label: { zh: "活跃物体", en: "Active" },
      description: { zh: "", en: "" },
      queryKey: "GROUP",
      queryValue: "active",
      kind: "core",
      color: "#22d3ee"
    }
  }
];

const recordsVersionRef = { current: 3 };
const sceneTimeRef = { current: new Date("2026-04-28T05:00:00Z") };

afterEach(() => {
  vi.unstubAllGlobals();
  MockWorker.instances = [];
});

describe("useRendezvousScan class filter", () => {
  it("restarts the worker scan with secondaryTypes when the class filter changes", async () => {
    vi.stubGlobal("Worker", MockWorker);
    const { result } = renderHook(() =>
      useRendezvousScan({
        indexedRecords,
        selectedRecord: indexedRecords[0],
        visible: true,
        workerNonce: 0,
        recordsVersionRef,
        sceneTimeRef
      })
    );

    const first = MockWorker.instances[0];
    const firstScan = first.messages.find((message) => message.type === "scanRendezvous")!;
    expect((firstScan.options as { secondaryTypes?: string[] }).secondaryTypes).toBeUndefined();

    act(() => result.current.setRendezvousTypeFilter("debris"));
    await waitFor(() => expect(MockWorker.instances.length).toBe(2));
    expect(first.terminated).toBe(true);
    const second = MockWorker.instances[1];
    const secondScan = second.messages.find((message) => message.type === "scanRendezvous")!;
    expect((secondScan.options as { secondaryTypes?: string[] }).secondaryTypes).toEqual(["debris"]);
    expect(result.current.rendezvousTypeFilter).toBe("debris");

    act(() => result.current.setRendezvousTypeFilter("all"));
    await waitFor(() => expect(MockWorker.instances.length).toBe(3));
    const thirdScan = MockWorker.instances[2].messages.find(
      (message) => message.type === "scanRendezvous"
    )!;
    expect((thirdScan.options as { secondaryTypes?: string[] }).secondaryTypes).toBeUndefined();
  });
});

const primary: OmmRecord = {
  OBJECT_NAME: "TEST PRIMARY",
  OBJECT_ID: "1998-067A",
  NORAD_CAT_ID: 25544,
  EPOCH: "2026-04-28T04:47:58.358400",
  MEAN_MOTION: 15.49001185,
  ECCENTRICITY: 0.0000001,
  INCLINATION: 51.632,
  RA_OF_ASC_NODE: 187.5201,
  ARG_OF_PERICENTER: 0,
  MEAN_ANOMALY: 313.492,
  BSTAR: 0,
  MEAN_MOTION_DOT: 0,
  MEAN_MOTION_DDOT: 0
};

const crossing: OmmRecord = {
  ...primary,
  OBJECT_NAME: "CROSSING OBJECT",
  NORAD_CAT_ID: 99999,
  RA_OF_ASC_NODE: 7.5201,
  MEAN_ANOMALY: 133.29437587667064
};

const start = new Date("2026-04-28T04:57:30.000Z");
const options = {
  windowHours: 5 / 60,
  stepMinutes: 5,
  hitMaxDistanceKm: 20
};

describe("rendezvous class filter", () => {
  it("tags hits with the secondary object's class", () => {
    const hits = scanRendezvous(primary, [{ groupId: "test", record: crossing }], start, options);
    expect(hits).toHaveLength(1);
    expect(hits[0].objectType).toBe("payload");
  });

  it("skips secondaries of other classes without running the sweep", () => {
    const payloadOnly = scanRendezvous(
      primary,
      [{ groupId: "test", record: crossing }],
      start,
      { ...options, secondaryTypes: ["payload"] }
    );
    const debrisOnly = scanRendezvous(
      primary,
      [{ groupId: "test", record: crossing }],
      start,
      { ...options, secondaryTypes: ["debris"] }
    );
    expect(payloadOnly).toHaveLength(1);
    expect(debrisOnly).toEqual([]);
  });

  it("filters by the name-derived class of the secondary", () => {
    const debris = { ...crossing, OBJECT_NAME: "CROSSING DEBRIS" };
    const hit = scanRendezvous(
      primary,
      [{ groupId: "test", record: debris }],
      start,
      { ...options, secondaryTypes: ["debris"] }
    );
    expect(hit).toHaveLength(1);
    expect(hit[0].objectType).toBe("debris");
    expect(
      scanRendezvous(primary, [{ groupId: "test", record: debris }], start, {
        ...options,
        secondaryTypes: ["payload"]
      })
    ).toEqual([]);
  });
});
