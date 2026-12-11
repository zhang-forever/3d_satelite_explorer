/**
 * Imperative Three.js plumbing for the globe, plus pointer/keyboard interaction.
 *
 * - Renderer, camera, controls, resize handling, WebGL context recovery and the
 *   debug hook.
 * - Camera view transitions: the chase entry/exit, the overview reset and the
 *   fly-to used when a search result is picked from the list.
 * - Hover picking, click selection with drag suppression, and the Esc exit.
 * - The two helpers that turn an instance into a screen position: the
 *   extrapolated pick transform and the DOM card placement.
 *
 * Kept out of `GlobeScene` so the component only wires React to the render loop.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

import { sampleMotion, type MotionParameter, type Vec3 } from "@/lib/motion";
import { sunDirectionScene, type ColorMode, type PropagatedObject } from "@/lib/orbit";

import type { GlobeEnvironment } from "./environment";
import {
  startFollow,
  stopFollowView,
  type FollowState,
  type FollowView
} from "./followCamera";
import { CLICK_SLOP_PX, writeGlowColor, type GlowLayer } from "./glow";
import {
  CLICK_RADIUS_PX,
  HOVER_RADIUS_PX,
  pickNearestVisibleObject,
  pickObjectGpu,
  type GpuPick
} from "./picking";
import {
  restoreInstanceEntry,
  setInstanceScale,
  type InstancedGroups,
  type InstancedIndexEntry,
  type MotionUniforms
} from "./instancing";
import type { GlobeOverlays } from "./overlays";

export type GlobeRect = { left: number; top: number; width: number; height: number };

export type SceneFly = {
  from: THREE.Vector3;
  to: THREE.Vector3;
  targetFrom: THREE.Vector3;
  targetTo: THREE.Vector3;
  start: number;
  duration: number;
};

export type SceneState = {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  controls: OrbitControls;
  groups: InstancedGroups;
  glow: GlowLayer;
  /** Offscreen pick scene; rebuilt when the GL context comes back. */
  picking: GpuPick;
  env: GlobeEnvironment;
  overlays: GlobeOverlays;
  models: Record<string, THREE.Group>;
  modelAttitudes: Partial<Record<string, THREE.Quaternion>>;
  /** Small fill light that travels with the chase camera. */
  followLight: THREE.PointLight;
  idToIndex: Map<string, InstancedIndexEntry>;
  /** Shared Hermite uniforms written once per frame. */
  motion: MotionUniforms;
  /** Worker instants stamped when the GPU buffers were last written. */
  motionA: number;
  motionB: number;
  fly: SceneFly | null;
  /** Chase camera: locks the OrbitControls pivot onto one object. */
  follow: FollowState | null;
  frame: number;
};

export type GlobeRuntime = {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  controls: OrbitControls;
  /** Cached canvas rect; re-read only after a resize or scroll. */
  readRect: () => GlobeRect;
  syncRect: () => void;
  /** False while the GL context is lost: the render loop must not re-arm. */
  contextActive: () => boolean;
  /** rAF wrapper: the runtime owns the handle so a context loss can cancel it. */
  requestFrame: (callback: FrameRequestCallback) => number;
  /** The context-restored path restarts the loop through this hook. */
  setRestoreHandler: (handler: (now: number) => void) => void;
  dispose: () => void;
};

export type GlobeRuntimeOptions = {
  sceneTime: Date;
  autoRotate: boolean;
};

