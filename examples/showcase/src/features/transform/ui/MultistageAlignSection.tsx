// Coarse + ICP: the meshes are laid on one another by their shapes, and ICP goes on
// from there.
import { useCommandRunner, useTool, useToolPanel, useView } from "../../../editor-core/react";
import { ReportLine } from "../../../shared/ui/ReportLine";
import { AlignTool, type AlignSettings } from "../tools/align-tool";
import { COARSE_METHODS, formatDistance, ICP_OBJECTIVES } from "../ux/align-tools";

export function MultistageAlignSection() {
  const tool = useTool(AlignTool);
  const { coarseMethod, multistage, objective, report } = useToolPanel(tool);
  const { activeId, busy } = useCommandRunner();
  const units = useView((s) => s.units);
  const { coarseIcp } = tool.commands;

  return (
    <div className="op" data-align-multistage>
      <h3>Coarse + ICP</h3>
      <label className="field">
        Coarse
        <select
          aria-label="Coarse pre-alignment"
          data-align-coarse
          value={coarseMethod}
          disabled={busy}
          onChange={(e) => tool.set({ coarseMethod: e.currentTarget.value as AlignSettings["coarseMethod"] })}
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
          disabled={busy}
          onChange={(e) => tool.set({ objective: e.currentTarget.value as AlignSettings["objective"] })}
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
        disabled={!coarseIcp.canExecute()}
        title="Pre-align by the meshes' shapes, then refine with ICP (the ICP options above), as one undo step"
        onClick={() => void coarseIcp.execute()}
      >
        {activeId === coarseIcp.id ? "Aligning..." : "Coarse + ICP"}
      </button>
      <ReportLine report={report} of={[coarseIcp]} />
      {multistage !== null ? (
        <div className="report" data-align-multistage-report>
          {multistage.stages.map((s) => (
            <div key={s.label} data-align-stage={s.status === null ? "coarse" : "icp"}>
              <strong>{s.label}:</strong> RMSE <span data-align-stage-rmse>{formatDistance(s.rmse, units)}</span> ·{" "}
              {s.iterations} {s.iterations === 1 ? "iteration" : "iterations"}
              {s.status !== null ? ` · ${s.status}` : ""}
            </div>
          ))}
          {multistage.warning !== null ? (
            <div className="error" data-align-multistage-warning>
              {multistage.warning}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
