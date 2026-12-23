"use client";

import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import {
  sunDirectionScene,
  type ColorMode,
  type ObjectClass,
  type PropagatedObject
} from "@/lib/orbit";
import { type MotionParameter } from "@/lib/motion";
import type { MotionFrame } from "@/lib/explorer-types";
import type { SceneStore } from "@/lib/sceneStore";

import { createModelAttitudes, flyAroundEarth, motionAt, stepFollowCamera, syncFrameMotion, useMeasuredVelocities, type FollowView } from "./globe/followCamera";

import { approxCircularPeriodMinutes } from "./globe/glow";
import {
  DEFAULT_FOLLOW_LABELS,
  DEFAULT_POPUP_LABELS,
  GlobeCards,
  type GlobeFollowLabels,
  type GlobePopupLabels
} from "./globe/GlobeCards";
import { createGlobeEnvironment } from "./globe/environment";
import { createGlobeOverlays } from "./globe/overlays";
import {
  createCardPositioner,
  createGlobePointer,
  createGlobeRuntime,
  createGlobeView,
  createPickPosition,
  createPicker,
  downloadScreenshot,
  installDebugHook,
  type GlobeView,
  type SceneState
} from "./globe/runtime";
import { createGlowLayer } from "./globe/glow";
import { packStoreObjects, repaintInstances, subscribeStoreSnapshot } from "./globe/storePack";
import { createGpuPick, disposeGpuPick, syncPickSlots } from "./globe/picking";
import {
  INITIAL_CAPACITY,
  createGroup,
  createMotionUniforms,
  iconSizeUniforms,
  patchSelection,
  type InstancedGroups,
  type InstancedIndexEntry
} from "./globe/instancing";
import {
  MODEL_ASSETS,
  SHARED_MATERIALS,
  createSatelliteModels,
  disposeSatelliteModels,
  resolveModelKey
} from "./globe/models";
import { createModelAssetLoader } from "./globe/modelAssets";
import { useStoreVersion } from "@/hooks/useSceneStore";

export type { GlobePopupLabels, GlobeFollowLabels } from "./globe/GlobeCards";

