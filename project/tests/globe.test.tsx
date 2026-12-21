// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import GlobeScene from "@/components/GlobeScene";
import { ATMOSPHERE_FRAGMENT, createGlobeEnvironment } from "@/components/globe/environment";
import {
  ALTITUDE_REGIME_COLORS,
  SHADOW_MODE_COLORS,
  approxCircularPeriodMinutes,
  colorFor,
  colorRgbFor,
  createGlowLayer,
  ensureGlowCapacity,
  shadowDim
} from "@/components/globe/glow";
import { createGroup, ensureCapacity, extrapolationSeconds } from "@/components/globe/instancing";
import {
  MODEL_ASSETS,
  MODEL_KEYS,
  createSatelliteModels,
  resolveModelKey
} from "@/components/globe/models";
import { ensureLineCapacity } from "@/components/globe/overlays";
import { OBJECT_CLASS_COLORS, sunDirectionScene, type PropagatedObject } from "@/lib/orbit";
import { SceneStore } from "@/lib/sceneStore";
import type { RecordMeta } from "@/lib/explorer-types";

const state = vi.hoisted(() => ({
  render: vi.fn(),
  dispose: vi.fn(),
  controls: [] as Array<{ autoRotate: boolean; update: ReturnType<typeof vi.fn> }>,
  loader: {
    skipNight: false,
    loaded: [] as Array<{ url: string; texture: unknown }>
  }
}));

vi.mock("three", async (importOriginal) => {
  const actual = await importOriginal<typeof import("three")>();
  return {
    ...actual,
    WebGLRenderer: class {
      domElement = document.createElement("canvas");
      setPixelRatio() {}
      setSize() {}
      render = state.render;
      dispose = state.dispose;
    },
    TextureLoader: class {
      load(url: string, onLoad?: (texture: THREE.Texture) => void) {
        const texture = new actual.Texture();
        state.loader.loaded.push({ url, texture });
        if (!(state.loader.skipNight && url.includes("earth_night_2048"))) {
          onLoad?.(texture);
        }
        return texture;
      }
    }
  };
});
vi.mock("three/examples/jsm/controls/OrbitControls.js", async () => {
  const actual = await import("three");
  return {
    OrbitControls: class {
      target = new actual.Vector3();
      minDistance = 1.55;
      maxDistance = 14;
      autoRotate = false;
      autoRotateSpeed = 0;
      enableDamping = true;
      dampingFactor = 0;
      camera: { lookAt: (x: number, y: number, z: number) => void };
      update = vi.fn(() => {
        this.camera.lookAt(this.target.x, this.target.y, this.target.z);
      });
      constructor(camera: { lookAt: (x: number, y: number, z: number) => void }) {
        this.camera = camera;
        camera.lookAt(0, 0, 0);
        state.controls.push(this);
      }
      dispose() {}
    }
  };
});

function satellite(overrides: Partial<PropagatedObject> = {}): PropagatedObject {
  return {
    id: "25544",
    name: "TEST SATELLITE",
    objectId: "1998-067A",
    noradId: "25544",
    epoch: "2026-09-30T00:00:00Z",
    latitude: 0,
    longitude: 0,
    altitudeKm: 420,
    speedKmS: 7.6,
    positionKm: { x: 7000, y: 0, z: 0 },
    scene: { x: 1.1, y: 0, z: 0 },
    error: null,
    objectType: "payload",
    groupId: "active",
    inShadow: false,
    ...overrides
  };
}

/** Camera position the scene uses for the opening shot, in world space. */
function openingCameraPosition(sceneTime: Date) {
  const sun = sunDirectionScene(sceneTime);
  const azimuth = Math.atan2(sun.z, sun.x) + 1.28;
  const elevation = 0.36;
  const distance = 3.8;
  return new THREE.Vector3(
    Math.cos(azimuth) * Math.cos(elevation) * distance,
    Math.sin(elevation) * distance,
    Math.sin(azimuth) * Math.cos(elevation) * distance
  );
}

