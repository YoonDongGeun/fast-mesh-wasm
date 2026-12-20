// Registration / Alignment panel. Rigid ICP (#195): `scene.align.register` with
// Moving + Fixed pickers, maxIterations / overlap / maxDistance options, a
// single-step undoable placement commit, and RMSE / iteration / status
// readouts. Landmark pairs, coarse + ICP and the symmetry plane (#253): each
// alignment, and the mirror across the plane, is one undo step.
import type { LandmarkAlignment, MeshHandle, RegisterResult, Vec3 } from "fast-mesh-wasm";
import { useScene, useSelection } from "fast-mesh-wasm/react";
import { useEffect, useState } from "react";
import { pickDistinctMesh, resolveMesh } from "../../../editor-core/commands/transform";
import {
  useCommandRunner,
  useDocument,
  useEditor,
  useEditorStore,
  useRegisterCommands,
  useToolState,
  useView,
} from "../../../editor-core/react";
import { Icon } from "../../../shared/ui/Icons";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { formatLength, type LengthUnit } from "../../../shared/ux/units";
import { alignToolOf, useAlignTool } from "../ux/align-state";
import {
  type AlignStage,
  COARSE_METHODS,
  completePairs,
  formatNormal,
  ICP_OBJECTIVES,
  landmarkPairs,
  landmarkPrompt,
  landmarkResiduals,
  landmarksProblem,
  MIN_LANDMARK_PAIRS,
  multistageStages,
  multistageWarning,
  planeToWorld,
  removeLastLandmark,
  startLandmarks,
} from "../ux/align-tools";