type GlobeSceneProps = {
  /** @deprecated React-owned object list; live runs pass `store` instead. */
  objects?: PropagatedObject[];
  /** External propagation data. Packing runs in a store subscription. */
  store?: SceneStore;
  selectedId: string | null;
  track: PropagatedObject[];
  /** Comparison orbit (rendezvous partner), drawn in magenta-rose. */
  secondaryTrack?: PropagatedObject[];
  colorMode?: ColorMode;
  /** Effective sim seconds per real second (0 while paused). */
  timeScale?: number;
  /** Snapshot pair + render clock that drive the Hermite interpolation. */
  motion?: MotionFrame;
  /** Exact scene-time telemetry for the selected object (never the lookahead). */
  selectedTelemetry?: PropagatedObject | null;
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

const EMPTY_OBJECTS: PropagatedObject[] = [];

export default forwardRef<GlobeSceneHandle, GlobeSceneProps>(function GlobeScene(
  {
    objects = EMPTY_OBJECTS,
    store,
    selectedId,
    track,
    secondaryTrack,
    colorMode = "group",
    timeScale = 0,
    motion,
    selectedTelemetry = null,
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
  /** Stops the chase and flies back to the opening overview shot. */
  const homeRef = useRef<(() => void) | null>(null);
  const viewRef = useRef<GlobeView | null>(null);
  const autoRotateRef = useRef(autoRotate);
  const selectedIdRef = useRef(selectedId);
  const trackRef = useRef(track);
  const sceneTimeRef = useRef(sceneTime);
  const colorModeRef = useRef(colorMode);
  const timeScaleRef = useRef(timeScale);
  const motionRef = useRef(motion);
  // Fallback heading for fixtures without an SGP4 `sceneVel`.
  const velocityRef = useMeasuredVelocities(objects);

  useEffect(() => {
    autoRotateRef.current = autoRotate;
    selectedIdRef.current = selectedId;
    trackRef.current = track;
    sceneTimeRef.current = sceneTime;
    colorModeRef.current = colorMode;
    timeScaleRef.current = timeScale;
    motionRef.current = motion;
  }, [autoRotate, selectedId, track, sceneTime, colorMode, timeScale, motion]);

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

  // Store mode looks objects up in O(1) without building a per-render map over
  // 16k entries; the deprecated `objects` path keeps its map for fixtures.
  const objectsById = useMemo(
    () => (store ? null : new Map(objects.map((object) => [object.id, object]))),
    [objects, store]
  );
  const lookupObject = (id: string | null) =>
    id ? (store ? store.getObject(id) : objectsById?.get(id) ?? null) : null;

  // While a card or the chase view is open, follow the store so its numbers
  // tick. The GPU path itself never re-renders React.
  useStoreVersion(store, Boolean(popupId || hoverId || followingId));

  const popupObject = popupId ? lookupObject(popupId) : null;

  // The popup shows the instant on screen, not the lookahead reply the GPU is
  // heading towards, so the selected object's card uses the scene-time values.
  const popupDisplay =
    popupObject && selectedTelemetry && popupObject.id === selectedTelemetry.id
      ? selectedTelemetry
      : popupObject;

  // Hide the hover card for the object whose detail popup is already open.
  const hoverObject = hoverId && hoverId !== popupId ? lookupObject(hoverId) : null;
  const followObject = followingId ? lookupObject(followingId) : null;
  const selectedObject = selectedId ? lookupObject(selectedId) : null;

  const handleExitFollow = () => {
    homeRef.current?.();
    setPopupId(null);
  };

  // -- expose screenshot / camera focus via ref --
  useImperativeHandle(ref, () => ({
    focus: (id: string) => viewRef.current?.focus(id),
    home: () => homeRef.current?.(),
    takeScreenshot: () => {
      const current = sceneRef.current;
      if (current) downloadScreenshot(current);
    }
  }));

  // ---- one-time scene init ----
  useEffect(() => {
    if (!hostRef.current || sceneRef.current) return;

    const host = hostRef.current;
    const runtime = createGlobeRuntime(host, { sceneTime, autoRotate });
    const { scene, camera, renderer, controls, readRect } = runtime;

    const env = createGlobeEnvironment(sceneTime);
    scene.add(env.ambient);
    scene.add(env.sunLight);
    scene.add(env.earth);
    scene.add(env.graticule);
    scene.add(env.atmosphere);
    scene.add(env.cloudMesh);
    scene.add(env.stars);

    const motionUniforms = createMotionUniforms();
    const pickParams: MotionParameter = { s: 0, h: 0, overrun: 0 };

    // CPU picks read the live worker segment (pooled objects are mutated the
    // moment a reply lands); the shader uniforms read the segment that was
    // stamped when the GPU buffers were last written, so a frame can never mix
    // one reply's endpoints with another reply's instants.
    const pickPosition = createPickPosition(() => {
      const frame = motionRef.current?.current;
      return Object.assign(
        pickParams,
        motionAt(frame?.clock.current, frame?.a ?? 0, frame?.b ?? 0, performance.now(), timeScaleRef.current)
      );
    });

    // instanced groups
    const groups: InstancedGroups = {
      payload: createGroup("payload", INITIAL_CAPACITY, motionUniforms),
      debris: createGroup("debris", INITIAL_CAPACITY, motionUniforms),
      rocket: createGroup("rocket", INITIAL_CAPACITY, motionUniforms),
      unknown: createGroup("unknown", INITIAL_CAPACITY, motionUniforms)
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
    const glow = createGlowLayer(INITIAL_CAPACITY, motionUniforms);
    scene.add(glow.points);
    // Offscreen pick scene: shares the glow geometry and motion uniforms, so
    // hover/click cost one small render + readback instead of a CPU scan.
    const picking = createGpuPick(glow);

    // Detailed bodies for the chase camera. Only one is visible at a time, so
    // the extra geometry costs nothing while the globe is zoomed out.
    const models = createSatelliteModels();
    const assetLoader = createModelAssetLoader(models, MODEL_ASSETS, SHARED_MATERIALS);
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

    let pointer: ReturnType<typeof createGlobePointer> | null = null;

    const placeCard = createCardPositioner({
      camera,
      readRect,
      entryFor: (id) => sceneRef.current?.idToIndex.get(id),
      pickPosition
    });

    const pickAt = createPicker({
      readRect,
      getScene: () => sceneRef.current,
      pickPosition
    });

    const view = createGlobeView({
      followView,
      camera,
      controls,
      overlays,
      glow,
      scene: () => sceneRef.current,
      selectedId: () => selectedIdRef.current,
      colorMode: () => colorModeRef.current,
      autoRotate: () => autoRotateRef.current,
      sceneTime: () => sceneTimeRef.current,
      track: () => trackRef.current,
      velocity: (id) => velocityRef.current.get(id),
      onFollowing: setFollowingId,
      onPopup: setPopupId,
      onHover: (id) => {
        hoverIdRef.current = id;
        setHoverId(id);
      },
      clearHover: () => pointer?.clearHover()
    });
    viewRef.current = view;
    homeRef.current = view.reset;

    pointer = createGlobePointer({
      element: renderer.domElement,
      pick: pickAt,
      isFollowing: () => Boolean(sceneRef.current?.follow),
      onPress: () => {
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
      },
      onRelease: () => {
        controls.enableDamping = true;
      },
      onPick: (id) => {
        const object = sceneRef.current?.idToIndex.get(id)?.object;
        if (!object) return;
        onSelectRef.current(object.id);
        // A click flies the camera onto the object and keeps it there while
        // the orbit carries it around the Earth; the info card pins itself to
        // the corner instead of covering the model.
        view.begin(object.id);
        assetLoader.ensure(resolveModelKey(object));
        setPopupId(object.id);
      },
      onEmptyClick: () => setPopupId(null),
      onHover: (id) => {
        hoverIdRef.current = id;
        setHoverId(id);
      },
      onEscape: view.reset
    });

    let lastFrameTime = performance.now();
    // Reused per frame: `Object.values()` over the group map would allocate an
    // array every animation frame, and a mesh-capacity regrow swaps the map.
    let groupSource: unknown = null;
    let groupList: THREE.InstancedMesh[] = [];

    const animate = () => {
      const now = performance.now();
      const dt = Math.min(Math.max((now - lastFrameTime) / 1000, 0), 0.1);
      lastFrameTime = now;

      const current = sceneRef.current;

      // Place every object in the segment the GPU buffers were written with; a
      // scene without one (tests, fixtures) stays at its own position.
      syncFrameMotion(current, motionRef.current?.current.clock.current, now, timeScaleRef.current);

      // Camera fly-to, cancelled by any manual interaction. The pivot moves
      // with it so a return from the chase view ends up looking at the globe.
      const fly = current?.fly ?? null;
      if (fly) {
        const t = Math.min(1, (now - fly.start) / fly.duration);
        const eased = 1 - Math.pow(1 - t, 3);
        flyAroundEarth(camera.position, fly.from, fly.to, eased);
        controls.target.lerpVectors(fly.targetFrom, fly.targetTo, eased);
        if (t >= 1 && current) current.fly = null;
      }

      // Chase camera: the pivot rides on the object and the camera keeps a
      // fixed offset in the orbital frame, so the view turns with the track.
      const follow = current?.follow ?? null;
      if (current && follow) {
        const entry = current.idToIndex.get(follow.id);
        if (!entry) {
          view.stop();
        } else {
          stepFollowCamera(follow, entry, followView, {
            now,
            dt,
            fallbackVelocity: velocityRef.current.get(follow.id),
            point: pickPosition(entry)
          });
        }
      }

      controls.update();
      // Point sprites are sized in device pixels, so the projection scale is
      // derived from the live drawing-buffer height every frame (it changes
      // with zoom, viewport and pixel ratio).
      glow.material.uniforms.uScale.value =
        renderer.domElement.height / (2 * Math.tan((camera.fov * Math.PI) / 360));
      iconSizeUniforms.uIconScale.value = glow.material.uniforms.uScale.value;
      const zoom = camera.position.distanceTo(controls.target);

      // Close-up: the generic instanced satellite icons balloon into large cyan
      // silhouettes beside the detailed model. Hide that cloud while chasing;
      // the glow points still mark where every other object is. At overview
      // distance the icons are sub-pixel clutter anyway, so skip drawing the
      // entire 20k instanced mesh set: the additive glow layer is the readable
      // representation out there and the CPU/GPU budget stays at 60 fps.
      const chasing = Boolean(follow);
      // The 20k instanced meshes are only worth drawing at true close range:
      // at the search-focus distance (~2.6 Earth radii) they would cover the
      // globe with thousands of tiny arrowheads, so the glow layer carries it.
      const iconBlend = Math.min(1, Math.max(0, (2.25 - zoom) / 0.55));
      const iconFade = iconBlend * iconBlend * (3 - 2 * iconBlend);
      iconSizeUniforms.uIconFade.value = iconFade;
      const showIcons = !chasing && iconFade > 0.01;
      const activeGroups = current?.groups ?? groups;
      if (activeGroups !== groupSource) {
        groupSource = activeGroups;
        groupList = Object.values(activeGroups) as THREE.InstancedMesh[];
      }
      for (const group of groupList) group.visible = showIcons;

      // Dense catalogs (Starlink, OneWeb) stack tens of thousands of additive
      // dots into an opaque shell. Fade the layer with the drawn count so the
      // Earth stays readable, while a lone satellite keeps its full brightness.
      const drawnPoints = glow.points.geometry.drawRange.count;
      const denseFade = Math.min(1, Math.max(0.26, 1.02 - drawnPoints / 24000));
      // Zooming in spreads the dots apart, so hand the layer its brightness
      // back: at close range every object should read as a crisp point.
      const zoomedIn = Math.min(1, Math.max(0, (3.3 - zoom) / 1.4));
      // In the chase close-up the other 19,998 objects would otherwise become
      // 16 px bokeh discs all over the model: shrink and dim them while focused.
      const focusDim = chasing ? 0.4 : 1;
      glow.material.uniforms.uFade.value =
        (denseFade + (1 - denseFade) * zoomedIn) * focusDim;
      glow.material.uniforms.uMaxPx.value = chasing ? 3.2 : 16 - 13 * zoomedIn;
      env.tick(dt);

      // Keep the info popup glued to its object. While following, the card is
      // pinned by CSS to the corner so it does not cover the model.
      if (!follow) {
        placeCard(popupElementRef.current, popupIdRef.current, 0);
        placeCard(hoverElementRef.current, hoverIdRef.current, 14);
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
      if (live && runtime.contextActive()) live.frame = runtime.requestFrame(animate);
    };

    sceneRef.current = {
      scene,
      camera,
      renderer,
      controls,
      groups,
      glow,
      picking,
      env,
      overlays,
      models,
      modelAttitudes,
      followLight,
      idToIndex,
      motion: motionUniforms,
      motionA: 0,
      motionB: 0,
      fly: null,
      follow: null,
      frame: runtime.requestFrame(animate)
    };

    runtime.setRestoreHandler((now) => {
      lastFrameTime = now;
      const current = sceneRef.current;
      if (current) {
        // The pick target and its GPU resources died with the old context.
        disposeGpuPick(current.picking);
        current.picking = createGpuPick(glow);
        syncPickSlots(current.picking, current.idToIndex);
        current.frame = runtime.requestFrame(animate);
      }
    });

    const removeDebugHook = installDebugHook({
      selectedScreenPoint: () => {
        const current = sceneRef.current;
        const selected = selectedIdRef.current;
        const entry = selected ? current?.idToIndex.get(selected) : undefined;
        if (!current || !entry) return null;
        // Same extrapolated position the GPU draws and picking uses.
        const point = pickPosition(entry).clone().project(current.camera);
        const rect = readRect();
        return {
          x: rect.left + (point.x * 0.5 + 0.5) * rect.width,
          y: rect.top + (-point.y * 0.5 + 0.5) * rect.height,
          z: point.z,
          id: entry.object.id
        };
      },
      state: () => ({
        autoRotate: sceneRef.current?.controls.autoRotate ?? autoRotateRef.current,
        timeScale: timeScaleRef.current,
        selectedId: selectedIdRef.current
      })
    });

    return () => {
      const current = sceneRef.current;
      removeDebugHook();
      viewRef.current = null;
      homeRef.current = null;
      pointer?.dispose();
      if (current) cancelAnimationFrame(current.frame);
      env.dispose();
      overlays.dispose();
      for (const group of Object.values(current?.groups ?? groups)) {
        group.geometry.dispose();
        (group.material as THREE.Material).dispose();
        group.dispose();
      }
      glow.geometry.dispose();
      glow.material.dispose();
      // Disposing the pick scene never touches the shared glow geometry.
      assetLoader.dispose();
      disposeGpuPick(current?.picking ?? picking);
      disposeSatelliteModels(models);
      runtime.dispose();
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

  // ---- place instances whenever the object list, paint mode or store changes ----
  // `selectedId` is deliberately NOT a dependency: a pure selection change
  // patches two colors instead of rebuilding 16k instances.

  useEffect(() => {
    const current = sceneRef.current;
    if (!current) return;
    if (store) {
      // The store subscription is the live path: a worker reply packs the GPU
      // buffers here, in the same tick, without a React render.
      return subscribeStoreSnapshot(store, () => {
        const live = sceneRef.current;
        if (!live) return;
        live.groups = packStoreObjects({
          store,
          pickSlots: live.picking.slots,
          groups: live.groups,
          idToIndex: live.idToIndex,
          glow: live.glow,
          motion: live.motion,
          colorMode: colorModeRef.current,
          selectedId: selectedIdRef.current,
          followingId: live.follow?.id ?? null
        });
        const motion = store.getMotion();
        live.motionA = motion.a;
        live.motionB = motion.b;
        // The store path does not re-render React, so the overlays that depend
        // on the selected object's numbers are refreshed here instead of in an
        // effect keyed on the (stable) pooled view.
        const selected = selectedIdRef.current;
        const selectedNow = selected ? store.getObject(selected) : null;
        live.overlays.updateSelection(selectedNow);
        if (live.follow) live.overlays.updateFootprint(selectedNow);
      });
    }
    // The glow layer mirrors the same list; the repaint grows it before writing.
    repaintInstances(current, {
      objects,
      store,
      colorMode: colorModeRef.current,
      selectedId: selectedIdRef.current
    });
    const frame = motionRef.current?.current;
    current.motionA = frame?.a ?? 0;
    current.motionB = frame?.b ?? 0;
    // `colorMode` is read through its ref: a paint-mode toggle repaints in the
    // effect below instead of re-subscribing to the store.
  }, [objects, store]);

  // ---- repaint when the paint mode changes ----
  // Separate from the subscription effect so toggling a paint mode never tears
  // down and re-creates the store listener.
  const paintedColorModeRef = useRef(colorMode);
  useEffect(() => {
    const current = sceneRef.current;
    if (!current || paintedColorModeRef.current === colorMode) return;
    paintedColorModeRef.current = colorMode;
    repaintInstances(current, { objects, store, colorMode, selectedId: selectedIdRef.current });
  }, [colorMode, objects, store]);

  // ---- selection highlight (patches two objects in place) ----
  const prevSelectedRef = useRef<string | null>(null);
  useEffect(() => {
    const current = sceneRef.current;
    if (!current) return;
    patchSelection({
      groups: current.groups,
      glow: current.glow,
      idToIndex: current.idToIndex,
      previousId: prevSelectedRef.current,
      selectedId,
      colorMode,
      followingId: current.follow?.id ?? null
    });
    prevSelectedRef.current = selectedId;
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
    selectedPeriodMin != null && popupDisplay && popupDisplay.id === selectedId
      ? selectedPeriodMin
      : popupDisplay
        ? approxCircularPeriodMinutes(popupDisplay.altitudeKm)
        : 0;

  return (
    <div className="globe-shell" data-testid="globe-scene">
      <div ref={hostRef} className="globe-canvas" />
      <div className="scene-vignette" />
      <GlobeCards
        popup={popupDisplay}
        hover={hoverObject}
        follow={followObject}
        popupId={popupId}
        followingId={followingId}
        popupRef={popupElementRef}
        hoverRef={hoverElementRef}
        popupLabels={popupLabels}
        followLabels={followLabels}
        classLabel={classLabel}
        periodMinutes={periodMinutes}
        onExitFollow={handleExitFollow}
      />
    </div>
  );
});
