// The canvas: `<FastMesh>` per mesh (click to select), a trackball camera and a
// TransformControls gizmo on the selected mesh (moves through
// `attachTransformControls`, one undo step per drag). `<FastMesh>` drives
// the store's frames. Colourings are drawn with fragment shading, so the
// heatmap's boundaries are crisp, softened by the collision panel's slider.
// With `hoverable` (Group mode) the vertex under the pointer is tracked in
// `view.hover`, for the hover tip: through the engine's BVH raycast
// (`scene.raycast`, async on the Worker), one at a time and at most every
// HOVER_PERIOD_MS, never three's per-triangle `Mesh.raycast`. This file
// composes the scene; how it behaves (clicks, the brushes' pointer loops, the
// gizmo, the camera) is in `viewport/ux/`. The features' layers come with their
// chunks (`app/ui/feature-parts`): each draws nothing until it is here.
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import type { MeshHandle, Scene } from "fast-mesh-wasm";
import { FastMesh, useFrameDriver } from "fast-mesh-wasm/r3f";
import { useScene, useSelection, useStoreSelector } from "fast-mesh-wasm/react";
import { meshState } from "fast-mesh-wasm/store";
import type { BoundMesh, MeshBinding } from "fast-mesh-wasm/three";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import {
  type AppState,
  type FocusRequest,
  type GizmoMode,
  type Item,
  useSceneState,
  useToolState,
  useViewState,
} from "../../app/state/app-state";
import type { Loader } from "../../io/loader";
import { inspect } from "../../app/state/readouts";
import { getInteractionCapabilitiesFromMask, getInteractionMask } from "../../editor-core/pointer-router";
import {
  AlignToolsLayer,
  BuildPlateLayer,
  CreatePreviewLayer,
  DeformHandlesLayer,
  FaceSelectionLayer,
  HollowPlaceToolsLayer,
  InspectLayers,
  LatticePreviewLayer,
  LatticeSeeThrough,
  MaskLayer,
  MetrologyOverlaysLayer,
  PlacementPicksLayer,
  PolylineLayer,
  ReliefPreviewLayer,
  SculptLayer,
  SculptMaskOverlay,
  SurfacePathLayer,
  TextPreviewLayer,
} from "../../app/ui/feature-parts";
import { evaluateOverlayColor } from "../../engine/workbench-ops";
import { SceneSlices } from "../../features/ct/ui/SceneSlices";
import { SceneVolume } from "../../features/ct/ui/SceneVolume";
import { PlaneCutPreviewLayer } from "../../features/mesh-edit/ui/PlaneCutPreviewLayer";
import { SegmentCutLayer } from "../../features/mesh-edit/ui/SegmentCutLayer";
import type { SculptBrush } from "../../features/sculpt/ux/sculpt";
import {
  type AppliedShadingState,
  clearMeshDiagnosticShading,
  syncMeshDiagnosticShading,
} from "../../features/view/ui/shading";
import {
  countRepairOverlays,
} from "../../features/mesh-repair/ux/repair-overlay-data";
import { buildHealerOverlayGroup, disposeHealerOverlayGroup } from "../../features/mesh-repair/ui/healer-overlays";
import { EditorProvider, useOptionalEditor } from "../../editor-core/react";
import {
  getMeshDisplayRegistry,
  resolveMeshDisplay,
  resolveVolumeDisplayMesh,
  useMeshDisplayClaims,
} from "../ux/mesh-display";
import { getMeshMaterialCache } from "../ux/mesh-material-cache";
import { ThreeViewportAdapter } from "../ux/three-viewport-adapter";
import { useViewportRuntime, ViewportRuntimeProvider } from "../ux/viewport-runtime";
import { useCameraRequests, useOrbitCamera } from "../ux/use-camera-controller";
import { useGizmoDrag, useMeshBindings } from "../ux/use-gizmo";
import { useHoverRay } from "../ux/use-hover-ray";
import { useMaskPaintDisarm, useMaskTracker } from "../../features/sculpt/ux/use-mask-tracker";
import { useMeshClick, usePressTracker, useSelectionClicks, useViewportSelectionTap } from "../ux/use-selection-clicks";