describe("globe live selection and resource cleanup", () => {
  let frameCallback: FrameRequestCallback;
  beforeEach(() => {
    state.render.mockClear();
    state.dispose.mockClear();
    vi.stubGlobal("requestAnimationFrame", vi.fn((callback: FrameRequestCallback) => {
      frameCallback = callback;
      return 1;
    }));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      beginPath() {}, arc() {}, stroke() {}
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue({
      left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0,
      toJSON: () => ({})
    } as DOMRect);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function currentScene() {
    act(() => frameCallback(0));
    return state.render.mock.calls.at(-1)![0] as THREE.Scene;
  }

  function instanceScale(mesh: THREE.InstancedMesh, index = 0) {
    return (mesh.instanceMatrix.array as Float32Array)[index * 16];
  }

  it("moves the selection ring when a pooled satellite object changes in place", () => {
    const object = satellite();
    const props = { selectedId: object.id, track: [], onSelect: vi.fn(), sceneTime: new Date() };
    const view = render(<GlobeScene {...props} objects={[object]} />);
    const scene = currentScene();
    const ring = scene.children.find((child) => child instanceof THREE.Sprite)! as THREE.Sprite;
    expect(ring.position.x).toBe(1.1);
    object.scene.x = 0.5;
    object.scene.y = 1;
    view.rerender(<GlobeScene {...props} objects={[object]} />);
    expect(ring.position.x).toBe(0.5);
    expect(ring.position.y).toBe(1);
  });

  it("moves the coverage footprint when the same satellite changes latitude", () => {
    const object = satellite();
    const props = { selectedId: object.id, track: [], onSelect: vi.fn(), sceneTime: new Date() };
    const view = render(<GlobeScene {...props} objects={[object]} />);
    const scene = currentScene();
    const footprint = scene.children.find((child) => child instanceof THREE.LineLoop &&
      child.geometry.getAttribute("position").count === 97)! as THREE.LineLoop;
    const before = Array.from(footprint.geometry.getAttribute("position").array);
    object.latitude = 45;
    view.rerender(<GlobeScene {...props} objects={[object]} />);
    expect(Array.from(footprint.geometry.getAttribute("position").array)).not.toEqual(before);
  });

  it("preserves the indexed payload primitives' triangle counts when merging", () => {
    render(<GlobeScene objects={[]} selectedId={null} track={[]} onSelect={vi.fn()} sceneTime={new Date()} />);
    const scene = currentScene();
    const payload = scene.children.find((child) => child instanceof THREE.InstancedMesh)! as THREE.InstancedMesh;
    // Three boxes (12 triangles each), a cone (12), and a cylinder (16).
    expect(payload.geometry.getAttribute("position").count / 3).toBe(64);
  });

  it("keeps the instanced material white so instance colors survive", () => {
    render(<GlobeScene objects={[]} selectedId={null} track={[]} onSelect={vi.fn()} sceneTime={new Date()} />);
    const scene = currentScene();
    const payload = scene.children.find((child) => child instanceof THREE.InstancedMesh)! as THREE.InstancedMesh;
    expect((payload.material as THREE.MeshBasicMaterial).color.getHex()).toBe(0xffffff);
    // Per-instance motion endpoints are allocated alongside the instance matrix.
    expect(payload.geometry.getAttribute("aVelA")).toBeDefined();
    expect(payload.geometry.getAttribute("aPosB")).toBeDefined();
    expect(payload.geometry.getAttribute("aVelB")).toBeDefined();
  });

  it("disposes the previous instance geometry when the buffer grows", () => {
    const props = { selectedId: null, track: [], onSelect: vi.fn(), sceneTime: new Date() };
    const view = render(<GlobeScene {...props} objects={[satellite()]} />);
    const scene = currentScene();
    const initial = scene.children.find(
      (child) => child instanceof THREE.InstancedMesh
    )! as THREE.InstancedMesh;
    const disposed = vi.fn();
    initial.geometry.addEventListener("dispose", disposed);

    const objects = Array.from({ length: 1100 }, (_, index) => ({
      ...satellite(),
      id: String(index)
    }));
    view.rerender(<GlobeScene {...props} objects={objects} />);

    expect(disposed).toHaveBeenCalledOnce();
  });

  it("disposes the grown instance buffer and scene textures when unmounted", () => {
    const objects = Array.from({ length: 1100 }, (_, index) => ({ ...satellite(), id: String(index) }));
    const view = render(<GlobeScene objects={objects} selectedId={null} track={[]} onSelect={vi.fn()} sceneTime={new Date()} />);
    const scene = currentScene();
    const instance = scene.children.find((child) => child instanceof THREE.InstancedMesh && child.count === 1100)! as THREE.InstancedMesh;
    const disposeInstance = vi.fn();
    instance.addEventListener("dispose", disposeInstance);
    const earth = scene.children.find((child) => child instanceof THREE.Mesh &&
      child.material instanceof THREE.MeshPhongMaterial && child.material.normalMap)! as THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhongMaterial>;
    const disposeTexture = vi.fn();
    earth.material.map!.addEventListener("dispose", disposeTexture);
    view.unmount();
    expect(disposeInstance).toHaveBeenCalledOnce();
    expect(disposeTexture).toHaveBeenCalledOnce();
    expect(state.dispose).toHaveBeenCalledOnce();
  });

  it("restores the amber selection glow when leaving the chase view", () => {
    const sceneTime = new Date("2026-10-05T12:00:00Z");
    const cameraPosition = openingCameraPosition(sceneTime);
    const chased = satellite({
      scene: cameraPosition.clone().normalize().multiplyScalar(1.2)
    });
    const view = render(
      <GlobeScene
        objects={[chased]}
        selectedId={chased.id}
        track={[chased]}
        onSelect={vi.fn()}
        sceneTime={sceneTime}
      />
    );
    currentScene();
    const canvas = view.container.querySelector("canvas")!;
    act(() => {
      canvas.dispatchEvent(new MouseEvent("pointerdown", { clientX: 400, clientY: 300 }));
      canvas.dispatchEvent(new MouseEvent("pointerup", { clientX: 400, clientY: 300 }));
    });

    const scene = currentScene();
    const glow = scene.children.find(
      (child) => child instanceof THREE.Points && child.material instanceof THREE.ShaderMaterial
    )! as THREE.Points;
    const colors = glow.geometry.getAttribute("color").array as Float32Array;
    // The followed body's dot is hidden while its detailed model is on screen.
    expect(colors[0] + colors[1] + colors[2]).toBe(0);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });

    const amber = new THREE.Color("#fbbf24");
    expect(colors[0]).toBeCloseTo(amber.r, 5);
    expect(colors[1]).toBeCloseTo(amber.g, 5);
    expect(colors[2]).toBeCloseTo(amber.b, 5);
  });

  it("packs the store's visible records into the GPU buffers", () => {
    const store = new SceneStore();
    const meta: RecordMeta[] = [1, 2].map((index) => ({
      id: String(index),
      name: `TEST ${index}`,
      objectId: null,
      noradId: String(index),
      epoch: "2026-09-30T00:00:00Z",
      objectType: "payload",
      groupId: "active",
      regime: "LEO",
      inclinationDeg: 51.6,
      isSso: false,
      launchYear: null
    }));
    store.setCatalogRecords(meta);
    render(
      <GlobeScene store={store} selectedId={null} track={[]} onSelect={vi.fn()} sceneTime={new Date()} />
    );
    // No worker reply yet: every record is invalid, so nothing is drawn.
    let scene = currentScene();
    let mesh = scene.children.find((child) => child instanceof THREE.InstancedMesh)! as THREE.InstancedMesh;
    expect(mesh.count).toBe(0);

    act(() =>
      store.applyWorkerSnapshot({
        requestId: 1,
        version: 1,
        atMs: 1_000,
        scene: new Float32Array([1.1, 0, 0, 0, 1.2, 0]),
        ecf: new Float32Array(6),
        geo: new Float32Array([0, 0, 420, 0, 0, 430]),
        speed: new Float32Array([7.6, 7.6]),
        flags: new Uint8Array([1, 1])
      })
    );

    scene = currentScene();
    mesh = scene.children.find((child) => child instanceof THREE.InstancedMesh)! as THREE.InstancedMesh;
    expect(mesh.count).toBe(2);
    const matrix = mesh.instanceMatrix.array as Float32Array;
    // Endpoint A is the instance translation; both replies collapsed to B here.
    expect(matrix[12]).toBeCloseTo(1.1);
    expect(matrix[16 + 13]).toBeCloseTo(1.2);
  });

  it("grows the glow buffers past the initial capacity in live store mode", () => {
    // More visible records than the 1,024-slot initial allocation: the glow
    // layer (and the GPU pick ids that share its geometry) must grow with the
    // instanced meshes instead of silently dropping every dot past slot 1,024.
    const store = new SceneStore();
    const count = 1100;
    store.setCatalogRecords(Array.from({ length: count }, (_, index) => ({
      id: String(index),
      name: `TEST ${index}`,
      objectId: null,
      noradId: String(index),
      epoch: "2026-09-30T00:00:00Z",
      objectType: "payload",
      groupId: "active",
      regime: "LEO",
      inclinationDeg: 51.6,
      isSso: false,
      launchYear: null
    })));
    render(
      <GlobeScene store={store} selectedId={null} track={[]} onSelect={vi.fn()} sceneTime={new Date()} />
    );
    currentScene();

    const geo = new Float32Array(count * 3);
    for (let index = 0; index < count; index += 1) geo[index * 3 + 2] = 420;
    act(() =>
      store.applyWorkerSnapshot({
        requestId: 1,
        version: 1,
        atMs: 1_000,
        scene: new Float32Array(count * 3),
        ecf: new Float32Array(count * 3),
        geo,
        speed: new Float32Array(count),
        flags: new Uint8Array(count).fill(1)
      })
    );

    const scene = currentScene();
    const glow = scene.children.find(
      (child) => child instanceof THREE.Points && child.material instanceof THREE.ShaderMaterial
    )! as THREE.Points;
    expect(glow.geometry.getAttribute("position").count).toBeGreaterThanOrEqual(count);
    // The layer's own geometry is the one attached to the Points object.
    expect(glow.geometry.drawRange.count).toBe(count);
  });

  it("patches only the changed instances when the selection moves", () => {
    const objects = [
      satellite({ id: "a" }),
      satellite({ id: "b" }),
      satellite({ id: "c" })
    ];
    const props = { objects, track: [], onSelect: vi.fn(), sceneTime: new Date() };
    const view = render(<GlobeScene {...props} selectedId={null} />);
    currentScene();

    const setColorAt = vi.spyOn(THREE.InstancedMesh.prototype, "setColorAt");
    setColorAt.mockClear();
    // Same `objects` reference: the 16k placement pass must not run.
    view.rerender(<GlobeScene {...props} selectedId="b" />);
    expect(setColorAt.mock.calls.length).toBeLessThanOrEqual(2);
    setColorAt.mockRestore();
  });

  it("skips the instanced mesh layer at overview zoom and shows it up close", () => {
    render(
      <GlobeScene
        objects={[satellite()]}
        selectedId={null}
        track={[]}
        onSelect={vi.fn()}
        sceneTime={new Date("2026-10-05T12:00:00Z")}
      />
    );
    let scene = currentScene();
    const mesh = scene.children.find((child) => child instanceof THREE.InstancedMesh)! as THREE.InstancedMesh;
    // Opening camera sits at 3.8 Earth radii: only the additive glow layer is drawn.
    expect(mesh.visible).toBe(false);

    const camera = state.render.mock.calls.at(-1)![1] as THREE.PerspectiveCamera;
    // Search-focus distance (~2.6) still hides them; true close range shows them.
    camera.position.set(0, 0, 2.5);
    scene = currentScene();
    expect(mesh.visible).toBe(false);
    camera.position.set(0, 0, 1.8);
    scene = currentScene();
    expect(mesh.visible).toBe(true);
  });

  it("computes the fast RGB path identically to colorFor for discrete modes", () => {
    const object = satellite({ altitudeKm: 20_000, objectType: "debris", groupId: "stations" });
    const out = { r: 0, g: 0, b: 0 };
    for (const mode of ["group", "class", "altitude"] as const) {
      const expected = new THREE.Color(colorFor(object, mode));
      colorRgbFor(object, mode, out);
      expect(out.r).toBeCloseTo(expected.r, 6);
      expect(out.g).toBeCloseTo(expected.g, 6);
      expect(out.b).toBeCloseTo(expected.b, 6);
    }
    const shadow = new THREE.Color(colorFor({ ...object, inShadow: false }, "shadow"));
    colorRgbFor({ ...object, inShadow: false }, "shadow", out);
    expect(out.r).toBeCloseTo(shadow.r, 6);
    expect(out.g).toBeCloseTo(shadow.g, 6);
    expect(out.b).toBeCloseTo(shadow.b, 6);
  });

  it("paints orbit track vertices amber when sunlit and blue in eclipse", () => {
    const sunlit = satellite({ id: "a", inShadow: false });
    const eclipsed = satellite({ id: "b", inShadow: true, scene: { x: 1.2, y: 0.1, z: 0 } });
    render(
      <GlobeScene
        objects={[sunlit, eclipsed]}
        selectedId={null}
        track={[sunlit, eclipsed]}
        onSelect={vi.fn()}
        sceneTime={new Date()}
      />
    );
    const scene = currentScene();
    const trackLine = scene.children.find(
      (child) => child instanceof THREE.Line && (child.material as THREE.LineBasicMaterial).vertexColors
    )! as THREE.Line;
    const colors = trackLine.geometry.getAttribute("color").array as Float32Array;
    const amber = new THREE.Color("#fbbf24");
    const eclipseBlue = new THREE.Color("#60a5fa");
    expect(colors[0]).toBeCloseTo(amber.r, 5);
    expect(colors[1]).toBeCloseTo(amber.g, 5);
    expect(colors[2]).toBeCloseTo(amber.b, 5);
    expect(colors[3]).toBeCloseTo(eclipseBlue.r, 5);
    expect(colors[4]).toBeCloseTo(eclipseBlue.g, 5);
    expect(colors[5]).toBeCloseTo(eclipseBlue.b, 5);
    expect(trackLine.geometry.drawRange.count).toBe(2);
    expect(trackLine.visible).toBe(true);
  });

  it("shows a secondary comparison track only when it has samples", () => {
    const primary = satellite({ id: "a" });
    const partner = satellite({ id: "b", scene: { x: 1.2, y: 0.1, z: 0 } });
    const view = render(
      <GlobeScene
        objects={[primary, partner]}
        selectedId={null}
        track={[primary]}
        secondaryTrack={undefined}
        onSelect={vi.fn()}
        sceneTime={new Date()}
      />
    );
    const scene = currentScene();
    const secondary = scene.children.find(
      (child) =>
        child instanceof THREE.Line &&
        (child.material as THREE.LineBasicMaterial).color.getHex() ===
          new THREE.Color("#f472b6").getHex()
    ) as THREE.Line;
    expect(secondary.visible).toBe(false);

    view.rerender(
      <GlobeScene
        objects={[primary, partner]}
        selectedId={null}
        track={[primary]}
        secondaryTrack={[primary, partner]}
        onSelect={vi.fn()}
        sceneTime={new Date()}
      />
    );
    expect(secondary.visible).toBe(true);
  });

  it("hides the chased object's primitive and restores it on exit", () => {
    const sceneTime = new Date("2026-10-05T12:00:00Z");
    // Put the satellite on the opening camera's view axis so it projects onto
    // the canvas centre and the click picks it.
    const cameraPosition = openingCameraPosition(sceneTime);
    const chased = satellite({
      scene: cameraPosition.clone().normalize().multiplyScalar(1.2)
    });
    const partner = satellite({ id: "partner", scene: { x: 0, y: 1.2, z: 0 } });
    const objects = [chased, partner];
    const track = [chased, partner];
    const view = render(
      <GlobeScene
        objects={objects}
        selectedId={chased.id}
        track={track}
        onSelect={vi.fn()}
        sceneTime={sceneTime}
      />
    );
    currentScene();

    const canvas = view.container.querySelector("canvas")!;
    act(() => {
      canvas.dispatchEvent(new MouseEvent("pointerdown", { clientX: 400, clientY: 300 }));
      canvas.dispatchEvent(new MouseEvent("pointerup", { clientX: 400, clientY: 300 }));
    });

    let scene = currentScene();
    const mesh = scene.children.find(
      (child) => child instanceof THREE.InstancedMesh
    )! as THREE.InstancedMesh;
    expect(mesh.count).toBe(2);
    expect(instanceScale(mesh, 0)).toBe(0);

    // A 5-second orbit refresh must not pop the globe overlays back on.
    view.rerender(
      <GlobeScene
        objects={[...objects]}
        selectedId={chased.id}
        track={[...track]}
        onSelect={vi.fn()}
        sceneTime={sceneTime}
      />
    );
    scene = currentScene();
    const trackLine = scene.children.find(
      (child) => child instanceof THREE.Line && (child.material as THREE.LineBasicMaterial).vertexColors
    )! as THREE.Line;
    expect(trackLine.visible).toBe(false);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    scene = currentScene();
    expect(instanceScale(mesh, 0)).toBe(1);
    expect(trackLine.visible).toBe(true);
  });
});

