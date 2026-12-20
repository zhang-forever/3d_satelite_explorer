// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useRendezvousScan } from "@/hooks/useOrbitAnalysis";
import type { IndexedRecord } from "@/lib/explorer-types";
import type { OmmRecord } from "@/lib/orbit";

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