export type { GizmoMode };

export function Viewport(props: {
  app: AppState;
  /** The engine's scene, for raycasts and diagnostic overlays. */
  scene: Scene | WorkerScene;
  /** The loader, for the scene slice overlay's volume fetch. */
  loader: Loader;
  /** Track the vertex under the pointer (`runtime.hover`). */
  hoverable: boolean;
}) {
  const { app, scene, loader, hoverable } = props;
  const items = useSceneState(app.scene, (s) => s.items);
  const mode = useViewState(app.view, (s) => s.gizmoMode);
  const focus = useViewState(app.view, (s) => s.focusRequest);
  const resetView = useViewState(app.view, (s) => s.resetViewTick);
  const edgeSoftness = useViewState(app.view, (s) => s.edgeSoftness);
  const brushPick = useToolState(app.tools, (s) => s.brushPick);
  const picking = brushPick !== null && brushPick.point === null ? brushPick.mesh : null;
  const onPickPoint = useCallback(
    (mesh: MeshHandle, point: readonly [number, number, number]) =>
      app.setBrushPick({ mesh, point: [point[0], point[1], point[2]] }),
    [app],
  );
  const sculpt = useToolState(app.tools, (s) => s.sculpt);
  const sculptRemesh = useToolState(app.tools, (s) => s.sculptRemesh);
  const sculptLiveRemesh = useToolState(app.tools, (s) => s.sculptLiveRemesh);
  const maskPaint = useToolState(app.tools, (s) => s.maskPaint);
  const wireframe = useViewState(app.view, (s) => s.wireframe);
  const store = useScene();
  const editor = useOptionalEditor();
  const runtime = useViewportRuntime();
  const adapter = useMemo(
    () => new ThreeViewportAdapter({ app, editor, runtime }),
    [app, editor, runtime],
  );
  useEffect(() => {
    if (editor === null) {
      return;
    }
    return editor.scene.attach(adapter);
  }, [adapter, editor]);
  const [selection, select] = useSelection();
  const multi = useSceneState(app.scene, (s) => s.multi);
  const visMask = useStoreSelector((s) =>
    items.map((i) => (!i.locked && meshState(s, i.mesh).desired.visible ? "1" : "0")).join(""),
  );
  const hasEligibleMesh = visMask.includes("1");
  // Unified viewport interaction ownership (#307): primitive bitmask keeps
  // `useSyncExternalStore` stable while aggregating capabilities across armed tools.
  const interactionMask = useToolState(app.tools, getInteractionMask);
  const interaction = useMemo(() => getInteractionCapabilitiesFromMask(interactionMask), [interactionMask]);
  const { downAt, onMissed, onPick } = useSelectionClicks({
    app,
    select,
    selection,
    ownsPointer: interaction.ownsPointer,
    preservesSelectionOnClick: interaction.preservesSelectionOnClick,
  });
  useMaskPaintDisarm({ app, maskPaint, selection, items, hasEligibleMesh });
  const theme = useViewState(app.view, (s) => s.theme);
  const mpr = useToolState(app.tools, (s) => s.volumeMpr);
  // The mesh shown as the scene volume instead of its surface, if any.
  // Sculpting shows the surface: the armed mesh drops out of volume mode.
  const volumeMesh = resolveVolumeDisplayMesh(items, selection, mpr, sculpt?.mesh ?? null);
  const useRouterClicks = editor !== null;
  useViewportSelectionTap({
    app,
    store,
    scene,
    select,
    volumeMesh,
    ownsPointer: interaction.ownsPointer,
    preservesSelectionOnClick: interaction.preservesSelectionOnClick,
  });
  const { bindings, onBind } = useMeshBindings();
  const selected = selection === null ? null : (bindings.get(selection) ?? null);
  const selectedItem = selection === null ? null : (items.find((i) => i.mesh === selection) ?? null);
  const radiusOf = useCallback((mesh: MeshHandle) => items.find((i) => i.mesh === mesh)?.radius ?? 1, [items]);
  // Shared live-mask cache between MaskLayer and SculptLayer.
  const maskTracker = useMaskTracker(scene, store);
  const isLight = theme === "light";

  const canvasContent = (
    <ViewportRuntimeProvider runtime={adapter.runtime}>
      <FrameDriver />
      <color attach="background" args={[isLight ? "#e8edf3" : "#191c22"]} />
      <hemisphereLight args={[isLight ? "#ffffff" : "#e8eef8", isLight ? "#b8c2d0" : "#30343c", isLight ? 1.25 : 1.1]} />
      <directionalLight position={[3, 6, 4]} intensity={isLight ? 1.8 : 2} />
      <directionalLight position={[-4, -2, -3]} intensity={0.55} />
      <gridHelper
        key={theme}
        args={[20, 20, isLight ? "#aeb8c6" : "#353c48", isLight ? "#cfd7e2" : "#242932"]}
        position={[0, -0.4, 0]}
      />
      {items.map((item) => (
        <MeshView
          key={item.id}
          app={app}
          item={item}
          selected={item.mesh === selection}
          volumeShown={item.mesh === volumeMesh}
          secondary={item.mesh !== selection && multi.includes(item.mesh)}
          edgeSoftness={edgeSoftness}
          onPick={onPick}
          onBind={onBind}
          picking={picking === item.mesh}
          onPickPoint={onPickPoint}
          scene={scene}
          sculpted={sculpt?.mesh === item.mesh}
          suppressClick={useRouterClicks || interaction.suppressesMeshClick}
          wireframe={wireframe}
          bound={bindings.get(item.mesh) ?? null}
        />
      ))}
      {/* Pointer-owning tools (or a locked item) stand the gizmo down cleanly (#229, #235, #307). */}
      <Controls
        app={app}
        adapter={adapter}
        items={items}
        bound={interaction.suppressesGizmo || selectedItem?.locked ? null : selected}
        mode={mode}
        focus={focus}
        resetView={resetView}
        radiusOf={radiusOf}
      />
      {hoverable ? <HoverRay scene={scene} /> : null}
      {sculpt !== null ? (
        <SculptLayer
          app={app}
          scene={scene}
          sculpt={sculpt}
          remesh={sculptRemesh}
          liveRemesh={sculptLiveRemesh}
          maskTracker={maskTracker}
        />
      ) : null}
      {/* Mask paint owns the pointer while armed (like sculpt, it disarms the gizmo's claim); sculpt wins when both arm. */}
      {maskPaint && sculpt === null ? <MaskLayer app={app} scene={scene} maskTracker={maskTracker} /> : null}
      <PickCursor picking={interaction.showsPickCursor} />
      {useRouterClicks ? null : <MissTracker track={downAt} />}
      <SceneSlices app={app} loader={loader} scene={scene} />
      <SceneVolume app={app} loader={loader} scene={scene} />
      <InspectLayers app={app} scene={scene} items={items} />
      <FaceSelectionLayer app={app} store={store} />
      <DeformHandlesLayer app={app} store={store} />
      <MetrologyOverlaysLayer app={app} store={store} />
      <HollowPlaceToolsLayer app={app} store={store} />
      <LatticePreviewLayer app={app} store={store} />
      <PlacementPicksLayer app={app} store={store} />
      <AlignToolsLayer app={app} store={store} />
      <SurfacePathLayer app={app} store={store} />
      <PolylineLayer app={app} />
      <CreatePreviewLayer app={app} />
      <TextPreviewLayer app={app} />
      <BuildPlateLayer app={app} />
      <ReliefPreviewLayer app={app} />
      <PlaneCutPreviewLayer app={app} items={items} />
      <SegmentCutLayer app={app} items={items} scene={scene} />
    </ViewportRuntimeProvider>
  );

  return (
    <ViewportRuntimeProvider runtime={adapter.runtime}>
      <Canvas
        camera={{ position: [-0.6, 3.4, 8.2], fov: 45, near: 0.01, far: 5000 }}
        onPointerMissed={useRouterClicks ? undefined : onMissed}
      >
        {editor !== null ? <EditorProvider editor={editor}>{canvasContent}</EditorProvider> : canvasContent}
      </Canvas>
    </ViewportRuntimeProvider>
  );
}