describe("Earth-fixed scene", () => {
  let frames: Map<number, FrameRequestCallback>;
  let nextFrame: number;

  beforeEach(() => {
    frames = new Map();
    nextFrame = 0;
    state.render.mockClear();
    state.controls.length = 0;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.set(++nextFrame, callback);
      return nextFrame;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      beginPath() {}, arc() {}, stroke() {}
    } as unknown as CanvasRenderingContext2D);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function advanceFrames(count: number) {
    act(() => {
      for (let i = 0; i < count; i += 1) {
        const pending = [...frames.values()];
        frames.clear();
        pending.forEach((callback) => callback(i * 1000 / 60));
      }
    });
  }

  it("keeps geography aligned with the observer across frames, time jumps and camera rotation", () => {
    const props = {
      objects: [], selectedId: null, track: [], onSelect: vi.fn(),
      observer: { latitudeDeg: 40, longitudeDeg: 116.4 },
      sceneTime: new Date("2026-10-05T12:00:00Z"), autoRotate: false
    };
    const view = render(<GlobeScene {...props} />);
    advanceFrames(1);
    const scene = state.render.mock.calls[0][0] as THREE.Scene;
    const earth = scene.children.find((child) => child instanceof THREE.Mesh &&
      child.geometry instanceof THREE.SphereGeometry && child.geometry.parameters.radius === 1)!;
    const observer = scene.children.find((child) => child.renderOrder === 2)!;
    const initialRotation = earth.quaternion.clone();
    const initialObserver = observer.position.clone();

    advanceFrames(120);
    expect(earth.quaternion.equals(initialRotation)).toBe(true);
    expect(observer.position.equals(initialObserver)).toBe(true);
    expect(state.controls[0].autoRotate).toBe(false);

    view.rerender(<GlobeScene {...props} autoRotate sceneTime={new Date("2026-10-05T18:00:00Z")} />);
    advanceFrames(120);
    expect(earth.quaternion.equals(initialRotation)).toBe(true);
    expect(observer.position.equals(initialObserver)).toBe(true);
    expect(state.controls[0].autoRotate).toBe(true);
    expect(state.controls[0].update).toHaveBeenCalledTimes(241);
  });
});