export function createGlobeRuntime(
  host: HTMLElement,
  { sceneTime, autoRotate }: GlobeRuntimeOptions
): GlobeRuntime {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#04060a");

  // Zero-sized hosts happen before layout (and in jsdom); clamp so the
  // projection matrix stays finite.
  const initialWidth = Math.max(1, host.clientWidth);
  const initialHeight = Math.max(1, host.clientHeight);

  const camera = new THREE.PerspectiveCamera(42, initialWidth / initialHeight, 0.01, 120);
  // Frame the globe the way the reference trackers do: it fills most of the
  // viewport rather than floating small in the middle of it. The azimuth is
  // offset ~73° from the sub-solar point so the opening shot shows the
  // UTC-driven terminator (gibbous Earth) instead of a randomly lit or fully
  // dark disc, which depends on the time of day the page is opened.
  const initialSun = sunDirectionScene(sceneTime);
  const viewAzimuth = Math.atan2(initialSun.z, initialSun.x) + 1.28;
  const elevation = 0.36;
  const distance = 3.8;
  camera.position.set(
    Math.cos(viewAzimuth) * Math.cos(elevation) * distance,
    Math.sin(elevation) * distance,
    Math.sin(viewAzimuth) * Math.cos(elevation) * distance
  );

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: false,
    powerPreference: "high-performance"
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(initialWidth, initialHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.18;
  host.appendChild(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.minDistance = 1.55;
  controls.maxDistance = 14;
  controls.autoRotate = autoRotate;
  controls.autoRotateSpeed = 0.18;

  // The canvas rect is cached: reading it every frame (or every pointer move)
  // forces a layout flush. Resize/scroll keep it honest.
  const cachedRect: GlobeRect = { left: 0, top: 0, width: 0, height: 0 };
  const readRect = (): GlobeRect => {
    if (cachedRect.width === 0 || cachedRect.height === 0) {
      const rect = renderer.domElement.getBoundingClientRect();
      cachedRect.left = rect.left;
      cachedRect.top = rect.top;
      cachedRect.width = rect.width;
      cachedRect.height = rect.height;
    }
    return cachedRect;
  };

  const syncRect = () => {
    const rect = renderer.domElement.getBoundingClientRect();
    cachedRect.left = rect.left;
    cachedRect.top = rect.top;
    cachedRect.width = rect.width;
    cachedRect.height = rect.height;
  };
  syncRect();
  window.addEventListener("resize", syncRect, { passive: true });
  window.addEventListener("scroll", syncRect, { passive: true });

  const resizeObserver = new ResizeObserver(() => {
    if (!host.clientWidth || !host.clientHeight) return;
    const aspect = host.clientWidth / host.clientHeight;
    camera.aspect = aspect;
    // Portrait viewports have a narrow horizontal field, so a fixed vertical
    // FOV would crop the globe; widen it instead to keep the whole Earth in
    // view on phones.
    camera.fov = aspect < 0.95 ? Math.min(72, 42 / Math.max(aspect, 0.58)) : 42;
    camera.updateProjectionMatrix();
    renderer.setSize(host.clientWidth, host.clientHeight);
    syncRect();
  });
  resizeObserver.observe(host);

  // Losing the GL context must stop the render loop; restoring it resumes.
  let contextActive = true;
  let frameHandle = 0;
  let restoreHandler: ((now: number) => void) | null = null;

  const requestFrame = (callback: FrameRequestCallback) => {
    const handle = requestAnimationFrame(callback);
    frameHandle = handle;
    return handle;
  };

  const handleContextLost = (event: Event) => {
    event.preventDefault();
    contextActive = false;
    cancelAnimationFrame(frameHandle);
  };
  const handleContextRestored = () => {
    if (contextActive) return;
    contextActive = true;
    restoreHandler?.(performance.now());
  };
  renderer.domElement.addEventListener("webglcontextlost", handleContextLost);
  renderer.domElement.addEventListener("webglcontextrestored", handleContextRestored);

  return {
    scene,
    camera,
    renderer,
    controls,
    readRect,
    syncRect,
    contextActive: () => contextActive,
    requestFrame,
    setRestoreHandler: (handler) => {
      restoreHandler = handler;
    },
    dispose: () => {
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener("webglcontextlost", handleContextLost);
      renderer.domElement.removeEventListener("webglcontextrestored", handleContextRestored);
      window.removeEventListener("resize", syncRect);
      window.removeEventListener("scroll", syncRect);
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === host) host.removeChild(renderer.domElement);
    }
  };
}

export type GlobeViewOptions = {
  followView: FollowView;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  overlays: GlobeOverlays;
  glow: GlowLayer;
  scene: () => SceneState | null;
  selectedId: () => string | null;
  colorMode: () => ColorMode;
  autoRotate: () => boolean;
  sceneTime: () => Date;
  track: () => PropagatedObject[];
  velocity: (id: string) => THREE.Vector3 | undefined;
  onFollowing: (id: string | null) => void;
  onPopup: (id: string | null) => void;
  onHover: (id: string | null) => void;
  clearHover: () => void;
};

export type GlobeView = {
  stop: () => void;
  reset: () => void;
  begin: (id: string) => void;
  focus: (id: string) => void;
};

/**
 * Camera view transitions: the chase entry/exit, the overview reset and the
 * fly-to used when a search result is picked from the list.
 */
export function createGlobeView(options: GlobeViewOptions): GlobeView {
  const { camera, controls, followView, overlays, glow } = options;

  const stop = () => {
    const current = options.scene();
    options.onFollowing(null);
    options.onPopup(null);
    const state = current?.follow;
    if (!current || !state) {
      overlays.setFollowing(false);
      return;
    }
    current.follow = null;
    stopFollowView(followView);
    controls.autoRotate = options.autoRotate();
    overlays.setFollowing(false);
    const entry = current.idToIndex.get(state.id);
    if (entry) {
      // Capacity regrows swap the mesh, so always read the live groups map.
      restoreInstanceEntry(entry, current.groups, glow, options.selectedId(), options.colorMode());
    }
  };

  /**
   * Fly back to the opening overview shot. Also releases the chase view, so
   * one button (or Esc) is enough to get out of the close-up.
   */
  const reset = () => {
    stop();
    const current = options.scene();
    if (!current) return;
    camera.up.set(0, 1, 0);
    controls.minDistance = 1.55;
    controls.maxDistance = 14;
    controls.autoRotate = options.autoRotate();
    // Same framing as the first render: offset from the sub-solar point so
    // the terminator is visible, and far enough out for the globe to fill
    // most of the frame.
    const sun = sunDirectionScene(options.sceneTime());
    const azimuth = Math.atan2(sun.z, sun.x) + 1.28;
    const flyElevation = 0.36;
    const flyDistance = 3.8;
    current.fly = {
      from: camera.position.clone(),
      to: new THREE.Vector3(
        Math.cos(azimuth) * Math.cos(flyElevation) * flyDistance,
        Math.sin(flyElevation) * flyDistance,
        Math.sin(azimuth) * Math.cos(flyElevation) * flyDistance
      ),
      targetFrom: controls.target.clone(),
      targetTo: new THREE.Vector3(0, 0, 0),
      start: performance.now(),
      duration: 900
    };
  };

  /**
   * Lock the camera onto one object and chase it down the orbit. The camera
   * sits behind the body along the direction of travel, looking down the
   * tangent so the view turns with the track instead of drifting off it.
   */
  const begin = (id: string) => {
    const current = options.scene();
    const entry = current?.idToIndex.get(id);
    if (!current || !entry) return;

    // Clicking a second object swaps the body without a stop in between;
    // give the previous one its point sprite and instance back first.
    const previous = current.follow;
    if (previous && previous.id !== id) {
      const previousEntry = current.idToIndex.get(previous.id);
      if (previousEntry) {
        restoreInstanceEntry(
          previousEntry,
          current.groups,
          glow,
          options.selectedId(),
          options.colorMode()
        );
      }
    }

    const state = startFollow(entry, followView, {
      now: performance.now(),
      fallbackVelocity: options.velocity(id)?.clone(),
      track: options.track()
    });
    if (!state) return;
    current.follow = state;

    writeGlowColor(glow, entry.glowIndex, null);
    setInstanceScale(entry, 0, current.groups);
    options.onHover(null);
    options.clearHover();
    options.onFollowing(id);
    overlays.setFollowing(true);
    controls.autoRotate = false;
  };

  /** Ease the camera onto one object, keeping the Earth in frame. */
  const focus = (id: string) => {
    const current = options.scene();
    const entry = current?.idToIndex.get(id);
    if (!current || !entry) return;
    // A globe overview makes no sense while the chase camera owns the view.
    stop();
    const target = new THREE.Vector3(
      entry.object.scene.x,
      entry.object.scene.y,
      entry.object.scene.z
    );
    if (target.lengthSq() === 0) return;
    // Keep the globe in frame at the end of the move: the 2k Earth texture
    // does not hold up closer than this.
    const distance = Math.min(Math.max(camera.position.length() * 0.75, 2.55), 3.1);
    current.fly = {
      from: camera.position.clone(),
      to: target.normalize().multiplyScalar(distance),
      targetFrom: controls.target.clone(),
      targetTo: new THREE.Vector3(0, 0, 0),
      start: performance.now(),
      duration: 620
    };
  };

  return { stop, reset, begin, focus };
}

export type GlobeDebugInfo = {
  selectedScreenPoint: () => { x: number; y: number; z: number; id: string } | null;
  state: () => { autoRotate: boolean; timeScale: number; selectedId: string | null };
};

/** Render and save the current frame as a PNG. */
export function downloadScreenshot(current: SceneState) {
  // `preserveDrawingBuffer` is off (it costs a full extra copy every frame);
  // rendering right before reading keeps the buffer valid.
  current.renderer.render(current.scene, current.camera);
  try {
    const dataUrl = current.renderer.domElement.toDataURL("image/png");
    const link = document.createElement("a");
    link.href = dataUrl;
    link.download = `orbital-field-${new Date().toISOString().slice(0, 19).replace(/[:.]/g, "-")}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } catch {
    // canvas not ready
  }
}

/**
 * Read-only test hook: lets the runtime baseline sample where the selected
 * object is drawn without moving the pointer. Mounted in development, or in
 * a production build served with ?debug=1.
 */
export function installDebugHook(info: GlobeDebugInfo): () => void {
  const debugHost = window as Window & { __ORBITAL_FIELD_DEBUG__?: GlobeDebugInfo };
  if (
    process.env.NODE_ENV !== "production" ||
    new URLSearchParams(window.location.search).has("debug")
  ) {
    debugHost.__ORBITAL_FIELD_DEBUG__ = info;
  }
  return () => {
    delete debugHost.__ORBITAL_FIELD_DEBUG__;
  };
}

// ---- pointer and keyboard interaction -------------------------------------

/** Re-running the nearest-object scan more often than this is wasted work. */
const HOVER_THROTTLE_MS = 45;

const ZERO: Vec3 = { x: 0, y: 0, z: 0 };

/**
 * Live position with the exact Hermite segment the GPU draws, so pick == draw.
 * Both endpoints come from the worker hook (`prevScene` is A, `scene` is B);
 * a fixture without them degenerates to its single position. Parameters are
 * fetched per call: a worker reply swaps the endpoints immediately, and reusing
 * last frame's parameters would mix two segments for one frame. The scratch
 * vector is reused: callers must consume the result before the next call.
 */
export function createPickPosition(getParams: () => MotionParameter) {
  const scratch = new THREE.Vector3();
  return (entry: InstancedIndexEntry) => {
    const object = entry.object;
    return sampleMotion(
      scratch,
      object.prevScene ?? object.scene,
      object.prevSceneVel ?? object.sceneVel ?? ZERO,
      object.scene,
      object.sceneVel ?? ZERO,
      getParams()
    );
  };
}

export type PickerOptions = {
  readRect: () => GlobeRect;
  getScene: () => {
    idToIndex: Map<string, InstancedIndexEntry>;
    camera: THREE.PerspectiveCamera;
    /** GPU picking resources; a fixture without them uses the CPU scan. */
    picking?: GpuPick;
    renderer?: THREE.WebGLRenderer;
    glow?: GlowLayer;
  } | null;
  pickPosition: (entry: InstancedIndexEntry) => THREE.Vector3;
};

/** Nearest visible object under the pointer, with the GPU extrapolation applied. */
export function createPicker({ readRect, getScene, pickPosition }: PickerOptions) {
  return (clientX: number, clientY: number, radiusPx: number) => {
    const current = getScene();
    if (!current) return null;
    const rect = readRect();
    if (rect.width === 0 || rect.height === 0) return null;

    // GPU path: one small patch render, independent of the catalog size, and
    // the hit is exactly what the glow layer drew. An empty patch is a real
    // miss; an unavailable or throwing path (jsdom, lost context) degrades to
    // the CPU scan below.
    const { idToIndex, camera, picking, renderer, glow } = current;
    if (picking && renderer && glow) {
      try {
        const hit = pickObjectGpu(picking, { renderer, camera, glow }, rect, clientX, clientY, radiusPx);
        if (hit !== undefined) return hit;
      } catch {
        // Failed readback or a context lost mid-flight: use the CPU scan.
      }
    }

    return pickNearestVisibleObject(
      idToIndex,
      camera,
      clientX,
      clientY,
      rect,
      radiusPx,
      pickPosition
    );
  };
}

export type CardPositionerOptions = {
  camera: THREE.PerspectiveCamera;
  readRect: () => GlobeRect;
  entryFor: (id: string) => InstancedIndexEntry | undefined;
  pickPosition: (entry: InstancedIndexEntry) => THREE.Vector3;
};

/** Writes the hover/popup card transform straight to the DOM each frame. */
export function createCardPositioner({
  camera,
  readRect,
  entryFor,
  pickPosition
}: CardPositionerOptions) {
  const scratch = new THREE.Vector3();
  return (element: HTMLDivElement | null, id: string | null, offsetX: number) => {
    if (!element || !id) return;
    const entry = entryFor(id);
    if (!entry) return;
    // Same extrapolated position the GPU draws and picking uses.
    scratch.copy(pickPosition(entry));
    scratch.project(camera);
    const rect = readRect();
    const x = rect.left + (scratch.x * 0.5 + 0.5) * rect.width;
    const y = rect.top + (-scratch.y * 0.5 + 0.5) * rect.height;
    element.style.transform =
      offsetX === 0 ? `translate(${x}px, ${y}px)` : `translate(${x}px, ${y}px) translate(${offsetX}px, -50%)`;
    element.style.visibility = scratch.z > 1 ? "hidden" : "visible";
  };
}

export type GlobePointerOptions = {
  element: HTMLElement;
  /** Nearest object id within `radiusPx` of the pointer, or null. */
  pick: (clientX: number, clientY: number, radiusPx: number) => string | null;
  isFollowing: () => boolean;
  /** A press cancels an in-flight fly-to and hands the camera to the user. */
  onPress: () => void;
  onRelease: () => void;
  /** A click that resolved to an object. */
  onPick: (id: string) => void;
  /** A click on empty space. */
  onEmptyClick: () => void;
  onHover: (id: string | null) => void;
  /** Escape exits the chase view. */
  onEscape: () => void;
};

export type GlobePointer = {
  dispose: () => void;
  /** Drop the hover state (the chase view hides it). */
  clearHover: () => void;
};

export function createGlobePointer(options: GlobePointerOptions): GlobePointer {
  const { element } = options;
  // -- picking: press/release pair so orbiting the globe does not select --
  let pressedAt: { x: number; y: number } | null = null;
  let hoverId: string | null = null;
  let lastHoverCheck = 0;

  const clearHover = () => {
    element.style.cursor = "";
    if (hoverId !== null) {
      hoverId = null;
      options.onHover(null);
    }
  };

  const handlePointerDown = (event: PointerEvent) => {
    pressedAt = { x: event.clientX, y: event.clientY };
    options.onPress();
  };

  const handlePointerUp = (event: PointerEvent) => {
    const start = pressedAt;
    pressedAt = null;
    options.onRelease();
    if (!start) return;
    // A drag is a camera move, not a selection.
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > CLICK_SLOP_PX) return;

    const id = options.pick(event.clientX, event.clientY, CLICK_RADIUS_PX);
    if (id) {
      options.onPick(id);
      return;
    }
    // Clicked empty space — dismiss the popup. The chase camera stays until
    // it is explicitly released (Esc / the badge button).
    if (options.isFollowing()) return;
    options.onEmptyClick();
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      // Leaving the close-up returns to the globe overview, so Esc alone is
      // always enough to get back to the starting view.
      options.onEscape();
    }
  };

  // The GPU path costs one small readback; the CPU fallback projects every
  // object (O(n)). Either way this runs at most every HOVER_THROTTLE_MS and
  // never while the user is dragging.
  const handlePointerMove = (event: PointerEvent) => {
    if (pressedAt) return;
    // The close-up is about the model; a hover card would cover it.
    if (options.isFollowing()) {
      clearHover();
      return;
    }
    const now = performance.now();
    if (now - lastHoverCheck < HOVER_THROTTLE_MS) return;
    lastHoverCheck = now;
    const id = options.pick(event.clientX, event.clientY, HOVER_RADIUS_PX);
    element.style.cursor = id ? "pointer" : "";
    if (id !== hoverId) {
      hoverId = id;
      options.onHover(id);
    }
  };

  const handlePointerLeave = () => {
    clearHover();
  };

  element.addEventListener("pointerdown", handlePointerDown);
  element.addEventListener("pointerup", handlePointerUp);
  element.addEventListener("pointermove", handlePointerMove);
  element.addEventListener("pointerleave", handlePointerLeave);
  window.addEventListener("keydown", handleKeyDown);

  return {
    clearHover,
    dispose: () => {
      element.removeEventListener("pointerdown", handlePointerDown);
      element.removeEventListener("pointerup", handlePointerUp);
      element.removeEventListener("pointermove", handlePointerMove);
      element.removeEventListener("pointerleave", handlePointerLeave);
      window.removeEventListener("keydown", handleKeyDown);
    }
  };
}