/** The canvas's pointerdowns, recorded for the missed click (`usePressTracker`). */
/**
 * Commits the store's frame with every rendered one, also while the scene has
 * no mesh: each `<FastMesh>` does, but the last one leaves with its mesh, and
 * the removal itself (and an undo of it) would never be sent.
 */
function FrameDriver() {
  useFrameDriver();
  return null;
}

function MissTracker(props: { track: { current: { x: number; y: number } | null } }) {
  usePressTracker(props.track);
  return null;
}

/** A crosshair while a brush-center pick is armed. */
function PickCursor(props: { picking: boolean }) {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    gl.domElement.style.cursor = props.picking ? "crosshair" : "";
    return () => {
      gl.domElement.style.cursor = "";
    };
  }, [gl, props.picking]);
  return null;
}

/** A mesh drawn with `<FastMesh>`: click to select it, or to land an armed brush-center pick. */
function MeshView(props: {
  app: AppState;
  item: Item;
  selected: boolean;
  /** Shown as the scene volume instead of its surface (a volume mesh with the overlay on). */
  volumeShown: boolean;
  /** Shift-clicked after the primary: dimmer, and a Join source. */
  secondary: boolean;
  edgeSoftness: number;
  onPick: (mesh: MeshHandle, additive: boolean) => void;
  onBind: (mesh: MeshHandle, bound: MeshBinding | null) => void;
  picking: boolean;
  onPickPoint: (mesh: MeshHandle, point: readonly [number, number, number]) => void;
  scene: Scene | WorkerScene;
  /** The sculpt brush is armed on this mesh: clicks paint, they never select or pick. */
  sculpted: boolean;
  /** True while sculpting or mask painting owns pointer clicks on this mesh. */
  suppressClick: boolean;
  /** Lay the wireframe overlay over the shaded solid. */
  wireframe: boolean;
  /** The mesh's binding, once `<FastMesh onBind>` delivers it. */
  bound: MeshBinding | null;
}) {
  const {
    app,
    item,
    selected,
    volumeShown,
    secondary,
    edgeSoftness,
    onPick,
    onBind,
    picking,
    onPickPoint,
    scene,
    sculpted,
    suppressClick,
    wireframe,
    bound,
  } = props;
  // The armed inspect tool, if any: ruler and query clicks land here instead of selecting.
  const tool = useToolState(app.tools, (s) => s.inspectTool);
  const globalShading = useViewState(app.view, (s) => s.shadingMode);
  const creaseAngleDeg = useViewState(app.view, (s) => s.creaseAngleDeg);
  const storeVisible = useStoreSelector((s) => meshState(s, item.mesh).desired.visible);
  const storeOpacity = useStoreSelector((s) => meshState(s, item.mesh).desired.opacity);
  const displayClaims = useMeshDisplayClaims(app, item.mesh);
  const displayRegistry = getMeshDisplayRegistry(app);
  useEffect(() => displayRegistry.attachHost(item.mesh), [displayRegistry, item.mesh]);
  const display = resolveMeshDisplay({
    storeVisible,
    storeOpacity,
    selected,
    secondary,
    volumeShown,
    globalShading,
    itemShadingOverride: item.shadingOverride,
    globalWireframe: wireframe,
    claims: displayClaims,
  });
  const material = getMeshMaterialCache(app).ensure(item);
  const shadingStateRef = useRef<AppliedShadingState | null>(null);
  const hadOpacityOverrideRef = useRef(false);
  useLayoutEffect(() => {
    material.emissive.set(display.emissiveHex);
  }, [material, display.emissiveHex]);
  useLayoutEffect(() => {
    if (bound === null) {
      return;
    }
    if (display.opacityOverride !== null) {
      hadOpacityOverrideRef.current = true;
      (bound as BoundMesh).setOpacity(display.effectiveOpacity);
    } else if (hadOpacityOverrideRef.current) {
      hadOpacityOverrideRef.current = false;
      (bound as BoundMesh).setOpacity(display.effectiveOpacity);
    }
  }, [bound, display.opacityOverride, display.effectiveOpacity]);
  useLayoutEffect(() => {
    if (bound !== null) {
      shadingStateRef.current = syncMeshDiagnosticShading({
        bound,
        material,
        mode: display.shadingMode,
        globalWireframe: display.wireframe,
        creaseAngleDeg,
        prev: shadingStateRef.current,
      });
    }
    return () => {
      if (bound !== null) {
        clearMeshDiagnosticShading(bound, material);
        shadingStateRef.current = null;
      }
    };
  }, [bound, material, display.shadingMode, display.wireframe, creaseAngleDeg]);
  useFrame(() => {
    if (bound !== null && display.shadingMode === "autoCrease") {
      const idxCount = bound.object.geometry.getIndex()?.count ?? 0;
      const triCount = Math.floor(idxCount / 3);
      if (shadingStateRef.current?.triCount !== triCount) {
        shadingStateRef.current = syncMeshDiagnosticShading({
          bound,
          material,
          mode: display.shadingMode,
          globalWireframe: display.wireframe,
          creaseAngleDeg,
          prev: shadingStateRef.current,
        });
      }
    }
  });
  const onClick = useMeshClick({
    app,
    mesh: item.mesh,
    scene,
    tool,
    picking,
    sculpted,
    suppressClick,
    onPick,
    onPickPoint,
  });
  return (
    <>
      <FastMesh
        mesh={item.mesh}
        material={material}
        shading="fragment"
        edgeSoftness={edgeSoftness}
        visible={display.surfaceVisible}
        // While sculpting this mesh or mask-painting the selected mesh a click means nothing
        // here, and listening for one costs a per-triangle three raycast on every press and release.
        onClick={sculpted || suppressClick ? undefined : onClick}
        onBind={(b) => onBind(item.mesh, b)}
      />
      <RepairOverlays app={app} scene={scene} item={item} bound={bound} />
      <SculptMaskOverlay app={app} item={item} bound={bound} />
      <LatticeSeeThrough app={app} mesh={item.mesh} bound={bound} />
      <SurfaceFieldOverlay app={app} item={item} bound={bound} />
    </>
  );
}