function modelObject(overrides: Partial<PropagatedObject> = {}): PropagatedObject {
  return {
    id: "1",
    name: "TEST OBJECT",
    objectId: null,
    noradId: "1",
    epoch: "2026-01-01T00:00:00Z",
    latitude: 0,
    longitude: 0,
    altitudeKm: 500,
    speedKmS: 7.6,
    positionKm: { x: 6378 + 500, y: 0, z: 0 },
    scene: { x: 1.1, y: 0, z: 0 },
    error: null,
    objectType: "payload",
    groupId: "active",
    inShadow: false,
    ...overrides
  };
}

describe("detailed model assets", () => {
  it("registers a procedural fallback group for every lazy GLB model", () => {
    const models = createSatelliteModels();
    for (const key of Object.keys(MODEL_ASSETS)) {
      expect(models[key]).toBeInstanceOf(THREE.Group);
      expect(MODEL_ASSETS[key].url).toMatch(/^models\/[a-z]+\.glb$/);
      expect(MODEL_ASSETS[key].maxSize).toBeGreaterThan(0);
    }
  });
});

describe("resolveModelKey", () => {
  it("keeps Tianhe (48274) on the Chinese station model, not Starlink", () => {
    expect(resolveModelKey(modelObject({ noradId: "48274", name: "TIANHE CORE MODULE" }))).toBe(
      MODEL_KEYS.css
    );
  });

  it("keeps the ISS and CSS on their station models", () => {
    expect(resolveModelKey(modelObject({ noradId: "25544", name: "ISS (ZARYA)" }))).toBe(MODEL_KEYS.iss);
    expect(resolveModelKey(modelObject({ noradId: "90000", name: "CSS (TIANHE)" }))).toBe(MODEL_KEYS.css);
  });

  it("only treats the Starlink name as Starlink", () => {
    expect(resolveModelKey(modelObject({ noradId: "45713", name: "STARLINK-1043" }))).toBe(
      MODEL_KEYS.starlink
    );
  });

  it("routes constellations to their own detailed models", () => {
    expect(resolveModelKey(modelObject({ noradId: "45854", name: "GPS BIIR-2 (PRN 13)" }))).toBe(MODEL_KEYS.gps);
    expect(resolveModelKey(modelObject({ noradId: "45854", name: "ONEWEB-0012" }))).toBe(MODEL_KEYS.oneweb);
    expect(resolveModelKey(modelObject({ noradId: "45854", name: "GALILEO 5" }))).toBe(MODEL_KEYS.galileo);
    expect(resolveModelKey(modelObject({ noradId: "45854", name: "BEIDOU-3 M1" }))).toBe(MODEL_KEYS.beidou);
    expect(resolveModelKey(modelObject({ noradId: "45854", name: "GLONASS-K1" }))).toBe(MODEL_KEYS.glonass);
    expect(resolveModelKey(modelObject({ noradId: "20580", name: "HST" }))).toBe(MODEL_KEYS.hubble);
  });

  it("keeps unrelated payloads generic", () => {
    for (const name of ["PLANET LABS", "NOAA 20 (JPSS-1)"]) {
      expect(resolveModelKey(modelObject({ noradId: "45854", name }))).toBe(MODEL_KEYS.genericPayload);
    }
  });

  it("classifies debris deterministically and rockets explicitly", () => {
    const debris = modelObject({ id: "debris-a", objectType: "debris", noradId: "40000" });
    expect(resolveModelKey(debris)).toBe(resolveModelKey({ ...debris }));
    expect(Object.values(MODEL_KEYS)).toContain(resolveModelKey(debris));
    expect(resolveModelKey(modelObject({ objectType: "rocket" }))).toBe(MODEL_KEYS.rocket);
    expect(resolveModelKey(modelObject({ objectType: "unknown" }))).toBe(MODEL_KEYS.unknown);
  });
});

