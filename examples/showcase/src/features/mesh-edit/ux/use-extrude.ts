// The Extrude section's behaviour (#262): thin React view delegating Extrude
// Base to `editor.commands.modeling.extrudeBase` and running Extrude Faces
// through `editor.runner` + shared `editor.commands.modeling.state.report`.
import type { SceneStore } from "fast-mesh-wasm/store";
import { useState } from "react";
import { type AppState, type Item, useToolState } from "../../../app/state/app-state";
import { useCommandRunner, useEditor, useEditorStore } from "../../../editor-core/react";
import { runExtrudeFaces } from "../../../engine/workbench-ops";
import type { LengthUnit } from "../../../shared/ux/units";
import { writeMeshFaceSelection } from "../../select/ux/face-selection-ops";
import { EMPTY_U32, sanitizeSelectedTriangles } from "../../select/ux/face-sets";
import { useSceneRevision } from "../../select/ux/use-scene-revision";
import type { SignedAxis } from "../../transform/ux/placement-math";
import {
  type BasePlaneMode,
  describeExtrudeFaces,
  extrudeFacesBlocked,
  extrudeFacesOptions,
  type FaceDirection,
} from "./extrude";

/** The active item's selected faces that are live triangles now. */
function liveSelection(app: AppState, store: SceneStore, item: Item): Uint32Array {
  const selected = app.getSnapshot().wave6.select.selectedByMesh[item.id] ?? EMPTY_U32;
  return selected.length === 0
    ? EMPTY_U32
    : sanitizeSelectedTriangles(store.scene.views(item.mesh).indices(), selected);
}

export function useExtrude(args: {
  app: AppState;
  store: SceneStore;
  /** The selected mesh, else the first one. */
  activeItem: Item | null;
  units: LengthUnit;
}) {
  const { app, store, activeItem, units } = args;
  const editor = useEditor();
  const cmd = editor.commands.modeling;
  const m = useEditorStore(cmd.state, (s) => s);
  const runner = useCommandRunner(editor);

  // Faces (local to this section; distinct from Extrude Base distance default of 2).
  const [distance, setDistance] = useState(1);
  const [faceDirection, setFaceDirection] = useState<FaceDirection>("region");
  // Base coordinate fallback when plane mode switches from "below" to "at".
  const [atState, setAtState] = useState(0);
  const [allLoops, setAllLoops] = useState(false);
  const [refine, setRefine] = useState(true);
  /** The crossing faces of the last result, and the item they are on. */
  const [crossing, setCrossing] = useState<{ item: Item; faces: Uint32Array } | null>(null);

  // The live count follows the selection and every edit, undo and redo.
  useToolState(app.tools, (s) => (activeItem === null ? undefined : s.wave6.select.selectedByMesh[activeItem.id]));
  useSceneRevision(store);
  const selectedCount = activeItem === null ? 0 : liveSelection(app, store, activeItem).length;

  const baseDirection = m.extrudeDirection;
  const plane: BasePlaneMode = m.extrudeTargetZ === null ? "below" : "at";
  const offset = m.extrudeDistance;
  const at = m.extrudeTargetZ ?? atState;
  const busy =
    runner.busy && (runner.activeId === "modeling:extrude-faces" || runner.activeId === "modeling:extrude-base")
      ? (runner.activeLabel ?? "Running")
      : null;
  const report =
    m.report !== null && (m.report.label === "Extrude faces" || m.report.label === "Extrude base") ? m.report : null;

  const facesBlocked =
    activeItem === null || activeItem.locked || runner.busy || extrudeFacesBlocked(selectedCount, distance);
  const canRunBase = activeItem !== null && cmd.extrudeBase.canExecute({ mesh: activeItem.mesh });

  const runFaces = async () => {
    if (activeItem === null || facesBlocked) {
      return;
    }
    const item = activeItem;
    setCrossing(null);
    await editor.runner.run(
      {
        id: "modeling:extrude-faces",
        label: "Extrude faces",
        detail: item.name,
        onError: (err) => {
          cmd.patch({
            report: { label: "Extrude faces", text: err instanceof Error ? err.message : String(err), error: true },
          });
        },
      },
      async () => {
        cmd.patch({ report: null });
        const triangles = liveSelection(app, store, item);
        const options = extrudeFacesOptions({ distance, direction: faceDirection });
        const r = await runExtrudeFaces({ store, mesh: item.mesh, triangles, options });
        cmd.patch({ report: { label: "Extrude faces", text: describeExtrudeFaces(r, distance, units) } });
        if (r.selfIntersections !== null && r.selfIntersections.length > 0) {
          setCrossing({ item, faces: r.selfIntersections });
        }
        return r;
      },
    );
  };

  const runBase = async () => {
    if (activeItem === null || !canRunBase) {
      return;
    }
    const item = activeItem;
    setCrossing(null);
    const r = await cmd.extrudeBase.execute({
      mesh: item.mesh,
      direction: baseDirection,
      distance: offset,
      targetZ: plane === "at" ? at : null,
      allLoops,
      refine,
    });
    if (r !== undefined && r.selfIntersections !== null && r.selfIntersections.length > 0) {
      setCrossing({ item, faces: r.selfIntersections });
    }
  };

  /** Replaces the face selection by the crossing faces of the last result. */
  const selectCrossing = () => {
    if (crossing !== null) {
      writeMeshFaceSelection(app, crossing.item.id, crossing.faces);
      setCrossing(null);
    }
  };

  return {
    distance,
    setDistance,
    faceDirection,
    setFaceDirection,
    selectedCount,
    facesBlocked,
    canRunBase,
    baseDirection,
    setBaseDirection: (extrudeDirection: SignedAxis) => cmd.patch({ extrudeDirection }),
    plane,
    setPlane: (next: BasePlaneMode) => cmd.patch({ extrudeTargetZ: next === "below" ? null : at }),
    offset,
    setOffset: (extrudeDistance: number) => cmd.patch({ extrudeDistance }),
    at,
    setAt: (next: number) => {
      setAtState(next);
      if (cmd.state.getSnapshot().extrudeTargetZ !== null) {
        cmd.patch({ extrudeTargetZ: next });
      }
    },
    allLoops,
    setAllLoops,
    refine,
    setRefine,
    busy,
    anyBusy: runner.busy,
    report,
    crossingCount: crossing?.faces.length ?? 0,
    selectCrossing,
    runFaces,
    runBase,
  };
}
