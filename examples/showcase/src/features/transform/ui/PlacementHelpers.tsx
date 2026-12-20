// The transform panel's placement helpers (#256): centre or bottom centre
// to the origin, lay flat on a face, align a direction to an axis, the 3-2-1
// datum alignment and apply transform, each one undo step. The surface
// picks arm here and land in the viewport (PlacementPicksLayer).
import type { MeshHandle } from "fast-mesh-wasm";
import { useScene } from "fast-mesh-wasm/react";
import { useEffect, useRef, useState } from "react";
import type { Editor } from "../../../editor-core";
import type { Item } from "../../../editor-core/document/editor-document";
import {
  useCommandRunner,
  useEditor,
  useEditorStore,
  useRegisterCommands,
  useToolState,
  useView,
} from "../../../editor-core/react";
import type { LengthUnit } from "../../../shared/ux/units";
import { formatLength } from "../../../shared/ux/units";
import type { OriginAnchor, SignedAxis, UpAxis } from "../ux/placement-math";
import { type PlacementPickKind, pickPrompt, placementToolOf, usePlacementTool } from "../ux/placement-picks";

const TARGETS: readonly SignedAxis[] = ["+x", "-x", "+y", "-y", "+z", "-z"];

/** Shared origin-move action used by both `TransformPanel` quick cards and `PlacementHelpers`. */
export function runPlacementToOrigin(
  editor: Editor,
  mesh: MeshHandle | null,
  anchor: OriginAnchor,
  up: UpAxis,
  units: LengthUnit,
): void {
  if (mesh === null) return;
  const pt = placementToolOf(editor);
  const cmd =
    anchor === "center"
      ? editor.commands.transform.moveToOriginCenter
      : editor.commands.transform.moveToOriginBottom;
  if (!cmd.canExecute(mesh)) return;
  pt.set({ pick: null });
  const prevError = editor.runner.getSnapshot().lastError;
  const report = (text: string, error = false) => pt.set({ report: { text, error } });
  try {
    const before = editor.store.scene.placement(mesh).translation;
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
}

/** Shared pick-arm action used by both `TransformPanel` quick cards and `PlacementHelpers`. */
export function armPlacementPick(
  editor: Editor,
  mesh: MeshHandle | null,
  kind: PlacementPickKind,
  up: UpAxis,
  target: SignedAxis,
): void {
  if (mesh === null || editor.runner.busy) return;
  const s = editor.toolState.getSnapshot();
  if (s.sculpt !== null) editor.toolState.setSculpt(null);
  if (s.maskPaint) editor.toolState.setMaskPaint(false);
  if (s.inspectTool !== null) editor.toolState.setInspectTool(null);
  editor.toolState.disarmWave6Tools();
  placementToolOf(editor).set({ pick: { kind, mesh, points: [], normal: null, up, target }, report: null });
}

export function PlacementHelpers(props: { selectedItem: Item; onBaked?: () => void }) {
  const { selectedItem, onBaked } = props;
  const editor = useEditor();
  const runner = useCommandRunner(editor);
  const store = useScene();
  const pt = placementToolOf(editor);
  const tool = usePlacementTool(editor, (s) => s);
  const units = useView((s) => s.units);
  const otherToolArmed = useToolState(
    (s) =>
      s.sculpt !== null ||
      s.maskPaint ||
      s.inspectTool !== null ||
      s.wave6.select.activeTool !== null ||
      s.wave6.deform.activeTool !== null ||
      s.wave6.printPrep.activeTool !== null,
  );
  const up = useEditorStore(editor.commands.transform.state, (s) => s.upAxis);
  const target = useEditorStore(editor.commands.transform.state, (s) => s.alignTargetAxis);
  const [busy, setBusy] = useState(false);

  const mesh: MeshHandle | null = selectedItem.locked ? null : selectedItem.mesh;
  const pick = tool.pick;
  const anyBusy = busy || runner.busy;
  const off = mesh === null || anyBusy;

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
  const setUp = (next: UpAxis) => editor.commands.transform.patch({ upAxis: next });
  const setTarget = (next: SignedAxis) => editor.commands.transform.patch({ alignTargetAxis: next });
  const toOrigin = (anchor: OriginAnchor) => runPlacementToOrigin(editor, mesh, anchor, up, units);
  const arm = (kind: PlacementPickKind) => armPlacementPick(editor, mesh, kind, up, target);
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

  // Interactive pick arm buttons only; origin-center, origin-bottom, and apply-transform execute via `editor.commands.transform`.
  useRegisterCommands({
    "placement:lay-flat": () => {
      if (!off) (pick?.kind === "layFlat" ? cancel() : arm("layFlat"));
    },
    "placement:align-points": () => {
      if (!off) (pick?.kind === "alignPoints" ? cancel() : arm("alignPoints"));
    },
    "placement:align-face": () => {
      if (!off) (pick?.kind === "alignFace" ? cancel() : arm("alignFace"));
    },
    "placement:datum-321": () => {
      if (!off) (pick?.kind === "datum321" ? cancel() : arm("datum321"));
    },
  });
  const armButton = (kind: PlacementPickKind, action: string, label: string, title: string) => (
    <button
      type="button"
      data-placement-action={action}
      aria-pressed={pick?.kind === kind}
      disabled={off}
      title={title}
      onClick={() => (pick?.kind === kind ? cancel() : arm(kind))}
    >
      {label}
    </button>
  );

  return (
    <div className="op placement-helpers" data-placement>
      <h3>Placement</h3>
      <label className="field">
        Up
        <select
          data-placement-up
          aria-label="Up axis"
          value={up}
          disabled={pick !== null}
          onChange={(e) => setUp(e.currentTarget.value as UpAxis)}
        >
          <option value="z">+Z</option>
          <option value="y">+Y</option>
        </select>
      </label>
      <button
        type="button"
        data-placement-action="origin-center"
        disabled={off}
        title="Move the bounding box centre to the origin"
        onClick={() => toOrigin("center")}
      >
        Centre to Origin
      </button>
      <button
        type="button"
        data-placement-action="origin-bottom"
        disabled={off}
        title="Move the bounding box's bottom centre to the origin"
        onClick={() => toOrigin("bottom")}
      >
        Bottom to Origin
      </button>
      {armButton("layFlat", "lay-flat", "Lay Flat", "Click a face: it turns to face down and the mesh rests on the floor")}
      <label className="field">
        Align to
        <select
          data-placement-target
          aria-label="Align to axis"
          value={target}
          disabled={pick !== null}
          onChange={(e) => setTarget(e.currentTarget.value as SignedAxis)}
        >
          {TARGETS.map((t) => (
            <option key={t} value={t}>
              {t.toUpperCase()}
            </option>
          ))}
        </select>
      </label>
      {armButton("alignPoints", "align-points", "Two Points", "Click two points: their direction turns onto the axis")}
      {armButton("alignFace", "align-face", "Face Normal", "Click a face: its normal turns onto the axis")}
      {armButton(
        "datum321",
        "datum-321",
        "3-2-1",
        "Click three points on the primary plane, two along the secondary direction, then the origin",
      )}
      <button
        type="button"
        data-placement-action="apply-transform"
        disabled={off}
        title="Bake the placement into the vertices, so the placement becomes the identity"
        onClick={() => void bake()}
      >
        {anyBusy ? "Applying..." : "Apply Transform"}
      </button>
      {selectedItem.locked ? <p className="muted">Unlock the mesh to place it.</p> : null}
      {pick !== null ? (
        <p className="muted" data-placement-prompt>
          {pickPrompt(pick)}{" "}
          <button type="button" data-placement-cancel onClick={cancel}>
            Cancel
          </button>
        </p>
      ) : null}
      {tool.report !== null ? (
        <p className={tool.report.error ? "report error" : "report"} data-placement-report>
          {tool.report.text}
        </p>
      ) : null}
    </div>
  );
}