describe("colorFor", () => {
  it("uses the catalog hue in group mode", () => {
    expect(colorFor(modelObject({ groupId: "stations" })).toLowerCase()).toBe("#fbbf24");
  });

  it("gives the virtual custom catalog its own hue in group mode", () => {
    expect(colorFor(modelObject({ groupId: "custom" }), "group")).toBe("#e879f9");
  });

  it("falls back to the class hue when the catalog is unknown", () => {
    expect(colorFor(modelObject({ groupId: "not-a-catalog" }), "group")).toBe(
      OBJECT_CLASS_COLORS.payload
    );
  });

  it("uses the object class in class mode", () => {
    expect(colorFor(modelObject({ objectType: "debris" }), "class")).toBe(OBJECT_CLASS_COLORS.debris);
  });

  it("classifies altitude bands in altitude mode", () => {
    expect(colorFor(modelObject({ altitudeKm: 420 }), "altitude")).toBe(ALTITUDE_REGIME_COLORS.LEO);
    expect(colorFor(modelObject({ altitudeKm: 2000 }), "altitude")).toBe(ALTITUDE_REGIME_COLORS.LEO);
    expect(colorFor(modelObject({ altitudeKm: 2001 }), "altitude")).toBe(ALTITUDE_REGIME_COLORS.MEO);
    expect(colorFor(modelObject({ altitudeKm: 20200 }), "altitude")).toBe(ALTITUDE_REGIME_COLORS.MEO);
    expect(colorFor(modelObject({ altitudeKm: 33000 }), "altitude")).toBe(ALTITUDE_REGIME_COLORS.GEO);
    expect(colorFor(modelObject({ altitudeKm: 39000 }), "altitude")).toBe(ALTITUDE_REGIME_COLORS.GEO);
    expect(colorFor(modelObject({ altitudeKm: 39001 }), "altitude")).toBe(ALTITUDE_REGIME_COLORS.HEO);
  });

  it("distinguishes sunlit and eclipsed in shadow mode without extra dimming", () => {
    expect(colorFor(modelObject({ inShadow: false }), "shadow")).toBe(SHADOW_MODE_COLORS.sunlit);
    expect(colorFor(modelObject({ inShadow: true }), "shadow")).toBe(SHADOW_MODE_COLORS.eclipsed);
    expect(shadowDim("shadow")).toBe(1);
    expect(shadowDim("group")).toBeLessThan(1);
  });
});