/**
 * Vertex-colored overlay for client-evaluated surface fields (Gaussian curvature
 * or WorkerScene Thickness/Mean curvature) rendered over `bound.object` without
 * fighting `<FastMesh>`'s native shader uniforms.
 */
function SurfaceFieldOverlay(props: { app: AppState; item: Item; bound: MeshBinding | null }) {
  const { app, item, bound } = props;
  const field = useToolState(app.tools, (s) => (s.surfaceFieldValues?.mesh === item.mesh ? s.surfaceFieldValues : null));
  const overlayMesh = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const m = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = 1;
    return mesh;
  }, []);

  useEffect(() => {
    const parent = bound?.object ?? null;
    if (parent === null || field === null) {
      overlayMesh.visible = false;
      return;
    }
    const srcGeom = parent.geometry;
    const posAttr = srcGeom.getAttribute("position");
    const idxAttr = srcGeom.getIndex();
    if (!posAttr || !idxAttr) {
      overlayMesh.visible = false;
      return;
    }
    const vertCount = posAttr.count;
    const colors = new Float32Array(vertCount * 3);
    for (let i = 0; i < vertCount; i++) {
      const val = i < field.values.length ? field.values[i] : Number.NaN;
      const [r, g, b] = evaluateOverlayColor(field, val);
      colors[3 * i] = r;
      colors[3 * i + 1] = g;
      colors[3 * i + 2] = b;
    }
    overlayMesh.geometry.setAttribute("position", posAttr);
    overlayMesh.geometry.setIndex(idxAttr);
    overlayMesh.geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    overlayMesh.geometry.computeBoundingSphere();
    overlayMesh.visible = true;
    parent.add(overlayMesh);
    return () => {
      parent.remove(overlayMesh);
    };
  }, [bound, field, overlayMesh]);

  useEffect(() => {
    return () => {
      overlayMesh.geometry.dispose();
      (overlayMesh.material as THREE.Material).dispose();
    };
  }, [overlayMesh]);

  return null;
}

