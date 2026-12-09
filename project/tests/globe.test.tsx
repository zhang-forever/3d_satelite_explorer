// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import GlobeScene from "@/components/GlobeScene";
import { sunDirectionScene, type PropagatedObject } from "@/lib/orbit";

const rendererSpies = vi.hoisted(() => ({ render: vi.fn(), dispose: vi.fn() }));
vi.mock("three", async (importOriginal) => {
  const actual = await importOriginal<typeof import("three")>();
  return {
    ...actual,
    WebGLRenderer: class {
      domElement = document.createElement("canvas");
      setPixelRatio() {}
      setSize() {}
      render = rendererSpies.render;
      dispose = rendererSpies.dispose;
    },
    TextureLoader: class {
      load(_url: string, onLoad: (texture: THREE.Texture) => void) {
        const texture = new actual.Texture();
        onLoad(texture);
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
      constructor(camera: { lookAt: (x: number, y: number, z: number) => void }) {
        camera.lookAt(0, 0, 0);
        this.camera = camera;
      }
      camera: { lookAt: (x: number, y: number, z: number) => void };
      update() {
        this.camera.lookAt(this.target.x, this.target.y, this.target.z);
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
    rendererSpies.render.mockClear();
    rendererSpies.dispose.mockClear();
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
    return rendererSpies.render.mock.calls.at(-1)![0] as THREE.Scene;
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
    // Per-instance velocity is allocated alongside the instance matrix.
    expect(payload.geometry.getAttribute("aVelocity")).toBeDefined();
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
    expect(rendererSpies.dispose).toHaveBeenCalledOnce();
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