describe("extrapolationSeconds", () => {
  it("is zero while paused", () => {
    expect(extrapolationSeconds(0.5, 0)).toBe(0);
  });

  it("fills real elapsed time at normal speeds", () => {
    expect(extrapolationSeconds(0.4, 1)).toBeCloseTo(0.4, 10);
    expect(extrapolationSeconds(5, 1)).toBeCloseTo(1.25, 10);
  });

  it("caps high playback so LEO chords never overshoot the orbit", () => {
    expect(extrapolationSeconds(1, 60)).toBe(15);
    expect(extrapolationSeconds(1, 600)).toBe(15);
    expect(extrapolationSeconds(-3, 10)).toBe(0);
  });
});

describe("approxCircularPeriodMinutes", () => {
  it("matches a low-Earth orbit and rejects invalid altitudes", () => {
    const iss = approxCircularPeriodMinutes(420);
    expect(iss).toBeGreaterThan(90);
    expect(iss).toBeLessThan(95);
    expect(approxCircularPeriodMinutes(0)).toBe(0);
    expect(approxCircularPeriodMinutes(Number.NaN)).toBe(0);
  });
});

/** A compiled-shader stand-in: the real chunk sources with empty uniform slots. */
function fakeShader() {
  return {
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader: THREE.ShaderLib.phong.vertexShader,
    fragmentShader: THREE.ShaderLib.phong.fragmentShader
  };
}