/**
 * The repair-issue overlays on their analysed mesh: hole boundaries,
 * non-manifold edges, degenerate triangles and small components from the
 * repair panel's latest analysis, as children of the bound mesh's object
 * (the wire overlay's path). A new analysis object (selection, repair, undo,
 * redo) rebuilds them, like the panel's numbers; toggles come from the
 * panel. Reads the local positions/indices once per build: later scene
 * calls may move the buffers.
 */
function RepairOverlays(props: {
  app: AppState;
  scene: Scene | WorkerScene;
  item: Item;
  /** The mesh's binding, once `<FastMesh onBind>` delivers it. */
  bound: MeshBinding | null;
}) {
  const { app, scene, item, bound } = props;
  const editor = useOptionalEditor();
  const analysis = useToolState(app.tools, (s) => s.repairAnalysis);
  const kinds = useToolState(app.tools, (s) => s.repairOverlays);
  const healerKinds = useToolState(app.tools, (s) => s.healerOverlays);
  useLayoutEffect(() => {
    const object = bound?.object ?? null;
    if (object === null) {
      return;
    }
    inspect.repair.overlays.kinds = { ...kinds };
    const none = { holes: 0, nonManifold: 0, degenerate: 0, components: 0 };
    if (analysis === null || analysis.mesh !== item.mesh) {
      inspect.repair.overlays.counts = none;
      return;
    }
    let positions: Float32Array;
    let indices: Uint32Array;
    try {
      const views = scene.views(analysis.mesh);
      positions = views.positions().slice();
      indices = views.indices().slice();
    } catch {
      // Removed meanwhile: nothing to draw.
      inspect.repair.overlays.counts = none;
      return;
    }
    const group = buildHealerOverlayGroup(analysis.analysis, positions, indices, kinds, healerKinds);
    const all = countRepairOverlays(analysis.analysis);
    inspect.repair.overlays.counts = {
      holes: kinds.holes ? all.holes : 0,
      nonManifold: kinds.nonManifold ? all.nonManifold : 0,
      degenerate: kinds.degenerate ? all.degenerate : 0,
      components: kinds.components ? all.components : 0,
    };
    if (group !== null) {
      object.add(group);
    }
    let cleaned = false;
    const teardown = () => {
      if (cleaned) {
        return;
      }
      cleaned = true;
      if (group !== null) {
        object.remove(group);
        disposeHealerOverlayGroup(group);
      }
    };
    const untrack = editor !== null ? editor.scene.cleanup.trackOverlay(teardown, { meshes: [item.mesh] }) : null;
    return () => {
      if (untrack !== null) {
        untrack();
      } else {
        teardown();
      }
    };
  }, [editor, scene, item.mesh, bound, analysis, kinds, healerKinds]);
  return null;
}

/** The vertex under the pointer, into `view.hover` (`useHoverRay`), while Group mode hovers. */
function HoverRay(props: { scene: Scene | WorkerScene }) {
  useHoverRay(props.scene);
  return null;
}

/**
 * Trackball camera (free flipping in every direction, no poles); a
 * TransformControls gizmo on `bound`; and the camera pointed at a mesh on
 * each new `focus` request.
 */
function Controls(props: {
  app: AppState;
  adapter: ThreeViewportAdapter;
  items: readonly Item[];
  bound: MeshBinding | null;
  mode: GizmoMode;
  focus: FocusRequest | null;
  resetView: number;
  radiusOf: (mesh: MeshHandle) => number;
}) {
  const { app, adapter, items, bound, mode, focus, resetView, radiusOf } = props;
  const cameraProjection = useViewState(app.view, (s) => s.cameraProjection);
  const { orbit, orbitTargetRef } = useOrbitCamera(cameraProjection, adapter);
  useGizmoDrag({ orbit, bound, mode });
  useCameraRequests({ app, items, orbit, orbitTargetRef, cameraProjection, focus, resetView, radiusOf });
  return null;
}
