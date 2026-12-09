"use client";

import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  sunDirectionScene,
  type ColorMode,
  type ObjectClass,
  type PropagatedObject
} from "@/lib/orbit";

import {
  CLICK_SLOP_PX,
  INITIAL_CAPACITY,
  OBJECT_CLASSES,
  SELECTED_COLOR,
  approxCircularPeriodMinutes,
  colorFor,
  createGlowLayer,
  createGroup,
  createMotionDt,
  createSatelliteModels,
  disposeSatelliteModels,
  ensureCapacity,
  ensureGlowCapacity,
  extrapolationSeconds,
  hasVelocity,
  shadowDim,
  type GlowLayer,
  type InstancedGroups,
  type InstancedIndexEntry,
  type MotionDt
} from "./GlobeObjects";
import { createGlobeEnvironment, type GlobeEnvironment } from "./globe/globeEnvironment";
import {
  CLICK_RADIUS_PX,
  HOVER_RADIUS_PX,
  pickNearestVisibleObject
} from "./globe/globePicking";
import { createGlobeOverlays, type GlobeOverlays } from "./globe/globeOverlays";
import {
  createModelAttitudes,
  startFollow,
  stepFollowCamera,
  stopFollowView,
  type FollowState,
  type FollowView
} from "./globe/globeFollowCamera";

/** Re-running the nearest-object scan more often than this is wasted work. */
const HOVER_THROTTLE_MS = 45;
/** Glow points are additive; eclipse dimming keeps them a step below sunlit. */
const GLOW_SHADOW_DIM = 0.6;

export type GlobePopupLabels = {
  classification: string;
  altitude: string;
  speed: string;
  period: string;
};

const DEFAULT_POPUP_LABELS: GlobePopupLabels = {
  classification: "Class",
  altitude: "Altitude",
  speed: "Speed",
  period: "Period"
};

export type GlobeFollowLabels = {
  following: string;
  exit: string;
};

const DEFAULT_FOLLOW_LABELS: GlobeFollowLabels = {
  following: "Following",
  exit: "Exit"
};

type GlobeSceneProps = {
  objects: PropagatedObject[];
  selectedId: string | null;
  track: PropagatedObject[];
  /** Comparison orbit (rendezvous partner), drawn in magenta-rose. */
  secondaryTrack?: PropagatedObject[];
  colorMode?: ColorMode;
  /** Effective sim seconds per real second (0 while paused). */
  timeScale?: number;
  /** performance.now() when the latest worker snapshot arrived. */
  snapshotPerfMs?: number;
  /** Exact mean-motion period for the popup, when known. */
  selectedPeriodMin?: number | null;
  onSelect: (id: string) => void;
  observer?: { latitudeDeg: number; longitudeDeg: number } | null;
  sceneTime: Date;
  autoRotate?: boolean;
  /** Localized labels for the click popup; defaults to English. */
  popupLabels?: GlobePopupLabels;
  /** Localized labels for the chase-camera badge. */
  followLabels?: GlobeFollowLabels;
  classLabel?: (type: ObjectClass) => string;
};

export type GlobeSceneHandle = {
  takeScreenshot: () => void;
  /** Ease the camera onto one object, keeping the Earth in frame. */
  focus: (id: string) => void;
  /** Return to the opening overview shot (also leaves the chase view). */
  home: () => void;
};

type Rect = { left: number; top: number; width: number; height: number };

type SceneState = {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  controls: OrbitControls;
  groups: InstancedGroups;
  glow: GlowLayer;
  env: GlobeEnvironment;
  overlays: GlobeOverlays;
  models: Record<string, THREE.Group>;
  modelAttitudes: Partial<Record<string, THREE.Quaternion>>;
  /** Small fill light that travels with the chase camera. */
  followLight: THREE.PointLight;
  idToIndex: Map<string, InstancedIndexEntry>;
  motionDt: MotionDt;
  fly: {
    from: THREE.Vector3;
    to: THREE.Vector3;
    targetFrom: THREE.Vector3;
    targetTo: THREE.Vector3;
    start: number;
    duration: number;
  } | null;
  /** Chase camera: locks the OrbitControls pivot onto one object. */
  follow: FollowState | null;
  frame: number;
};

/** Hidden glow dot for the object whose detailed model is on screen. */
function writeGlowColor(glow: GlowLayer, glowIndex: number, color: THREE.Color | null) {
  if (glowIndex < 0) return;
  const attribute = glow.geometry.getAttribute("color") as THREE.BufferAttribute;
  const colors = attribute.array as Float32Array;
  const base = glowIndex * 3;
  if (color) {
    colors[base] = color.r;
    colors[base + 1] = color.g;
    colors[base + 2] = color.b;
  } else {
    colors[base] = 0;
    colors[base + 1] = 0;
    colors[base + 2] = 0;
  }
  attribute.needsUpdate = true;
}

/** Base glow hue for an entry in the active paint mode. */
function glowColor(entry: InstancedIndexEntry, colorMode: ColorMode, target: THREE.Color) {
  target.set(colorFor(entry.object, colorMode));
  if (entry.object.inShadow && colorMode !== "shadow") target.multiplyScalar(GLOW_SHADOW_DIM);
  return target;
}