function nightTexture() {
  return state.loader.loaded.find((entry) => entry.url.includes("earth_night_2048"))
    ?.texture as THREE.Texture;
}

describe("globe night-side city lights", () => {
  beforeEach(() => {
    state.loader.loaded.length = 0;
  });

  afterEach(() => {
    state.loader.skipNight = false;
    vi.restoreAllMocks();
  });

  it("keeps the phong albedo, normal and specular maps while adding the night map", () => {
    const env = createGlobeEnvironment(new Date("2026-10-05T12:00:00Z"));
    expect(env.earthMat).toBeInstanceOf(THREE.MeshPhongMaterial);
    expect(env.earthMat.map).toBeTruthy();
    expect(env.earthMat.normalMap).toBeTruthy();
    expect(env.earthMat.specularMap).toBeTruthy();
    expect(env.textures).toContain(nightTexture());
    // The fallback wash is off once the night texture is available.
    expect(env.earthMat.emissiveIntensity).toBe(0);
    env.dispose();
  });

  it("injects the night map and sun direction into the compiled shader", () => {
    const sceneTime = new Date("2026-10-05T12:00:00Z");
    const env = createGlobeEnvironment(sceneTime);
    const shader = fakeShader();
    (env.earthMat.onBeforeCompile as (shader: unknown, renderer: unknown) => void)(shader, null);

    expect(shader.uniforms.uNightMap.value).toBe(nightTexture());
    expect(shader.uniforms.uHasNightMap.value).toBe(1);
    const sun = sunDirectionScene(sceneTime);
    const uSunDir = shader.uniforms.uSunDir.value as THREE.Vector3;
    expect(uSunDir.x).toBeCloseTo(sun.x, 6);
    expect(uSunDir.y).toBeCloseTo(sun.y, 6);
    expect(uSunDir.z).toBeCloseTo(sun.z, 6);

    expect(shader.fragmentShader).toContain("uniform sampler2D uNightMap");
    expect(shader.fragmentShader).toContain("1.0 - smoothstep(-0.15, 0.1");
    expect(shader.vertexShader).toContain("vNightWorldNormal");

    env.updateSun({ x: 0, y: 0, z: 1 });
    expect(uSunDir.toArray()).toEqual([0, 0, 1]);
    env.dispose();
  });

  it("keeps the cool-blue emissive wash when the night texture fails to load", () => {
    state.loader.skipNight = true;
    const env = createGlobeEnvironment(new Date("2026-10-05T12:00:00Z"));
    const shader = fakeShader();
    (env.earthMat.onBeforeCompile as (shader: unknown, renderer: unknown) => void)(shader, null);

    expect(shader.uniforms.uHasNightMap.value).toBe(0);
    expect(env.earthMat.emissiveIntensity).toBeGreaterThan(0);
    env.dispose();
  });

  it("disposes the night texture on unmount", () => {
    const env = createGlobeEnvironment(new Date("2026-10-05T12:00:00Z"));
    const night = nightTexture();
    const disposed = vi.fn();
    night.addEventListener("dispose", disposed);
    env.dispose();
    expect(disposed).toHaveBeenCalledOnce();
  });
});

