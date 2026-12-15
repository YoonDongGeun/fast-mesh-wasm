// The repair-issue overlays on their analysed mesh: hole boundaries,
// non-manifold edges, degenerate triangles and small components from the
// repair panel's latest analysis, as children of the bound mesh's object
// (the wire overlay's path).
import type { Scene } from "fast-mesh-wasm";
import type { MeshBinding } from "fast-mesh-wasm/three";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { useLayoutEffect } from "react";
import { type AppState, type Item, useToolState } from "../../../app/state/app-state";
import { inspect } from "../../../app/state/readouts";
import { useOptionalEditor } from "../../../editor-core/react";
import { countRepairOverlays } from "../ux/repair-overlay-data";
import { buildHealerOverlayGroup, disposeHealerOverlayGroup } from "./healer-overlays";

/**
 * The repair-issue overlays on their analysed mesh: hole boundaries,
 * non-manifold edges, degenerate triangles and small components from the
 * repair panel's latest analysis, as children of the bound mesh's object
 * (the wire overlay's path). A new analysis object (selection, repair, undo,
 * redo) rebuilds them, like the panel's numbers; toggles come from the
 * panel. Reads the local positions/indices once per build: later scene
 * calls may move the buffers.
 */
export function RepairOverlays(props: {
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
