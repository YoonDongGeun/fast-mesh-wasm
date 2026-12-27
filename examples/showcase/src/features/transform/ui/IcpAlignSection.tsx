// Which mesh moves onto which, and rigid ICP from where they are, with its
// settings: Coarse + ICP goes by those too.
import type { MeshHandle } from "fast-mesh-wasm";
import { useCommandRunner, useDocument, useEditor, useTool, useToolPanel, useView } from "../../../editor-core/react";
import { Icon } from "../../../shared/ui/Icons";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { ReportLine } from "../../../shared/ui/ReportLine";
import { AlignTool } from "../tools/align-tool";
import { formatDistance } from "../ux/align-tools";

export function IcpAlignSection() {
  const { document } = useEditor();
  const tool = useTool(AlignTool);
  const { icp: fit, maxDistance, maxIterations, overlap, report } = useToolPanel(tool);
  const { activeId, busy } = useCommandRunner();
  const items = useDocument((s) => s.items);
  const units = useView((s) => s.units);
  const { icp, coarseIcp } = tool.commands;

  const indexOf = (mesh: MeshHandle | undefined) => String(items.findIndex((item) => item.mesh === mesh));
  const meshAt = (index: string) => items[Number(index)]?.mesh ?? null;
  const options = (role: string) =>
    items.map((item, index) => (
      <option key={item.id} value={String(index)}>
        {item.name} ({role})
      </option>
    ));

  return (
    <>
      <div className="op modeling-card">
        <div className="picker">
          <span>M</span>
          <select
            aria-label="Moving mesh"
            data-align-moving
            value={indexOf(tool.pair?.item.mesh)}
            disabled={busy}
            onChange={(e) => document.setAlignPair({ moving: meshAt(e.currentTarget.value) })}
          >
            {options("moving")}
          </select>
        </div>
        <div className="picker">
          <span>F</span>
          <select
            aria-label="Fixed mesh"
            data-align-fixed
            value={indexOf(tool.pair?.fixed)}
            disabled={busy}
            onChange={(e) => document.setAlignPair({ fixed: meshAt(e.currentTarget.value) })}
          >
            {options("fixed")}
          </select>
        </div>

        {/* Visual Align Action Cards (#297) */}
        <div className="align-quick-cards" role="group" aria-label="Quick align actions">
          <button
            type="button"
            className="primary visual-action-card"
            data-align-run
            disabled={!icp.canExecute()}
            onClick={() => void icp.execute()}
          >
            <Icon name="target" size={16} />
            <span>{activeId === icp.id ? "Aligning…" : "Auto ICP Align"}</span>
          </button>
          <button
            type="button"
            className="visual-action-card"
            data-align-card="coarse-icp"
            disabled={!coarseIcp.canExecute()}
            onClick={() => void coarseIcp.execute()}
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
                disabled={busy}
                onChange={(e) =>
                  tool.set({ maxIterations: Math.max(1, Math.round(Number(e.currentTarget.value) || 1)) })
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
                disabled={busy}
                onChange={(e) =>
                  tool.set({ overlap: Math.max(0.05, Math.min(1, Number(e.currentTarget.value) || 1)) })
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
              onMm={(mm) => tool.set({ maxDistance: Math.max(0, mm) })}
            />
          </label>
        </details>
      </div>

      <ReportLine report={report} of={[icp]} />
      {fit !== null ? (
        <div className="report" data-align-report>
          <div>
            <strong>Status:</strong> <span data-align-status>{fit.status}</span> (
            {fit.converged ? "converged" : "not converged"})
          </div>
          <div>
            <strong>RMSE:</strong> <span data-align-rmse>{formatDistance(fit.rmse, units)}</span>
            {" · "}
            <strong>Iterations:</strong> <span data-align-iters>{fit.iterations}</span>
          </div>
        </div>
      ) : null}
    </>
  );
}
