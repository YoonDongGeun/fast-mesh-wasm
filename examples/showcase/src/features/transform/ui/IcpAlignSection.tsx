// Rigid ICP registration section for `AlignPanel`: moving/fixed pickers,
// quick action cards, advanced ICP parameters, and run/report readout.
import type { MeshHandle, RegisterResult } from "fast-mesh-wasm";
import { useState } from "react";
import type { Item } from "../../../editor-core/document/editor-document";
import { useEditor, useEditorStore } from "../../../editor-core/react";
import { Icon } from "../../../shared/ui/Icons";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { formatLength, type LengthUnit } from "../../../shared/ux/units";

const length = (mm: number, units: LengthUnit) => (Number.isFinite(mm) ? formatLength(mm, units) : "Infinity");
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface IcpAlignSectionProps {
  items: readonly Item[];
  units: LengthUnit;
  resolvedMoving: MeshHandle | null;
  resolvedFixed: MeshHandle | null;
  movingLocked: boolean;
  anyBusy: boolean;
  runnerBusy: boolean;
  canMulti: boolean;
  onRunMulti: () => void;
  onBusyChange: (busy: boolean) => void;
}

export function IcpAlignSection(props: IcpAlignSectionProps) {
  const {
    items,
    units,
    resolvedMoving,
    resolvedFixed,
    movingLocked,
    anyBusy,
    runnerBusy,
    canMulti,
    onRunMulti,
    onBusyChange,
  } = props;
  const editor = useEditor();
  const transformState = editor.commands.transform.state;
  const maxIterations = useEditorStore(transformState, (s) => s.maxIterations);
  const overlap = useEditorStore(transformState, (s) => s.overlap);
  const maxDistance = useEditorStore(transformState, (s) => s.maxDistance);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RegisterResult | null>(null);

  const indexOf = (mesh: unknown) => items.findIndex((i) => i.mesh === mesh);
  const canRun =
    !anyBusy &&
    resolvedMoving !== null &&
    resolvedFixed !== null &&
    resolvedMoving !== resolvedFixed &&
    editor.commands.transform.icpAlign.canExecute({ moving: resolvedMoving, fixed: resolvedFixed });

  const runIcp = async () => {
    if (!canRun || resolvedMoving === null || resolvedFixed === null) return;
    setBusy(true);
    onBusyChange(true);
    setError(null);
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
        setResult(r);
      } else {
        const nextError = editor.runner.getSnapshot().lastError;
        if (nextError !== null && nextError !== prevError && nextError.id === "transform:icp-align") {
          setError(nextError.message);
        }
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
      onBusyChange(false);
    }
  };

  return (
    <>
      <div className="op modeling-card">
        <div className="picker">
          <span>M</span>
          <select
            aria-label="Moving mesh"
            data-align-moving
            value={resolvedMoving === null ? "" : String(indexOf(resolvedMoving))}
            disabled={anyBusy}
            onChange={(e) => editor.document.setAlignPair({ moving: items[Number(e.currentTarget.value)]?.mesh ?? null })}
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
            onChange={(e) => editor.document.setAlignPair({ fixed: items[Number(e.currentTarget.value)]?.mesh ?? null })}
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
            disabled={!canRun || anyBusy}
            onClick={() => void runIcp()}
          >
            <Icon name="target" size={16} />
            <span>{busy || runnerBusy ? "Aligning…" : "Auto ICP Align"}</span>
          </button>
          <button
            type="button"
            className="visual-action-card"
            data-align-card="coarse-icp"
            disabled={!canMulti || anyBusy || movingLocked}
            onClick={onRunMulti}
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

      {error !== null ? (
        <p className="report error" data-align-error>
          {error}
        </p>
      ) : null}

      {result !== null ? (
        <div className="report" data-align-report>
          <div>
            <strong>Status:</strong> <span data-align-status>{result.status}</span> (
            {result.converged ? "converged" : "not converged"})
          </div>
          <div>
            <strong>RMSE:</strong> <span data-align-rmse>{length(result.rmse, units)}</span>
            {" · "}
            <strong>Iterations:</strong> <span data-align-iters>{result.iterations}</span>
          </div>
        </div>
      ) : null}
    </>
  );
}