const length = (mm: number, units: LengthUnit) => (Number.isFinite(mm) ? formatLength(mm, units) : "Infinity");
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function AlignPanel() {
  const editor = useEditor();
  const runner = useCommandRunner(editor);
  const store = useScene();
  const [selection] = useSelection();
  const items = useDocument((s) => s.items);
  const units = useView((s) => s.units);
  const movingPick = useDocument((s) => s.alignPair.moving);
  const fixedPick = useDocument((s) => s.alignPair.fixed);
  const shown = useDocument((s) => s.symmetry);

  const transformState = editor.commands.transform.state;
  const maxIterations = useEditorStore(transformState, (s) => s.maxIterations);
  const overlap = useEditorStore(transformState, (s) => s.overlap);
  const maxDistance = useEditorStore(transformState, (s) => s.maxDistance);
  const allowScaling = useEditorStore(transformState, (s) => s.allowScaling);
  const rawCoarseMethod = useEditorStore(transformState, (s) => s.coarseMethod);
  const coarseMethod: "orientedBoundingBox" | "pcaCentroid" =
    rawCoarseMethod === "pcaCentroid" ? "pcaCentroid" : "orientedBoundingBox";
  const objective = useEditorStore(transformState, (s) => s.objective);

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

  const [icpBusy, setIcpBusy] = useState(false);
  const [icpError, setIcpError] = useState<string | null>(null);
  const [icpResult, setIcpResult] = useState<RegisterResult | null>(null);

  const [multiBusy, setMultiBusy] = useState(false);
  const [multiError, setMultiError] = useState<string | null>(null);
  const [multiReport, setMultiReport] = useState<{ stages: AlignStage[]; warning: string | null } | null>(null);

  const [marksBusy, setMarksBusy] = useState(false);
  const [marksError, setMarksError] = useState<string | null>(null);
  const [marksResult, setMarksResult] = useState<Pick<LandmarkAlignment, "rmse" | "scale"> & { residuals: number[] } | null>(null);

  const [symMeshPick, setSymMeshPick] = useState<MeshHandle | null>(null);
  const [symRunning, setSymRunning] = useState<"detect" | "mirror" | null>(null);
  const [symError, setSymError] = useState<string | null>(null);
  const [symMirrored, setSymMirrored] = useState(false);

  const resolvedMoving = resolveMesh(items, movingPick, selection);
  const resolvedFixed = pickDistinctMesh(items, resolvedMoving, fixedPick);
  const symMesh = resolveMesh(items, symMeshPick, selection);

  useEffect(() => {
    if (set !== null && (set.moving !== resolvedMoving || set.fixed !== resolvedFixed)) {
      align.set({ landmarks: null });
      setMarksResult(null);
    }
  }, [align, set, resolvedMoving, resolvedFixed]);

  useEffect(() => {
    if (set !== null && set.picking && otherToolArmed) {
      align.set({ landmarks: { ...set, picking: false } });
    }
  }, [align, set, otherToolArmed]);

  const anyBusy = runner.busy || icpBusy || multiBusy || marksBusy || symRunning !== null;
  const canIcp =
    !anyBusy &&
    resolvedMoving !== null &&
    resolvedFixed !== null &&
    resolvedMoving !== resolvedFixed &&
    editor.commands.transform.icpAlign.canExecute({ moving: resolvedMoving, fixed: resolvedFixed });
  const canMulti =
    !anyBusy &&
    resolvedMoving !== null &&
    resolvedFixed !== null &&
    resolvedMoving !== resolvedFixed &&
    editor.commands.transform.multistageAlign.canExecute({ moving: resolvedMoving, fixed: resolvedFixed });

  const pairs = set === null ? 0 : completePairs(set);
  const problem = set === null ? null : landmarksProblem(set);
  const canAlignMarks = !marksBusy && !runner.busy && set !== null && pairs >= MIN_LANDMARK_PAIRS && problem === null;

  const nameOf = (mesh: unknown) => items.find((i) => i.mesh === mesh)?.name ?? "";
  const indexOf = (mesh: unknown) => items.findIndex((i) => i.mesh === mesh);
  const picking = set?.picking === true;
  const movingLocked = items.some((i) => i.mesh === resolvedMoving && i.locked);

  const chooseMoving = (index: number) => editor.document.setAlignPair({ moving: items[index]?.mesh ?? null });
  const chooseFixed = (index: number) => editor.document.setAlignPair({ fixed: items[index]?.mesh ?? null });

  const readTransformError = (prevError: typeof runner.lastError, expectedId?: string): string | null => {
    const nextError = editor.runner.getSnapshot().lastError;
    if (
      nextError !== null &&
      nextError !== prevError &&
      (expectedId === undefined || nextError.id === expectedId)
    ) {
      return nextError.message;
    }
    return expectedId === undefined ? transformState.getSnapshot().error : null;
  };

  const runIcp = async () => {
    if (!canIcp || resolvedMoving === null || resolvedFixed === null) return;
    setIcpBusy(true);
    setIcpError(null);
    const prevError = editor.runner.getSnapshot().lastError;
    try {
      const r = await editor.commands.transform.icpAlign.execute({
        moving: resolvedMoving,
        fixed: resolvedFixed,
        maxIterations: Math.max(1, Math.round(maxIterations)),
        overlap: Math.max(0.05, Math.min(1, overlap)),
        maxDistance: maxDistance > 0 ? maxDistance : undefined,
      });
      if (r !== undefined) {
        setIcpResult(r);
      } else {
        const msg = readTransformError(prevError, "transform:icp-align");
        if (msg !== null) setIcpError(msg);
      }
    } catch (e) {
      setIcpError(errorText(e));
    } finally {
      setIcpBusy(false);
    }
  };

  const runMulti = async () => {
    if (!canMulti || resolvedMoving === null || resolvedFixed === null) return;
    setMultiBusy(true);
    setMultiError(null);
    const prevError = editor.runner.getSnapshot().lastError;
    try {
      const res = await editor.commands.transform.multistageAlign.execute({
        moving: resolvedMoving,
        fixed: resolvedFixed,
        coarseMethod,
        objective,
        maxIterations: Math.max(1, Math.round(maxIterations)),
        overlap: Math.max(0.05, Math.min(1, overlap)),
        maxDistance: maxDistance > 0 ? maxDistance : undefined,
      });
      if (res !== undefined) {
        setMultiReport({
          stages: multistageStages(coarseMethod, res.coarse, res.fine),
          warning: multistageWarning(res.coarse, res.fine),
        });
      } else {
        const msg = readTransformError(prevError);
        if (msg !== null) setMultiError(msg);
      }
    } catch (e) {
      setMultiError(errorText(e));
    } finally {
      setMultiBusy(false);
    }
  };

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
    chooseMoving(indexOf(resolvedMoving));
    chooseFixed(indexOf(resolvedFixed));
    const s = editor.toolState.getSnapshot();
    if (s.sculpt !== null) editor.toolState.setSculpt(null);
    if (s.maskPaint) editor.toolState.setMaskPaint(false);
    if (s.inspectTool !== null) editor.toolState.setInspectTool(null);
    s.interactionClaims.placementPick?.();
    editor.toolState.disarmWave6Tools();
    const current = align.getSnapshot().landmarks;
    const same = current !== null && current.moving === resolvedMoving && current.fixed === resolvedFixed;
    align.set({ landmarks: same ? { ...current, picking: true } : startLandmarks(resolvedMoving, resolvedFixed) });
    setMarksError(null);
  };

  const undoPoint = () => {
    const current = align.getSnapshot().landmarks;
    if (current !== null) {
      align.set({ landmarks: removeLastLandmark(current) });
    }
  };

  const clearMarks = () => {
    align.set({ landmarks: null });
    setMarksResult(null);
    setMarksError(null);
  };

  const runLandmarks = async () => {
    const current = align.getSnapshot().landmarks;
    if (!canAlignMarks || current === null) return;
    stopPicking();
    setMarksBusy(true);
    setMarksError(null);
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
        const msg = readTransformError(prevError);
        if (msg !== null) setMarksError(msg);
        return;
      }
      const residuals = landmarkResiduals(current, scene.matrix4(current.moving), scene.matrix4(current.fixed));
      setMarksResult({ rmse: r.rmse, scale: r.scale, residuals });
    } catch (e) {
      setMarksError(errorText(e));
    } finally {
      setMarksBusy(false);
    }
  };

  const detectSymmetry = async () => {
    if (symMesh === null || anyBusy || !editor.commands.transform.detectSymmetry.canExecute(symMesh)) return;
    setSymRunning("detect");
    setSymError(null);
    setSymMirrored(false);
    try {
      const result = await editor.commands.transform.detectSymmetry.execute(symMesh);
      if (result === undefined) {
        const cmdError = transformState.getSnapshot().error;
        if (cmdError !== null) setSymError(cmdError);
      }
    } catch (e) {
      setSymError(errorText(e));
    } finally {
      setSymRunning(null);
    }
  };

  const mirrorSymmetry = async () => {
    const plane = editor.document.getSnapshot().symmetry;
    if (plane === null || anyBusy || !editor.commands.transform.mirrorAcrossSymmetry.canExecute({ plane })) return;
    setSymRunning("mirror");
    setSymError(null);
    try {
      const ok = await editor.commands.transform.mirrorAcrossSymmetry.execute({ plane });
      if (ok === true) {
        setSymMirrored(true);
      } else if (ok === undefined) {
        const cmdError = transformState.getSnapshot().error;
        if (cmdError !== null) setSymError(cmdError);
      }
    } catch (e) {
      setSymError(errorText(e));
    } finally {
      setSymRunning(null);
    }
  };

  const clearSymmetry = () => {
    editor.commands.transform.clearSymmetry();
    setSymMirrored(false);
    setSymError(null);
  };

  let worldNormal: Vec3 | null = null;
  if (shown !== null) {
    try {
      worldNormal = planeToWorld(store.scene.matrix4(shown.mesh), shown.point, shown.normal).normal;
    } catch {
      // Removed meanwhile: EditorDocument clears the plane atomically.
    }
  }

  // Interactive UI-mode toggle only; headless multistage/symmetry commands execute via `editor.commands.transform`.
  useRegisterCommands({
    "align:landmarks-pick": () => {
      if (!(anyBusy || resolvedMoving === null || resolvedFixed === null || (movingLocked && !picking))) {
        pickPairs();
      }
    },
  });

  return (
    <section className="panel align-panel" aria-label="Registration" data-panel="align">
      <header className="panel-head">
        <h2>Align</h2>
      </header>

      {items.length < 2 ? (
        <p className="muted">Load at least two meshes to run rigid ICP registration.</p>
      ) : (
        <>
          <div className="op modeling-card">
            <div className="picker">
              <span>M</span>
              <select
                aria-label="Moving mesh"
                data-align-moving
                value={resolvedMoving === null ? "" : String(indexOf(resolvedMoving))}
                disabled={anyBusy}
                onChange={(e) => chooseMoving(Number(e.currentTarget.value))}
              >
                {items.map((it, idx) => (
                  <option key={it.id} value={String(idx)}>
                    {it.name} (moving)
                  </option>
                ))}
              </select>
            </div>
            <div className="picker">
              <span>F</span>
              <select
                aria-label="Fixed mesh"
                data-align-fixed
                value={resolvedFixed === null ? "" : String(indexOf(resolvedFixed))}
                disabled={anyBusy}
                onChange={(e) => chooseFixed(Number(e.currentTarget.value))}
              >
                {items.map((it, idx) => (
                  <option key={it.id} value={String(idx)}>
                    {it.name} (fixed)
                  </option>
                ))}
              </select>
            </div>

            {/* Visual Align Action Cards (#297) */}
            <div className="align-quick-cards" role="group" aria-label="Quick align actions">
              <button
                type="button"
                className="primary visual-action-card"
                data-align-run
                disabled={!canIcp || anyBusy}
                onClick={() => void runIcp()}
              >
                <Icon name="target" size={16} />
                <span>{icpBusy || runner.busy ? "Aligning…" : "Auto ICP Align"}</span>
              </button>
              <button
                type="button"
                className="visual-action-card"
                data-align-card="coarse-icp"
                disabled={!canMulti || anyBusy || movingLocked}
                onClick={() => void runMulti()}
              >
                <Icon name="wand" size={16} />
                <span>Coarse + ICP</span>
              </button>
            </div>

            <details className="inspect-accordion">
              <summary>Advanced ICP Settings</summary>
              <div className="op-row">
                <label className="field">
                  maxIterations
                  <input
                    type="number"
                    min={1}
                    max={500}
                    step={5}
                    aria-label="Max iterations"
                    data-align-iterations
                    value={maxIterations}
                    disabled={anyBusy}
                    onChange={(e) =>
                      editor.commands.transform.patch({
                        maxIterations: Math.max(1, Math.round(Number(e.currentTarget.value) || 1)),
                      })
                    }
                  />
                </label>
                <label className="field">
                  overlap
                  <input
                    type="number"
                    min={0.05}
                    max={1}
                    step={0.05}
                    aria-label="Expected overlap"
                    data-align-overlap
                    value={overlap}
                    disabled={anyBusy}
                    onChange={(e) =>
                      editor.commands.transform.patch({
                        overlap: Math.max(0.05, Math.min(1, Number(e.currentTarget.value) || 1)),
                      })
                    }
                  />
                </label>
              </div>
              <label className="field">
                maxDistance ({units})
                <LengthInput
                  aria-label="Max correspondence distance"
                  data-align-max-distance
                  min={0}
                  mm={maxDistance}
                  unit={units}
                  onMm={(mm) => editor.commands.transform.patch({ maxDistance: Math.max(0, mm) })}
                />
              </label>
            </details>
          </div>

          {icpError !== null ? (
            <p className="report error" data-align-error>
              {icpError}
            </p>
          ) : null}

          {icpResult !== null ? (
            <div className="report" data-align-report>
              <div>
                <strong>Status:</strong> <span data-align-status>{icpResult.status}</span> (
                {icpResult.converged ? "converged" : "not converged"})
              </div>
              <div>
                <strong>RMSE:</strong> <span data-align-rmse>{length(icpResult.rmse, units)}</span>
                {" · "}
                <strong>Iterations:</strong> <span data-align-iters>{icpResult.iterations}</span>
              </div>
            </div>
          ) : null}

          <div className="op" data-align-multistage>
            <h3>Coarse + ICP</h3>
            <label className="field">
              Coarse
              <select
                aria-label="Coarse pre-alignment"
                data-align-coarse
                value={coarseMethod}
                disabled={anyBusy}
                onChange={(e) =>
                  editor.commands.transform.patch({
                    coarseMethod: e.currentTarget.value as "orientedBoundingBox" | "pcaCentroid",
                  })
                }
              >
                {COARSE_METHODS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Metric
              <select
                aria-label="ICP metric"
                data-align-objective
                value={objective}
                disabled={anyBusy}
                onChange={(e) =>
                  editor.commands.transform.patch({
                    objective: e.currentTarget.value as typeof objective,
                  })
                }
              >
                {ICP_OBJECTIVES.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              data-align-action="multistage-run"
              disabled={!canMulti || anyBusy || movingLocked}
              title="Pre-align by the meshes' shapes, then refine with ICP (the ICP options above), as one undo step"
              onClick={() => void runMulti()}
            >
              {multiBusy || runner.busy ? "Aligning..." : "Coarse + ICP"}
            </button>
            {multiError !== null ? (
              <p className="report error" data-align-multistage-error>
                {multiError}
              </p>
            ) : null}
            {multiReport !== null ? (
              <div className="report" data-align-multistage-report>
                {multiReport.stages.map((s) => (
                  <div key={s.label} data-align-stage={s.status === null ? "coarse" : "icp"}>
                    <strong>{s.label}:</strong> RMSE <span data-align-stage-rmse>{length(s.rmse, units)}</span> ·{" "}
                    {s.iterations} {s.iterations === 1 ? "iteration" : "iterations"}
                    {s.status !== null ? ` · ${s.status}` : ""}
                  </div>
                ))}
                {multiReport.warning !== null ? (
                  <div className="error" data-align-multistage-warning>
                    {multiReport.warning}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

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
            <button
              type="button"
              data-align-action="landmarks-clear"
              disabled={anyBusy || set === null}
              onClick={clearMarks}
            >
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
              disabled={!canAlignMarks || anyBusy || movingLocked}
              title={`Move the moving mesh so its points meet their matches (at least ${MIN_LANDMARK_PAIRS} pairs), as one undo step`}
              onClick={() => void runLandmarks()}
            >
              {marksBusy || runner.busy ? "Aligning..." : `Align ${pairs} Pairs`}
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
            {marksError !== null ? (
              <p className="report error" data-align-landmark-error>
                {marksError}
              </p>
            ) : null}
            {marksResult !== null ? (
              <div className="report" data-align-landmark-report>
                <div>
                  <strong>RMSE:</strong> <span data-align-landmark-rmse>{length(marksResult.rmse, units)}</span>
                  {marksResult.scale !== 1 ? (
                    <>
                      {" · "}
                      <strong>Scale:</strong> <span data-align-landmark-scale-factor>{marksResult.scale.toFixed(4)}</span>
                    </>
                  ) : null}
                </div>
                <ol className="align-residuals" data-align-landmark-residuals>
                  {marksResult.residuals.map((r, i) => (
                    <li key={i}>{length(r, units)}</li>
                  ))}
                </ol>
              </div>
            ) : null}
          </div>
        </>
      )}

      {items.length > 0 ? (
        <div className="op" data-align-symmetry>
          <h3>Symmetry Plane</h3>
          <label className="field">
            Mesh
            <select
              aria-label="Symmetry mesh"
              data-align-symmetry-mesh
              value={symMesh === null ? "" : String(indexOf(symMesh))}
              disabled={anyBusy}
              onChange={(e) => setSymMeshPick(items[Number(e.currentTarget.value)]?.mesh ?? null)}
            >
              {items.map((it, idx) => (
                <option key={it.id} value={String(idx)}>
                  {it.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            data-align-action="symmetry-detect"
            disabled={anyBusy || symMesh === null}
            title="Find the plane the mesh is most nearly a mirror image across, and draw it"
            onClick={() => void detectSymmetry()}
          >
            {symRunning === "detect" ? "Detecting..." : "Detect"}
          </button>
          <button
            type="button"
            data-align-action="symmetry-mirror"
            disabled={anyBusy || shown === null}
            title="Mirror the plane's mesh across the plane, as one undo step"
            onClick={() => void mirrorSymmetry()}
          >
            {symRunning === "mirror" ? "Mirroring..." : "Mirror Across Plane"}
          </button>
          <button type="button" data-align-action="symmetry-clear" disabled={shown === null} onClick={clearSymmetry}>
            Hide
          </button>
          {symError !== null ? (
            <p className="report error" data-align-symmetry-error>
              {symError}
            </p>
          ) : null}
          {shown !== null ? (
            <div className="report" data-align-symmetry-report>
              <div>
                <strong>Plane on {nameOf(shown.mesh)}:</strong> normal{" "}
                <span data-align-symmetry-normal>{formatNormal(worldNormal ?? shown.normal)}</span>
              </div>
              <div>
                <strong>Fit error:</strong> <span data-align-symmetry-error-rms>{length(shown.errorRms, units)}</span>
                {" · "}
                <strong>Score:</strong> <span data-align-symmetry-score>{shown.score.toFixed(3)}</span>
              </div>
              {symMirrored ? <div data-align-symmetry-mirrored>Mirrored across the plane.</div> : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