export default forwardRef<GlobeSceneHandle, GlobeSceneProps>(function GlobeScene(
  {
    objects,
    selectedId,
    track,
    secondaryTrack,
    colorMode = "group",
    timeScale = 0,
    snapshotPerfMs = 0,
    selectedPeriodMin = null,
    onSelect,
    observer,
    sceneTime,
    autoRotate = true,
    popupLabels = DEFAULT_POPUP_LABELS,
    followLabels = DEFAULT_FOLLOW_LABELS,
    classLabel
  },
  ref
) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<SceneState | null>(null);

  const onSelectRef = useRef(onSelect);
  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  // --- chase camera ---
  // `followingId` mirrors the render-loop state into React so the badge and
  // the Esc/exit button can react to it.
  const [followingId, setFollowingId] = useState<string | null>(null);
  const stopFollowRef = useRef<(() => void) | null>(null);
  /** Stops the chase and flies back to the opening overview shot. */
  const homeRef = useRef<(() => void) | null>(null);
  const autoRotateRef = useRef(autoRotate);
  const selectedIdRef = useRef(selectedId);
  const trackRef = useRef(track);
  const sceneTimeRef = useRef(sceneTime);
  const colorModeRef = useRef(colorMode);
  const timeScaleRef = useRef(timeScale);
  const snapshotPerfMsRef = useRef(snapshotPerfMs);
  /**
   * Frame-to-frame motion of every object, in scene space, for fixtures that
   * predate the SGP4 `sceneVel`. Snapshots arrive at 1 Hz, so consecutive
   * cloned positions give the direction the object is travelling on screen.
   */
  const velocityRef = useRef(new Map<string, THREE.Vector3>());
  const lastScenesRef = useRef(new Map<string, { x: number; y: number; z: number }>());
  const cachedRectRef = useRef<Rect>({ left: 0, top: 0, width: 0, height: 0 });

  useEffect(() => {
    const previous = lastScenesRef.current;
    const next = new Map<string, { x: number; y: number; z: number }>();
    for (const obj of objects) {
      // Store plain clones: worker writes mutate pooled objects in place, so
      // keeping the live `scene` reference made every delta read zero.
      next.set(obj.id, { x: obj.scene.x, y: obj.scene.y, z: obj.scene.z });
      const before = previous.get(obj.id);
      if (!before) continue;
      const dx = obj.scene.x - before.x;
      const dy = obj.scene.y - before.y;
      const dz = obj.scene.z - before.z;
      // Ignore re-renders that merely rebuild the array (positions unchanged):
      // zeroing the heading would freeze the chase camera's rotation.
      if (dx * dx + dy * dy + dz * dz < 1e-14) continue;
      const velocity = velocityRef.current.get(obj.id) ?? new THREE.Vector3();
      velocity.set(dx, dy, dz);
      velocityRef.current.set(obj.id, velocity);
    }
    lastScenesRef.current = next;
    // Drop velocities for unloaded ids so the map tracks the live catalog.
    for (const id of velocityRef.current.keys()) {
      if (!next.has(id)) velocityRef.current.delete(id);
    }
  }, [objects]);

  useEffect(() => {
    autoRotateRef.current = autoRotate;
  }, [autoRotate]);
  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);
  useEffect(() => {
    trackRef.current = track;
  }, [track]);
  useEffect(() => {
    sceneTimeRef.current = sceneTime;
  }, [sceneTime]);
  useEffect(() => {
    colorModeRef.current = colorMode;
  }, [colorMode]);
  useEffect(() => {
    timeScaleRef.current = timeScale;
  }, [timeScale]);
  useEffect(() => {
    snapshotPerfMsRef.current = snapshotPerfMs;
  }, [snapshotPerfMs]);

  // `popupId` is the only popup state kept in React — the displayed values are
  // read from the live object so they keep ticking while the popup is open.
  const [popupId, setPopupId] = useState<string | null>(null);
  const popupIdRef = useRef<string | null>(null);
  const popupElementRef = useRef<HTMLDivElement | null>(null);

  // Hover identification: the id is React state (it changes rarely), the label
  // position is written straight to the DOM from the render loop.
  const [hoverId, setHoverId] = useState<string | null>(null);
  const hoverIdRef = useRef<string | null>(null);
  const hoverElementRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    popupIdRef.current = popupId;
  }, [popupId]);

  useEffect(() => {
    hoverIdRef.current = hoverId;
  }, [hoverId]);

  // One map per catalog update: every per-object lookup below is O(1) instead
  // of a full 16k-array scan each render.
  const objectsById = useMemo(
    () => new Map(objects.map((object) => [object.id, object])),
    [objects]
  );

  const popupObject = useMemo(
    () => (popupId ? objectsById.get(popupId) ?? null : null),
    [objectsById, popupId]
  );

  // Hide the hover card for the object whose detail popup is already open.
  const hoverObject = useMemo(
    () => (hoverId && hoverId !== popupId ? objectsById.get(hoverId) ?? null : null),
    [objectsById, hoverId, popupId]
  );

  const followObject = useMemo(
    () => (followingId ? objectsById.get(followingId) ?? null : null),
    [objectsById, followingId]
  );

  const selectedObject = useMemo(
    () => (selectedId ? objectsById.get(selectedId) ?? null : null),
    [objectsById, selectedId]
  );

  const handleExitFollow = () => {
    homeRef.current?.();
    setPopupId(null);
  };

  // -- expose screenshot / camera focus via ref --
  useImperativeHandle(ref, () => ({
    focus: (id: string) => {
      const current = sceneRef.current;
      const entry = current?.idToIndex.get(id);
      if (!current || !entry) return;
      // A globe overview makes no sense while the chase camera owns the view.
      stopFollowRef.current?.();
      const target = new THREE.Vector3(
        entry.object.scene.x,
        entry.object.scene.y,
        entry.object.scene.z
      );
      if (target.lengthSq() === 0) return;
      // Keep the globe in frame at the end of the move: the 2k Earth texture
      // does not hold up closer than this.
      const distance = Math.min(Math.max(current.camera.position.length() * 0.75, 2.55), 3.1);
      current.fly = {
        from: current.camera.position.clone(),
        to: target.normalize().multiplyScalar(distance),
        targetFrom: current.controls.target.clone(),
        targetTo: new THREE.Vector3(0, 0, 0),
        start: performance.now(),
        duration: 620
      };
    },
    home: () => homeRef.current?.(),
    takeScreenshot: () => {
      const current = sceneRef.current;
      if (!current) return;
      // `preserveDrawingBuffer` is off (it costs a full extra copy every
      // frame); rendering right before reading keeps the buffer valid.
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
  }));

  // ---- one-time scene init ----
  useEffect(() => {
    if (!hostRef.current || sceneRef.current) return;

    const host = hostRef.current;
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

    const env = createGlobeEnvironment(sceneTime);
    scene.add(env.ambient);
    scene.add(env.sunLight);
    scene.add(env.earth);
    scene.add(env.graticule);
    scene.add(env.atmosphere);
    scene.add(env.cloudMesh);
    scene.add(env.stars);

    const motionDt = createMotionDt();

    // instanced groups
    const groups: InstancedGroups = {
      payload: createGroup("payload", INITIAL_CAPACITY, motionDt),
      debris: createGroup("debris", INITIAL_CAPACITY, motionDt),
      rocket: createGroup("rocket", INITIAL_CAPACITY, motionDt),
      unknown: createGroup("unknown", INITIAL_CAPACITY, motionDt)
    };
    for (const group of Object.values(groups)) scene.add(group);

    const idToIndex = new Map<string, InstancedIndexEntry>();

    const overlays = createGlobeOverlays();
    scene.add(overlays.trackLine);
    scene.add(overlays.secondaryTrackLine);
    scene.add(overlays.groundTrackLine);
    scene.add(overlays.footprintLine);
    scene.add(overlays.footprintBand);
    scene.add(overlays.observerMarker);
    scene.add(overlays.selectedSprite);

    // additive glow points — one draw call for every visible object
    const glow = createGlowLayer(INITIAL_CAPACITY, motionDt);
    scene.add(glow.points);

    // Detailed bodies for the chase camera. Only one is visible at a time, so
    // the extra geometry costs nothing while the globe is zoomed out.
    const models = createSatelliteModels();
    const modelAttitudes = createModelAttitudes();
    for (const model of Object.values(models)) {
      model.visible = false;
      // Layer 1 is reserved for the close-up body, so the fill light below can
      // brighten the model without painting a spot on the Earth.
      model.traverse((child) => child.layers.enable(1));
      scene.add(model);
    }
    camera.layers.enable(1);
    // The night side would swallow the model, so a short-range fill light
    // rides with the camera.
    const followLight = new THREE.PointLight("#cfe0ff", 0.72, 2.5, 2);
    followLight.layers.set(1);
    followLight.visible = false;
    scene.add(followLight);

    const followView: FollowView = {
      camera,
      controls,
      models,
      modelAttitudes,
      followLight
    };

    // -- picking: press/release pair so orbiting the globe does not select --
    let pressedAt: { x: number; y: number } | null = null;
    const pickScratch = new THREE.Vector3();

    /** Live position with the same GPU extrapolation applied, so pick == draw. */
    const pickPosition = (entry: InstancedIndexEntry) => {
      const point = entry.object.scene;
      pickScratch.set(point.x, point.y, point.z);
      const velocity = hasVelocity(entry.object.sceneVel) ? entry.object.sceneVel : null;
      const dt = motionDt.value;
      if (velocity && dt !== 0) {
        pickScratch.x += velocity.x * dt;
        pickScratch.y += velocity.y * dt;
        pickScratch.z += velocity.z * dt;
      }
      return pickScratch;
    };

    const readRect = (): Rect => {
      if (cachedRectRef.current.width === 0 || cachedRectRef.current.height === 0) {
        const rect = renderer.domElement.getBoundingClientRect();
        cachedRectRef.current = {
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height
        };
      }
      return cachedRectRef.current;
    };

    const pickAt = (clientX: number, clientY: number, radiusPx: number) => {
      const current = sceneRef.current;
      if (!current) return null;
      const rect = readRect();
      if (rect.width === 0 || rect.height === 0) return null;
      return pickNearestVisibleObject(
        current.idToIndex,
        current.camera,
        clientX,
        clientY,
        rect,
        radiusPx,
        pickPosition
      );
    };

    /**
     * The modelled object keeps its instanced copy in the buffer; collapsing
     * its scale hides it so the small unlit primitive cannot poke through the
     * detailed body. Only the uniform scale terms are touched.
     */
    const scaleInstance = (entry: InstancedIndexEntry, scale: number) => {
      // Capacity regrows swap the mesh, so always read the live groups map.
      const liveGroups = sceneRef.current?.groups ?? groups;
      const mesh = liveGroups[entry.group];
      const array = mesh.instanceMatrix.array as Float32Array;
      const base = entry.index * 16;
      array[base] = scale;
      array[base + 5] = scale;
      array[base + 10] = scale;
      mesh.instanceMatrix.needsUpdate = true;
    };

    const restoreEntry = (entry: InstancedIndexEntry) => {
      // A selected object keeps its amber glow; painting it back to the catalog
      // hue would drop the selection cue until the next React effect.
      const color =
        entry.object.id === selectedIdRef.current
          ? new THREE.Color(SELECTED_COLOR)
          : glowColor(entry, colorModeRef.current, new THREE.Color());
      writeGlowColor(glow, entry.glowIndex, color);
      scaleInstance(entry, 1);
    };

    const stopFollow = () => {
      const current = sceneRef.current;
      setFollowingId(null);
      setPopupId(null);
      const state = current?.follow;
      if (!current || !state) {
        overlays.setFollowing(false);
        return;
      }
      current.follow = null;
      stopFollowView(followView);
      controls.autoRotate = autoRotateRef.current;
      overlays.setFollowing(false);
      const entry = current.idToIndex.get(state.id);
      if (entry) restoreEntry(entry);
    };
    stopFollowRef.current = stopFollow;

    /**
     * Fly back to the opening overview shot. Also releases the chase view, so
     * one button (or Esc) is enough to get out of the close-up.
     */
    const resetView = () => {
      stopFollow();
      const current = sceneRef.current;
      if (!current) return;
      camera.up.set(0, 1, 0);
      controls.minDistance = 1.55;
      controls.maxDistance = 14;
      controls.autoRotate = autoRotateRef.current;
      // Same framing as the first render: offset from the sub-solar point so
      // the terminator is visible, and far enough out for the globe to fill
      // most of the frame.
      const sun = sunDirectionScene(sceneTimeRef.current);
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
    homeRef.current = resetView;

    /**
     * Lock the camera onto one object and chase it down the orbit. The camera
     * sits behind the body along the direction of travel, looking down the
     * tangent so the view turns with the track instead of drifting off it.
     */
    const beginFollow = (id: string) => {
      const current = sceneRef.current;
      const entry = current?.idToIndex.get(id);
      if (!current || !entry) return;

      // Clicking a second object swaps the body without a stop in between;
      // give the previous one its point sprite and instance back first.
      const previous = current.follow;
      if (previous && previous.id !== id) {
        const previousEntry = current.idToIndex.get(previous.id);
        if (previousEntry) restoreEntry(previousEntry);
      }

      const state = startFollow(entry, followView, {
        now: performance.now(),
        fallbackVelocity: velocityRef.current.get(id)?.clone(),
        track: trackRef.current
      });
      if (!state) return;
      current.follow = state;

      writeGlowColor(glow, entry.glowIndex, null);
      scaleInstance(entry, 0);
      setHoverId(null);
      hoverIdRef.current = null;
      renderer.domElement.style.cursor = "";
      setFollowingId(id);
      overlays.setFollowing(true);
      controls.autoRotate = false;
    };

    const handlePointerDown = (event: PointerEvent) => {
      pressedAt = { x: event.clientX, y: event.clientY };
      const current = sceneRef.current;
      // Grabbing the globe takes back control from an in-flight fly-to.
      if (current) {
        current.fly = null;
        // A drag during the entry move hands the camera straight to the user.
        if (current.follow) current.follow.start = -1;
      }
      // Damping (inertia) adds one frame of lag during the actual drag —
      // disable it while the user holds the pointer so rotation feels
      // immediate, then re-enable for the post-release spin.
      controls.enableDamping = false;
    };

    const handlePointerUp = (event: PointerEvent) => {
      const start = pressedAt;
      pressedAt = null;
      controls.enableDamping = true;
      if (!start) return;
      // A drag is a camera move, not a selection.
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > CLICK_SLOP_PX) return;

      const id = pickAt(event.clientX, event.clientY, CLICK_RADIUS_PX);
      const object = id ? sceneRef.current?.idToIndex.get(id)?.object : null;
      if (object) {
        onSelectRef.current(object.id);
        // A click flies the camera onto the object and keeps it there while
        // the orbit carries it around the Earth; the info card pins itself to
        // the corner instead of covering the model.
        beginFollow(object.id);
        setPopupId(object.id);
        return;
      }
      // Clicked empty space — dismiss the popup. The chase camera stays until
      // it is explicitly released (Esc / the badge button).
      if (sceneRef.current?.follow) return;
      setPopupId(null);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // Leaving the close-up returns to the globe overview, so Esc alone is
        // always enough to get back to the starting view.
        resetView();
      }
    };

    // -- hover identification --
    // Projecting every object is O(n); at 16k that is a few milliseconds, so it
    // runs at most every HOVER_THROTTLE_MS and never while the user is dragging.
    let lastHoverCheck = 0;

    const handlePointerMove = (event: PointerEvent) => {
      if (pressedAt) return;
      // The close-up is about the model; a hover card would cover it.
      if (sceneRef.current?.follow) {
        if (hoverIdRef.current !== null) {
          hoverIdRef.current = null;
          setHoverId(null);
        }
        return;
      }
      const now = performance.now();
      if (now - lastHoverCheck < HOVER_THROTTLE_MS) return;
      lastHoverCheck = now;
      const id = pickAt(event.clientX, event.clientY, HOVER_RADIUS_PX);
      renderer.domElement.style.cursor = id ? "pointer" : "";
      if (id !== hoverIdRef.current) {
        hoverIdRef.current = id;
        setHoverId(id);
      }
    };

    const handlePointerLeave = () => {
      renderer.domElement.style.cursor = "";
      if (hoverIdRef.current !== null) {
        hoverIdRef.current = null;
        setHoverId(null);
      }
    };

    renderer.domElement.addEventListener("pointerdown", handlePointerDown);
    renderer.domElement.addEventListener("pointerup", handlePointerUp);
    renderer.domElement.addEventListener("pointermove", handlePointerMove);
    renderer.domElement.addEventListener("pointerleave", handlePointerLeave);
    window.addEventListener("keydown", handleKeyDown);

    // The canvas rect is cached: reading it every frame (or every pointer move)
    // forces a layout flush. Resize/scroll keep it honest.
    const syncRect = () => {
      const rect = renderer.domElement.getBoundingClientRect();
      cachedRectRef.current = {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height
      };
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
    let rafActive = true;
    const handleContextLost = (event: Event) => {
      event.preventDefault();
      rafActive = false;
      const current = sceneRef.current;
      if (current) cancelAnimationFrame(current.frame);
    };
    const handleContextRestored = () => {
      if (rafActive) return;
      rafActive = true;
      lastFrameTime = performance.now();
      const current = sceneRef.current;
      if (current) current.frame = requestAnimationFrame(animate);
    };
    renderer.domElement.addEventListener("webglcontextlost", handleContextLost);
    renderer.domElement.addEventListener("webglcontextrestored", handleContextRestored);

    let lastFrameTime = performance.now();
    const popupScratch = new THREE.Vector3();

    const updateCardPosition = (
      element: HTMLDivElement | null,
      id: string | null,
      offsetX: number
    ) => {
      if (!element || !id) return;
      const entry = idToIndex.get(id);
      if (!entry) return;
      // Same extrapolated position the GPU draws and picking uses.
      popupScratch.copy(pickPosition(entry));
      popupScratch.project(camera);
      const rect = readRect();
      const x = rect.left + (popupScratch.x * 0.5 + 0.5) * rect.width;
      const y = rect.top + (-popupScratch.y * 0.5 + 0.5) * rect.height;
      element.style.transform =
        offsetX === 0 ? `translate(${x}px, ${y}px)` : `translate(${x}px, ${y}px) translate(${offsetX}px, -50%)`;
      element.style.visibility = popupScratch.z > 1 ? "hidden" : "visible";
    };

    const animate = () => {
      const now = performance.now();
      const dt = Math.min(Math.max((now - lastFrameTime) / 1000, 0), 0.1);
      lastFrameTime = now;

      const current = sceneRef.current;

      // Camera fly-to, cancelled by any manual interaction. The pivot moves
      // with it so a return from the chase view ends up looking at the globe.
      const fly = current?.fly ?? null;
      if (fly) {
        const t = Math.min(1, (now - fly.start) / fly.duration);
        const eased = 1 - Math.pow(1 - t, 3);
        camera.position.lerpVectors(fly.from, fly.to, eased);
        controls.target.lerpVectors(fly.targetFrom, fly.targetTo, eased);
        if (t >= 1 && current) current.fly = null;
      }

      // Chase camera: the pivot rides on the object and the camera keeps a
      // fixed offset in the orbital frame, so the view turns with the track.
      const follow = current?.follow ?? null;
      if (current && follow) {
        const entry = current.idToIndex.get(follow.id);
        if (!entry) {
          stopFollow();
        } else {
          stepFollowCamera(follow, entry, followView, {
            now,
            dt,
            timeScale: timeScaleRef.current,
            fallbackVelocity: velocityRef.current.get(follow.id)
          });
        }
      }

      controls.update();
      // Point sprites are sized in device pixels, so the projection scale is
      // derived from the live drawing-buffer height every frame (it changes
      // with zoom, viewport and pixel ratio).
      glow.material.uniforms.uScale.value =
        renderer.domElement.height / (2 * Math.tan((camera.fov * Math.PI) / 360));
      // GPU extrapolation between the 1 Hz snapshots, capped so high playback
      // speeds cannot shoot bodies off along a tangent.
      const snapshotAt = snapshotPerfMsRef.current;
      motionDt.value =
        snapshotAt > 0 ? extrapolationSeconds((now - snapshotAt) / 1000, timeScaleRef.current) : 0;
      env.tick(dt);

      // Keep the info popup glued to its object. While following, the card is
      // pinned by CSS to the corner so it does not cover the model.
      if (!follow) {
        updateCardPosition(popupElementRef.current, popupIdRef.current, 0);
        updateCardPosition(hoverElementRef.current, hoverIdRef.current, 14);
        // The selection ring rides the same 60 FPS extrapolation as the GPU
        // dots, so it does not lag one propagation tick behind its satellite.
        const selectedNow = selectedIdRef.current;
        if (current && selectedNow) {
          const entry = current.idToIndex.get(selectedNow);
          if (entry) {
            const point = pickPosition(entry);
            current.overlays.selectedSprite.position.set(point.x, point.y, point.z);
          }
        }
      }

      renderer.render(scene, camera);
      const live = sceneRef.current;
      if (live && rafActive) live.frame = requestAnimationFrame(animate);
    };

    sceneRef.current = {
      scene,
      camera,
      renderer,
      controls,
      groups,
      glow,
      env,
      overlays,
      models,
      modelAttitudes,
      followLight,
      idToIndex,
      motionDt,
      fly: null,
      follow: null,
      frame: requestAnimationFrame(animate)
    };

    return () => {
      const current = sceneRef.current;
      stopFollowRef.current = null;
      homeRef.current = null;
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener("pointerdown", handlePointerDown);
      renderer.domElement.removeEventListener("pointerup", handlePointerUp);
      renderer.domElement.removeEventListener("pointermove", handlePointerMove);
      renderer.domElement.removeEventListener("pointerleave", handlePointerLeave);
      renderer.domElement.removeEventListener("webglcontextlost", handleContextLost);
      renderer.domElement.removeEventListener("webglcontextrestored", handleContextRestored);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", syncRect);
      window.removeEventListener("scroll", syncRect);
      if (current) cancelAnimationFrame(current.frame);
      controls.dispose();
      env.dispose();
      overlays.dispose();
      for (const group of Object.values(current?.groups ?? groups)) {
        group.geometry.dispose();
        (group.material as THREE.Material).dispose();
        group.dispose();
      }
      glow.geometry.dispose();
      glow.material.dispose();
      disposeSatelliteModels(models);
      renderer.dispose();
      if (renderer.domElement.parentNode === host) host.removeChild(renderer.domElement);
      sceneRef.current = null;
    };
    // `autoRotate` is applied by its own effect below; the scene is built once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- auto-rotate toggle ----
  useEffect(() => {
    autoRotateRef.current = autoRotate;
    const current = sceneRef.current;
    if (!current) return;
    // The chase camera owns the view while it is locked on an object.
    if (!current.follow) current.controls.autoRotate = autoRotate;
  }, [autoRotate]);

  // ---- leave the follow view when the selection moves elsewhere ----
  // Picking another object from the list should put the camera back on the
  // globe, where the new selection is actually visible.
  useEffect(() => {
    if (!followingId) return;
    if (selectedId === followingId) return;
    homeRef.current?.();
  }, [selectedId, followingId]);

  // ---- place instances whenever the object list or paint mode changes ----
  // `selectedId` is deliberately NOT a dependency: a pure selection change
  // patches two colors instead of rebuilding 16k instances.
  useEffect(() => {
    const current = sceneRef.current;
    if (!current) return;

    let groups = current.groups;
    const { idToIndex } = current;

    // count per type & ensure capacity
    const counts: Record<ObjectClass, number> = { payload: 0, debris: 0, rocket: 0, unknown: 0 };
    for (const obj of objects) counts[obj.objectType] += 1;

    for (const type of OBJECT_CLASSES) {
      const needed = counts[type];
      let mesh = groups[type];
      if (needed > mesh.instanceMatrix.count) {
        const old = mesh;
        const next = ensureCapacity(old, needed, current.motionDt);
        if (next !== old) {
          const parent = old.parent;
          old.removeFromParent();
          (old.material as THREE.Material).dispose();
          // The grown mesh owns a fresh cloned geometry; release the old VBOs.
          old.geometry.dispose();
          old.dispose();
          parent?.add(next);
          groups = { ...groups, [type]: next };
          current.groups = groups;
        }
        mesh = next;
      }
      mesh.count = needed;
    }

    idToIndex.clear();

    // Next free instance slot per class; the id map is the only reverse index.
    const slotCounts: Record<ObjectClass, number> = {
      payload: 0,
      debris: 0,
      rocket: 0,
      unknown: 0
    };

    const reusableColor = new THREE.Color();
    const selectedColor = new THREE.Color(SELECTED_COLOR);
    const selectedNow = selectedIdRef.current;
    const followingId = current.follow?.id ?? null;

    // The glow layer mirrors the same list, so it is grown and rewritten here
    // instead of in a second pass over 16k objects.
    ensureGlowCapacity(current.glow, objects.length);
    const glowPosition = current.glow.geometry.getAttribute("position") as THREE.BufferAttribute;
    const glowColorAttr = current.glow.geometry.getAttribute("color") as THREE.BufferAttribute;
    const glowVelocity = current.glow.geometry.getAttribute("velocity") as THREE.BufferAttribute;
    const glowPositions = glowPosition.array as Float32Array;
    const glowColors = glowColorAttr.array as Float32Array;
    const glowVelocities = glowVelocity.array as Float32Array;
    let glowIndex = 0;

    for (const obj of objects) {
      const type = obj.objectType;
      const mesh = groups[type];
      const index = slotCounts[type];
      if (index >= mesh.instanceMatrix.count) continue;
      slotCounts[type] = index + 1;

      // Position only: the identity part of the matrix was seeded once when the
      // buffer was allocated, so three floats per instance are enough.
      const array = mesh.instanceMatrix.array as Float32Array;
      const base = index * 16;
      array[base + 12] = obj.scene.x;
      array[base + 13] = obj.scene.y;
      array[base + 14] = obj.scene.z;
      // Always write the full scale: a previous slot left at 0 would make the
      // object vanish permanently after a follow/shift rebuild.
      const scale = obj.id === followingId ? 0 : 1;
      array[base] = scale;
      array[base + 5] = scale;
      array[base + 10] = scale;

      // Only SGP4's Earth-fixed velocity is authoritative: it is in scene units
      // per simulated second, exactly what the shader multiplies by `uDt`.
      // A per-tick position delta would be double-scaled by `timeScale`.
      const velocity = hasVelocity(obj.sceneVel) ? obj.sceneVel : null;
      const velocityAttribute = mesh.geometry.getAttribute("aVelocity") as THREE.InstancedBufferAttribute;
      const velocityArray = velocityAttribute.array as Float32Array;
      const velocityBase = index * 3;
      velocityArray[velocityBase] = velocity?.x ?? 0;
      velocityArray[velocityBase + 1] = velocity?.y ?? 0;
      velocityArray[velocityBase + 2] = velocity?.z ?? 0;

      const baseHex = colorFor(obj, colorMode);
      const isSelected = obj.id === selectedNow;
      if (isSelected) {
        mesh.setColorAt(index, selectedColor);
      } else {
        reusableColor.set(baseHex);
        if (obj.inShadow) reusableColor.multiplyScalar(shadowDim(colorMode));
        mesh.setColorAt(index, reusableColor);
      }

      idToIndex.set(obj.id, {
        group: type,
        index,
        glowIndex,
        baseColor: baseHex,
        inShadow: obj.inShadow,
        object: obj
      });

      // Glow: brighter than the mesh so objects read at full-globe zoom, and
      // dimmed in eclipse — the same cue the meshes use.
      const glowBase = glowIndex * 3;
      glowPositions[glowBase] = obj.scene.x;
      glowPositions[glowBase + 1] = obj.scene.y;
      glowPositions[glowBase + 2] = obj.scene.z;
      glowVelocities[glowBase] = velocity?.x ?? 0;
      glowVelocities[glowBase + 1] = velocity?.y ?? 0;
      glowVelocities[glowBase + 2] = velocity?.z ?? 0;
      if (obj.id === followingId) {
        glowColors[glowBase] = 0;
        glowColors[glowBase + 1] = 0;
        glowColors[glowBase + 2] = 0;
      } else if (isSelected) {
        glowColors[glowBase] = selectedColor.r;
        glowColors[glowBase + 1] = selectedColor.g;
        glowColors[glowBase + 2] = selectedColor.b;
      } else {
        reusableColor.set(baseHex);
        if (obj.inShadow && colorMode !== "shadow") reusableColor.multiplyScalar(GLOW_SHADOW_DIM);
        glowColors[glowBase] = reusableColor.r;
        glowColors[glowBase + 1] = reusableColor.g;
        glowColors[glowBase + 2] = reusableColor.b;
      }
      glowIndex += 1;
    }

    glowPosition.needsUpdate = true;
    glowColorAttr.needsUpdate = true;
    glowVelocity.needsUpdate = true;
    current.glow.points.geometry.setDrawRange(0, glowIndex);

    for (const type of OBJECT_CLASSES) {
      const mesh = groups[type];
      mesh.instanceMatrix.needsUpdate = true;
      mesh.boundingSphere = null;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      const velocityAttribute = mesh.geometry.getAttribute("aVelocity");
      if (velocityAttribute) velocityAttribute.needsUpdate = true;
    }
  }, [objects, colorMode]);

  // ---- selection highlight (patches two objects in place) ----
  const prevSelectedRef = useRef<string | null>(null);
  useEffect(() => {
    const current = sceneRef.current;
    if (!current) return;
    const { groups, idToIndex, glow } = current;
    const selectedColor = new THREE.Color(SELECTED_COLOR);
    const reusableColor = new THREE.Color();
    const followingId = current.follow?.id ?? null;

    if (prevSelectedRef.current && prevSelectedRef.current !== selectedId) {
      const prev = idToIndex.get(prevSelectedRef.current);
      if (prev) {
        reusableColor.set(colorFor(prev.object, colorMode));
        if (prev.object.inShadow) reusableColor.multiplyScalar(shadowDim(colorMode));
        groups[prev.group].setColorAt(prev.index, reusableColor);
        writeGlowColor(
          glow,
          prev.glowIndex,
          followingId === prev.object.id ? null : glowColor(prev, colorMode, reusableColor)
        );
      }
    }
    if (selectedId) {
      const info = idToIndex.get(selectedId);
      if (info) {
        groups[info.group].setColorAt(info.index, selectedColor);
        writeGlowColor(
          glow,
          info.glowIndex,
          followingId === selectedId ? null : selectedColor
        );
      }
    }
    prevSelectedRef.current = selectedId;

    for (const type of OBJECT_CLASSES) {
      const mesh = groups[type];
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    // `objects` is included so pooled in-place mutations still refresh.
  }, [selectedId, colorMode, objects]);

  // ---- orbit traces, ground track and coverage overlays ----
  useEffect(() => {
    const current = sceneRef.current;
    if (!current) return;
    current.overlays.updateTrack(track);
    current.overlays.updateGroundTrack(track);
  }, [track]);

  useEffect(() => {
    sceneRef.current?.overlays.updateSecondaryTrack(secondaryTrack);
  }, [secondaryTrack]);

  useEffect(() => {
    sceneRef.current?.overlays.updateSelection(selectedObject);
  }, [selectedObject, objects]);

  useEffect(() => {
    sceneRef.current?.overlays.updateObserver(observer ?? null);
  }, [observer]);

  useEffect(() => {
    sceneRef.current?.overlays.updateFootprint(selectedObject);
  }, [selectedObject, objects, followingId]);

  // ---- sun-aligned key light ----
  // The globe is lit from the real sub-solar direction, so the day/night
  // boundary on the surface agrees with the eclipse shading applied to the
  // objects above it. Re-aimed whenever scene time moves.
  useEffect(() => {
    const current = sceneRef.current;
    if (!current) return;
    current.env.updateSun(sunDirectionScene(sceneTime));
  }, [sceneTime]);

  const periodMinutes =
    selectedPeriodMin != null && popupObject && popupObject.id === selectedId
      ? selectedPeriodMin
      : popupObject
        ? approxCircularPeriodMinutes(popupObject.altitudeKm)
        : 0;

  return (
    <div className="globe-shell" data-testid="globe-scene">
      <div ref={hostRef} className="globe-canvas" />
      <div className="scene-vignette" />
      {followObject ? (
        <div className="sat-follow" role="status">
          <span className="sat-follow-dot" aria-hidden />
          <span className="sat-follow-text">
            {followLabels.following} · <strong>{followObject.name}</strong>
          </span>
          <button type="button" className="sat-follow-exit" onClick={handleExitFollow}>
            {followLabels.exit}
          </button>
        </div>
      ) : null}
      {popupObject ? (
        <div
          ref={popupElementRef}
          className={`sat-popup${followingId && popupId === followingId ? " sat-popup-pinned" : ""}`}
          role="tooltip"
          onClick={(event) => event.stopPropagation()}
        >
          <div className="sat-popup-card">
            <div className="sat-popup-header">{popupObject.name}</div>
            <div className="sat-popup-row">
              <span>NORAD ID</span>
              <strong>{popupObject.noradId}</strong>
            </div>
            <div className="sat-popup-row">
              <span>{popupLabels.classification}</span>
              <strong>{classLabel ? classLabel(popupObject.objectType) : popupObject.objectType}</strong>
            </div>
            <div className="sat-popup-row">
              <span>{popupLabels.altitude}</span>
              <strong>{popupObject.altitudeKm.toFixed(1)} km</strong>
            </div>
            <div className="sat-popup-row">
              <span>{popupLabels.speed}</span>
              <strong>{popupObject.speedKmS.toFixed(3)} km/s</strong>
            </div>
            <div className="sat-popup-row">
              <span>{popupLabels.period}</span>
              <strong>{periodMinutes.toFixed(1)} min</strong>
            </div>
          </div>
        </div>
      ) : null}
      {hoverObject ? (
        <div ref={hoverElementRef} className="sat-hover" aria-hidden>
          <span className="sat-hover-name">{hoverObject.name}</span>
          <span className="sat-hover-meta">
            {hoverObject.noradId} · {hoverObject.altitudeKm.toFixed(0)} km
            {classLabel ? ` · ${classLabel(hoverObject.objectType)}` : ""}
          </span>
        </div>
      ) : null}
    </div>
  );
});
