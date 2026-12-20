// Coarse + ICP multistage registration section for `AlignPanel`.
import type { MeshHandle } from "fast-mesh-wasm";
import { type MutableRefObject, useState } from "react";
import { useEditor, useEditorStore } from "../../../editor-core/react";
import { formatLength, type LengthUnit } from "../../../shared/ux/units";
import {
  type AlignStage,
  COARSE_METHODS,
  ICP_OBJECTIVES,
  multistageStages,
  multistageWarning,
} from "../ux/align-tools";

const length = (mm: number, units: LengthUnit) => (Number.isFinite(mm) ? formatLength(mm, units) : "Infinity");
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface MultistageAlignSectionProps {
  units: LengthUnit;
  resolvedMoving: MeshHandle | null;
  resolvedFixed: MeshHandle | null;
  movingLocked: boolean;
  anyBusy: boolean;
  runnerBusy: boolean;
  canRun: boolean;
  runRef: MutableRefObject<(() => void) | null>;
  onBusyChange: (busy: boolean) => void;
}

export function MultistageAlignSection(props: MultistageAlignSectionProps) {
  const { units, resolvedMoving, resolvedFixed, movingLocked, anyBusy, runnerBusy, canRun, runRef, onBusyChange } = props;
  const editor = useEditor();
  const transformState = editor.commands.transform.state;
  const maxIterations = useEditorStore(transformState, (s) => s.maxIterations);
  const overlap = useEditorStore(transformState, (s) => s.overlap);
  const maxDistance = useEditorStore(transformState, (s) => s.maxDistance);
  const rawCoarseMethod = useEditorStore(transformState, (s) => s.coarseMethod);
  const coarseMethod: "orientedBoundingBox" | "pcaCentroid" =
    rawCoarseMethod === "pcaCentroid" ? "pcaCentroid" : "orientedBoundingBox";
  const objective = useEditorStore(transformState, (s) => s.objective);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<{ stages: AlignStage[]; warning: string | null } | null>(null);

  const runMulti = async () => {
    if (!canRun || resolvedMoving === null || resolvedFixed === null) return;
    setBusy(true);
    onBusyChange(true);
    setError(null);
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
        setReport({
          stages: multistageStages(coarseMethod, res.coarse, res.fine),
          warning: multistageWarning(res.coarse, res.fine),
        });
      } else {
        const nextError = editor.runner.getSnapshot().lastError;
        const msg =
          nextError !== null && nextError !== prevError
            ? nextError.message
            : transformState.getSnapshot().error;
        if (msg !== null) setError(msg);
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
      onBusyChange(false);
    }
  };

  runRef.current = () => {
    void runMulti();
  };

  return (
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
        disabled={!canRun || anyBusy || movingLocked}
        title="Pre-align by the meshes' shapes, then refine with ICP (the ICP options above), as one undo step"
        onClick={() => void runMulti()}
      >
        {busy || runnerBusy ? "Aligning..." : "Coarse + ICP"}
      </button>
      {error !== null ? (
        <p className="report error" data-align-multistage-error>
          {error}
        </p>
      ) : null}
      {report !== null ? (
        <div className="report" data-align-multistage-report>
          {report.stages.map((s) => (
            <div key={s.label} data-align-stage={s.status === null ? "coarse" : "icp"}>
              <strong>{s.label}:</strong> RMSE <span data-align-stage-rmse>{length(s.rmse, units)}</span> ·{" "}
              {s.iterations} {s.iterations === 1 ? "iteration" : "iterations"}
              {s.status !== null ? ` · ${s.status}` : ""}
            </div>
          ))}
          {report.warning !== null ? (
            <div className="error" data-align-multistage-warning>
              {report.warning}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
