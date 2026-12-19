// The placement helpers' panel behaviour (#256): one-click moves (centre or
// bottom centre to the origin, apply transform) delegate to
// `editor.commands.transform`, while the surface picks (lay flat, align to
// axis, 3-2-1) arm a pick on the selected mesh and disarm the other pointer
// tools. A pick stands down when the selection leaves its mesh, the mesh
// locks or goes, or another tool arms.
import type { MeshHandle } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import { useEffect, useRef, useState } from "react";
import { type AppState, type Item, useToolState, useViewState } from "../../../app/state/app-state";
import { useCommandRunner, useEditor, useEditorStore } from "../../../editor-core/react";
import { formatLength } from "../../../shared/ux/units";
import type { OriginAnchor, SignedAxis, UpAxis } from "./placement-math";
import { type PlacementPickKind, placementToolOf, usePlacementTool } from "./placement-picks";

/** The panel's state and actions for `selectedItem` (nothing runs without one, or while it is locked). */
export function usePlacementHelpers(
  app: AppState,
  store: SceneStore,
  selectedItem: Item | null,
  /** Called once Apply transform has baked the placement. */
  onBaked?: () => void,
) {
  const editor = useEditor();
  const runner = useCommandRunner(editor);
  const pt = placementToolOf(app);
  const tool = usePlacementTool(app, (s) => s);
  const units = useViewState(editor.view, (s) => s.units);
  const otherToolArmed = useToolState(app.tools, (s) =>
      s.sculpt !== null ||
      s.maskPaint ||
      s.inspectTool !== null ||
      s.wave6.select.activeTool !== null ||
      s.wave6.deform.activeTool !== null ||
      s.wave6.printPrep.activeTool !== null,);
  const up = useEditorStore(editor.commands.transform.state, (s) => s.upAxis);
  const target = useEditorStore(editor.commands.transform.state, (s) => s.alignTargetAxis);
  const [busy, setBusy] = useState(false);

  const mesh: MeshHandle | null = selectedItem === null || selectedItem.locked ? null : selectedItem.mesh;
  const pick = tool.pick;

  useEffect(() => {
    if (pick !== null && (pick.mesh !== mesh || otherToolArmed)) {
      pt.set({ pick: null });
    }
  }, [pt, pick, mesh, otherToolArmed]);

  // A report is about the mesh it ran on.
  const reportedOn = useRef(mesh);
  useEffect(() => {
    if (reportedOn.current !== mesh) {
      reportedOn.current = mesh;
      if (pt.getSnapshot().report !== null) {
        pt.set({ report: null });
      }
    }
  }, [pt, mesh]);

  const report = (text: string, error = false) => pt.set({ report: { text, error } });

  const setUp = (next: UpAxis) => {
    editor.commands.transform.patch({ upAxis: next });
  };

  const setTarget = (next: SignedAxis) => {
    editor.commands.transform.patch({ alignTargetAxis: next });
  };

  /** Moves the mesh's box centre or bottom centre to the origin (one undo step). */
  const toOrigin = (anchor: OriginAnchor) => {
    if (mesh === null) return;
    const cmd =
      anchor === "center"
        ? editor.commands.transform.moveToOriginCenter
        : editor.commands.transform.moveToOriginBottom;
    if (!cmd.canExecute(mesh)) return;
    pt.set({ pick: null });
    const prevError = editor.runner.getSnapshot().lastError;
    try {
      const before = store.scene.placement(mesh).translation;
      const next =
        anchor === "center"
          ? editor.commands.transform.moveToOriginCenter.execute(mesh)
          : editor.commands.transform.moveToOriginBottom.execute(mesh, up);
      if (next === undefined) {
        const nextError = editor.runner.getSnapshot().lastError;
        const msg =
          nextError !== null && nextError !== prevError
            ? nextError.message
            : editor.commands.transform.state.getSnapshot().error;
        if (msg !== null) {
          report(msg, true);
        }
        return;
      }
      if (next === null) {
        report("Already at the origin");
        return;
      }
      const t = next.translation;
      const moved = Math.hypot(t[0] - before[0], t[1] - before[1], t[2] - before[2]);
      report(`${anchor === "center" ? "Centre" : "Bottom centre"} moved to the origin (${formatLength(moved, units)})`);
    } catch (e) {
      report(e instanceof Error ? e.message : String(e), true);
    }
  };

  /** Arms the surface pick `kind` on the selected mesh, disarming the other pointer tools. */
  const arm = (kind: PlacementPickKind) => {
    if (mesh === null || runner.busy) return;
    const s = app.getSnapshot();
    if (s.sculpt !== null) app.setSculpt(null);
    if (s.maskPaint) app.setMaskPaint(false);
    if (s.inspectTool !== null) app.setInspectTool(null);
    app.disarmWave6Tools();
    pt.set({ pick: { kind, mesh, points: [], normal: null, up, target }, report: null });
  };

  const cancel = () => pt.set({ pick: null });

  /** Bakes the placement into the vertices (one undo step). */
  const bake = async () => {
    if (mesh === null || busy || !editor.commands.transform.applyTransform.canExecute(mesh)) return;
    pt.set({ pick: null });
    setBusy(true);
    const prevError = editor.runner.getSnapshot().lastError;
    try {
      const done = await editor.commands.transform.applyTransform.execute(mesh);
      if (done === undefined) {
        const nextError = editor.runner.getSnapshot().lastError;
        const msg =
          nextError !== null && nextError !== prevError
            ? nextError.message
            : editor.commands.transform.state.getSnapshot().error;
        if (msg !== null) {
          report(msg, true);
        }
        return;
      }
      const moved = store.scene.placement(mesh).translation.some((c) => c !== 0);
      if (done) {
        onBaked?.();
        report(
          moved
            ? "Transform applied: so far from the mesh's origin, the placement keeps a translation"
            : "Transform applied: the placement is now the identity",
        );
      } else {
        report(
          moved
            ? "The placement is only a translation, which stays so far from the mesh's origin"
            : "The placement already is the identity",
        );
      }
    } catch (e) {
      report(e instanceof Error ? e.message : String(e), true);
    } finally {
      setBusy(false);
    }
  };

  return { mesh, pick, report: tool.report, up, setUp, target, setTarget, busy: busy || runner.busy, toOrigin, arm, cancel, bake };
}

/** What `usePlacementHelpers` gives the panel. */
export type PlacementHelpersState = ReturnType<typeof usePlacementHelpers>;
