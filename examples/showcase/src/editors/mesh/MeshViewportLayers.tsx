// Mesh-editor viewport composition layers injected into generic `<Viewport />`
// slots (`renderSceneLayers` and `renderMeshOverlays`). Keeps `viewport/` free of
// `features/` and `app/ui/feature-parts` imports while keeping this file free of Three.js/R3F.
import type { Scene } from "fast-mesh-wasm";
import { useScene } from "fast-mesh-wasm/react";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import {
  AlignToolsLayer,
  BuildPlateLayer,
  CreatePreviewLayer,
  DeformHandlesLayer,
  FaceSelectionLayer,
  InspectLayers,
  LatticePreviewLayer,
  LatticeSeeThrough,
  MetrologyOverlaysLayer,
  PlacementPicksLayer,
  PlaneCutPreviewLayer,
  PolylineLayer,
  ReliefPreviewLayer,
  SculptLayer,
  SculptMaskOverlay,
  SegmentCutLayer,
  SurfaceClickLayer,
  SurfacePathLayer,
  TextPreviewLayer,
} from "../../app/ui/feature-parts";
import { SceneSlices } from "../../features/ct/ui/SceneSlices";
import { SceneVolume } from "../../features/ct/ui/SceneVolume";
import { RepairOverlays } from "../../features/mesh-repair/ui/RepairOverlaysLayer";
import type { ViewportMeshContext, ViewportSceneContext } from "../../viewport/ui/Viewport";

/** Renders all mesh-editor scene layers (sculpt/mask, CT, inspect, modeling, overlays) inside `<Viewport />`. */
export function MeshViewportSceneLayers(ctx: ViewportSceneContext) {
  const { scene, loader, items } = ctx;
  const store = useScene();
  return (
    <>
      <SculptLayer />
      <SceneSlices loader={loader} scene={scene} />
      <SceneVolume loader={loader} scene={scene} />
      <InspectLayers scene={scene} items={items} />
      <FaceSelectionLayer />
      <DeformHandlesLayer />
      <MetrologyOverlaysLayer store={store} />
      <LatticePreviewLayer store={store} />
      <PlacementPicksLayer />
      <AlignToolsLayer />
      <SurfacePathLayer />
      <PolylineLayer />
      <CreatePreviewLayer />
      <TextPreviewLayer />
      <BuildPlateLayer />
      <ReliefPreviewLayer />
      <PlaneCutPreviewLayer />
      <SegmentCutLayer />
      <SurfaceClickLayer />
    </>
  );
}

/** Renders per-mesh editor overlays (`RepairOverlays`, `SculptMaskOverlay`, `LatticeSeeThrough`). */
export function MeshViewportMeshOverlays(
  props: ViewportMeshContext & { scene: Scene | WorkerScene },
) {
  const { scene, item, binding } = props;
  return (
    <>
      <RepairOverlays scene={scene} item={item} bound={binding} />
      <SculptMaskOverlay item={item} bound={binding} />
      <LatticeSeeThrough mesh={item.mesh} bound={binding} />
    </>
  );
}
