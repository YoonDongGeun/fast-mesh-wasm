// Landmark pair picking and alignment section for `AlignPanel` (#253).
import type { LandmarkAlignment, MeshHandle } from "fast-mesh-wasm";
import { useScene } from "fast-mesh-wasm/react";
import { useEffect, useState } from "react";
import type { Item } from "../../../editor-core/document/editor-document";
import { useEditor, useEditorStore, useRegisterCommands, useToolState } from "../../../editor-core/react";
import { formatLength, type LengthUnit } from "../../../shared/ux/units";
import { alignToolOf, useAlignTool } from "../ux/align-state";
import {
  completePairs,
  landmarkPairs,
  landmarkPrompt,
  landmarkResiduals,
  landmarksProblem,
  MIN_LANDMARK_PAIRS,
  removeLastLandmark,
  startLandmarks,
} from "../ux/align-tools";

const length = (mm: number, units: LengthUnit) => (Number.isFinite(mm) ? formatLength(mm, units) : "Infinity");
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface LandmarkAlignSectionProps {
  items: readonly Item[];
  units: LengthUnit;
  resolvedMoving: MeshHandle | null;
  resolvedFixed: MeshHandle | null;
  movingLocked: boolean;
  anyBusy: boolean;
  runnerBusy: boolean;
  onBusyChange: (busy: boolean) => void;
}