/** Mirrors the GLSL limb-normal math so the sign can be checked numerically. */
function limbNormal(vCenter: THREE.Vector3, rayDir: THREE.Vector3) {
  const direction = rayDir.clone().normalize();
  const along = vCenter.dot(direction);
  const offset = direction.multiplyScalar(along).sub(vCenter);
  const perp = offset.length();
  return offset.divideScalar(Math.max(perp, 1e-4));
}

describe("atmosphere limb normal", () => {
  it("derives the outward limb offset with a zero-length guard", () => {
    expect(ATMOSPHERE_FRAGMENT).toContain("rayDir * along - vCenter");
    expect(ATMOSPHERE_FRAGMENT).toContain("max(perp, 1e-4)");
  });

  it("faces the sun on the sunlit limb instead of pointing at the centre", () => {
    const centre = new THREE.Vector3(0, 0, -10);
    const sunlitLimb = new THREE.Vector3(1, 0, -10).normalize();
    const normal = limbNormal(centre, sunlitLimb);
    // A sunlit limb sample must light as day, so the normal and the view
    // direction to the sun agree.
    expect(normal.dot(sunlitLimb)).toBeGreaterThan(0);
    // And it points away from the planet centre, not into it.
    expect(normal.dot(sunlitLimb.clone().sub(centre))).toBeGreaterThan(0);
  });

  it("stays finite for a ray through the planet centre", () => {
    const normal = limbNormal(new THREE.Vector3(0, 0, -10), new THREE.Vector3(0, 0, 1));
    expect(Number.isFinite(normal.x + normal.y + normal.z)).toBe(true);
    expect(normal.length()).toBe(0);
  });
});

describe("instanced buffer growth", () => {
  it("gives the grown mesh a fresh geometry instead of mutating the old one", () => {
    const mesh = createGroup("payload", 4);
    const original = mesh.geometry;
    const grown = ensureCapacity(mesh, 10);

    expect(grown).not.toBe(mesh);
    expect(grown.geometry).not.toBe(original);
    // The clone keeps the exact merged triangle count the globe test asserts.
    expect(grown.geometry.getAttribute("position").count / 3).toBe(64);
    // WP1 replaced the single `aVelocity` fill buffer with the dual endpoints;
    // the grown mesh must still own a full-size copy of each.
    expect(grown.geometry.getAttribute("aVelA").count).toBe(10);
    expect(grown.geometry.getAttribute("aPosB").count).toBe(10);
    expect(grown.geometry.getAttribute("aVelB").count).toBe(10);
    // The old mesh's buffer is untouched and now solely the caller's to free.
    expect(original.getAttribute("aVelA").count).toBe(4);
  });

  it("reallocates the glow geometry and disposes the old one", () => {
    const layer = createGlowLayer(4);
    const original = layer.geometry;
    const disposed = vi.fn();
    original.addEventListener("dispose", disposed);

    ensureGlowCapacity(layer, 10);

    expect(layer.geometry).not.toBe(original);
    expect(layer.points.geometry).toBe(layer.geometry);
    expect(layer.geometry.getAttribute("position").count).toBe(10);
    expect(disposed).toHaveBeenCalledOnce();
  });

  it("reallocates a line geometry and disposes the old one", () => {
    const geometry = new THREE.BufferGeometry();
    const positions = new THREE.BufferAttribute(new Float32Array(4 * 3), 3);
    const colors = new THREE.BufferAttribute(new Float32Array(4 * 3), 3);
    geometry.setAttribute("position", positions);
    geometry.setAttribute("color", colors);
    const line = new THREE.Line(geometry, new THREE.LineBasicMaterial());
    const target = { line, positions, colors };
    const disposed = vi.fn();
    geometry.addEventListener("dispose", disposed);

    ensureLineCapacity(target, 10);

    expect(target.line.geometry).not.toBe(geometry);
    expect(target.positions.count).toBe(10);
    expect(target.colors!.count).toBe(10);
    expect(target.line.geometry.getAttribute("color")).toBe(target.colors);
    expect(disposed).toHaveBeenCalledOnce();
  });
});
