// Mesh-editor viewport composition layers injected into generic `<Viewport />`
// slots (`renderSceneLayers` and `renderMeshOverlays`). Keeps `viewport/` free of
// `features/` and `app/ui/feature-parts` imports while keeping this file free of Three.js/R3F.
import type { Scene } from "fast-mesh-wasm";
import { useScene, useStoreSelector } from "fast-mesh-wasm/react";
import { meshState } from "fast-mesh-wasm/store";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { type AppState, useToolState } from "../../app/state/app-state";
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
import { SceneSlices } from "../../features/ct/ui/SceneSlices";
import { SceneVolume } from "../../features/ct/ui/SceneVolume";
import { PlaneCutPreviewLayer } from "../../features/mesh-edit/ui/PlaneCutPreviewLayer";
import { SegmentCutLayer } from "../../features/mesh-edit/ui/SegmentCutLayer";
import { RepairOverlays } from "../../features/mesh-repair/ui/RepairOverlaysLayer";
import { useMaskPaintDisarm, useMaskTracker } from "../../features/sculpt/ux/use-mask-tracker";
import type { ViewportMeshContext, ViewportSceneContext } from "../../viewport/ui/Viewport";

/** Renders all mesh-editor scene layers (sculpt/mask, CT, inspect, modeling, overlays) inside `<Viewport />`. */
export function MeshViewportSceneLayers(ctx: ViewportSceneContext) {
  const { app, scene, loader, items, selection } = ctx;
  const store = useScene();
  const sculpt = useToolState(app.tools, (s) => s.sculpt);
  const sculptRemesh = useToolState(app.tools, (s) => s.sculptRemesh);
  const sculptLiveRemesh = useToolState(app.tools, (s) => s.sculptLiveRemesh);
  const maskPaint = useToolState(app.tools, (s) => s.maskPaint);
  const visMask = useStoreSelector((s) =>
    items.map((i) => (!i.locked && meshState(s, i.mesh).desired.visible ? "1" : "0")).join(""),
  );
  const hasEligibleMesh = visMask.includes("1");

  useMaskPaintDisarm({ app, maskPaint, selection, items, hasEligibleMesh });
  const maskTracker = useMaskTracker(scene, store);

  return (
    <>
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
    </>
  );
}

/** Renders per-mesh editor overlays (`RepairOverlays`, `SculptMaskOverlay`, `LatticeSeeThrough`). */
export function MeshViewportMeshOverlays(
  props: ViewportMeshContext & { app: AppState; scene: Scene | WorkerScene },
) {
  const { app, scene, item, binding } = props;
  return (
    <>
      <RepairOverlays app={app} scene={scene} item={item} bound={binding} />
      <SculptMaskOverlay app={app} item={item} bound={binding} />
      <LatticeSeeThrough app={app} mesh={item.mesh} bound={binding} />
    </>
  );
}