export function LandmarkAlignSection(props: LandmarkAlignSectionProps) {
  const { items, units, resolvedMoving, resolvedFixed, movingLocked, anyBusy, runnerBusy, onBusyChange } = props;
  const editor = useEditor();
  const store = useScene();
  const transformState = editor.commands.transform.state;
  const allowScaling = useEditorStore(transformState, (s) => s.allowScaling);

  const align = alignToolOf(editor);
  const set = useAlignTool(editor, (s) => s.landmarks);
  const otherToolArmed = useToolState(
    (s) =>
      s.sculpt !== null ||
      s.maskPaint ||
      s.inspectTool !== null ||
      s.interactionClaims.placementPick !== undefined ||
      s.wave6.select.activeTool !== null ||
      s.wave6.deform.activeTool !== null ||
      s.wave6.printPrep.activeTool !== null,
  );

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<(Pick<LandmarkAlignment, "rmse" | "scale"> & { residuals: number[] }) | null>(
    null,
  );

  useEffect(() => {
    if (set !== null && (set.moving !== resolvedMoving || set.fixed !== resolvedFixed)) {
      align.set({ landmarks: null });
      setResult(null);
    }
  }, [align, set, resolvedMoving, resolvedFixed]);

  useEffect(() => {
    if (set !== null && set.picking && otherToolArmed) {
      align.set({ landmarks: { ...set, picking: false } });
    }
  }, [align, set, otherToolArmed]);

  const pairs = set === null ? 0 : completePairs(set);
  const problem = set === null ? null : landmarksProblem(set);
  const canAlign = !busy && !runnerBusy && set !== null && pairs >= MIN_LANDMARK_PAIRS && problem === null;
  const picking = set?.picking === true;
  const nameOf = (mesh: unknown) => items.find((i) => i.mesh === mesh)?.name ?? "";

  const stopPicking = () => {
    const current = align.getSnapshot().landmarks;
    if (current !== null && current.picking) {
      align.set({ landmarks: { ...current, picking: false } });
    }
  };

  /** Starts picking pairs, pinning the moving and fixed meshes so a selection change keeps them. */
  const pickPairs = () => {
    if (picking) {
      stopPicking();
      return;
    }
    if (resolvedMoving === null || resolvedFixed === null || resolvedMoving === resolvedFixed) return;
    editor.document.setAlignPair({ moving: resolvedMoving, fixed: resolvedFixed });
    const s = editor.toolState.getSnapshot();
    if (s.sculpt !== null) editor.toolState.setSculpt(null);
    if (s.maskPaint) editor.toolState.setMaskPaint(false);
    if (s.inspectTool !== null) editor.toolState.setInspectTool(null);
    s.interactionClaims.placementPick?.();
    editor.toolState.disarmWave6Tools();
    const current = align.getSnapshot().landmarks;
    const same = current !== null && current.moving === resolvedMoving && current.fixed === resolvedFixed;
    align.set({ landmarks: same ? { ...current, picking: true } : startLandmarks(resolvedMoving, resolvedFixed) });
    setError(null);
  };

  const undoPoint = () => {
    const current = align.getSnapshot().landmarks;
    if (current !== null) {
      align.set({ landmarks: removeLastLandmark(current) });
    }
  };

  const clearMarks = () => {
    align.set({ landmarks: null });
    setResult(null);
    setError(null);
  };

  const runLandmarks = async () => {
    const current = align.getSnapshot().landmarks;
    if (!canAlign || current === null) return;
    stopPicking();
    setBusy(true);
    onBusyChange(true);
    setError(null);
    const prevError = editor.runner.getSnapshot().lastError;
    try {
      const scene = store.scene;
      const worldPairs = landmarkPairs(current, scene.matrix4(current.moving), scene.matrix4(current.fixed));
      const r = await editor.commands.transform.landmarkAlign.execute({
        moving: current.moving,
        fixed: current.fixed,
        pairs: worldPairs,
        allowScaling,
      });
      if (r === undefined) {
        const nextError = editor.runner.getSnapshot().lastError;
        const msg =
          nextError !== null && nextError !== prevError
            ? nextError.message
            : transformState.getSnapshot().error;
        if (msg !== null) setError(msg);
        return;
      }
      const residuals = landmarkResiduals(current, scene.matrix4(current.moving), scene.matrix4(current.fixed));
      setResult({ rmse: r.rmse, scale: r.scale, residuals });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
      onBusyChange(false);
    }
  };

  // Interactive UI-mode toggle only; headless commands execute via `editor.commands.transform`.
  useRegisterCommands({
    "align:landmarks-pick": () => {
      if (!(anyBusy || resolvedMoving === null || resolvedFixed === null || (movingLocked && !picking))) {
        pickPairs();
      }
    },
  });

  return (
    <div className="op" data-align-landmarks>
      <h3>Landmarks</h3>
      <button
        type="button"
        data-align-pick
        data-align-action="landmarks-pick"
        aria-pressed={picking}
        disabled={anyBusy || resolvedMoving === null || resolvedFixed === null || (movingLocked && !picking)}
        title="Click a point on the moving mesh, then the matching point on the fixed mesh, for each pair"
        onClick={pickPairs}
      >
        {picking ? "Stop Picking" : set !== null && set.movingPoints.length > 0 ? "Pick More" : "Pick Pairs"}
      </button>
      <button
        type="button"
        data-align-action="landmarks-undo"
        disabled={anyBusy || set === null || set.movingPoints.length === 0}
        onClick={undoPoint}
      >
        Undo Point
      </button>
      <button type="button" data-align-action="landmarks-clear" disabled={anyBusy || set === null} onClick={clearMarks}>
        Clear
      </button>
      <label className="field">
        <input
          type="checkbox"
          data-align-landmark-scale
          checked={allowScaling}
          disabled={anyBusy}
          onChange={(e) => editor.commands.transform.patch({ allowScaling: e.currentTarget.checked })}
        />
        Uniform scale
      </label>
      <button
        type="button"
        data-align-action="landmarks-run"
        disabled={!canAlign || anyBusy || movingLocked}
        title={`Move the moving mesh so its points meet their matches (at least ${MIN_LANDMARK_PAIRS} pairs), as one undo step`}
        onClick={() => void runLandmarks()}
      >
        {busy || runnerBusy ? "Aligning..." : `Align ${pairs} Pairs`}
      </button>
      {set !== null ? (
        <p className="muted" data-align-landmark-count>
          {pairs} {pairs === 1 ? "pair" : "pairs"}
          {set.movingPoints.length > set.fixedPoints.length ? " + 1 point" : ""}
          {pairs < MIN_LANDMARK_PAIRS ? ` (at least ${MIN_LANDMARK_PAIRS} to align)` : ""}
        </p>
      ) : null}
      {picking && set !== null ? (
        <p className="muted" data-align-landmark-prompt>
          {landmarkPrompt(set, nameOf(set.moving), nameOf(set.fixed))} Esc stops.
        </p>
      ) : null}
      {problem !== null ? (
        <p className="muted" data-align-landmark-problem>
          {problem}
        </p>
      ) : null}
      {movingLocked ? (
        <p className="muted" data-align-locked>
          Unlock the moving mesh to align it by landmarks or coarse + ICP.
        </p>
      ) : null}
      {error !== null ? (
        <p className="report error" data-align-landmark-error>
          {error}
        </p>
      ) : null}
      {result !== null ? (
        <div className="report" data-align-landmark-report>
          <div>
            <strong>RMSE:</strong> <span data-align-landmark-rmse>{length(result.rmse, units)}</span>
            {result.scale !== 1 ? (
              <>
                {" · "}
                <strong>Scale:</strong> <span data-align-landmark-scale-factor>{result.scale.toFixed(4)}</span>
              </>
            ) : null}
          </div>
          <ol className="align-residuals" data-align-landmark-residuals>
            {result.residuals.map((r, i) => (
              <li key={i}>{length(r, units)}</li>
            ))}
          </ol>
        </div>
      ) : null}
    </div>
  );
}
