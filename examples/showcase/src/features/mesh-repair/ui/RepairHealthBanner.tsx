// Health summary banner with 1-click 3D overlay highlight badges (#295).
import { useEditor, useToolState } from "../../../editor-core/react";
import type { Item } from "../../../editor-core/state/types";
import type { AnalysisSummary } from "../ux/repair-summary";

export function RepairHealthBanner(props: {
  item: Item;
  summary: AnalysisSummary | null;
  issueCount: number;
  analyzing: boolean;
  selfIntersects: boolean | null;
  checkSelfIntersections: boolean;
  onAnalyze: () => void;
  onToggleSelfIntersections: (on: boolean) => void;
}) {
  const {
    item,
    summary: s,
    issueCount,
    analyzing,
    selfIntersects,
    checkSelfIntersections,
    onAnalyze,
    onToggleSelfIntersections,
  } = props;
  const editor = useEditor();
  const repairOverlays = useToolState((snap) => snap.repairOverlays);
  const healerOverlays = useToolState((snap) => snap.healerOverlays);

  const hasIssues = issueCount > 0;
  const nmCount = s ? s.nonManifoldEdges + s.nonManifoldVertices + s.pinchVertices : 0;
  const degCount = s ? s.degenerate + s.duplicate : 0;
  const shellCount = s ? s.components.length : 0;

  return (
    <div
      className={`repair-health-banner${s === null ? " is-pending" : hasIssues ? " is-warn" : " is-ok"}`}
      data-repair-health={s === null ? "pending" : hasIssues ? "issues" : "healthy"}
    >
      <div className="repair-health-top">
        <div className="repair-health-meta">
          <span className="repair-health-mesh" title={item.name}>
            {item.name}
          </span>
          <span className="repair-health-status">
            {s === null
              ? analyzing
                ? "Analysing mesh…"
                : "Not analysed yet"
              : hasIssues
                ? `${issueCount} ${issueCount === 1 ? "issue" : "issues"} detected`
                : "Watertight & Manifold"}
          </span>
        </div>
        <button
          type="button"
          className="repair-reanalyze-btn"
          data-repair-op="analyze"
          onClick={onAnalyze}
          disabled={analyzing}
          title="Re-run topology and defect analysis"
        >
          {analyzing ? "…" : "Analyze"}
        </button>
      </div>
      {s !== null ? (
        <div className="repair-health-badges" role="group" aria-label="Mesh health summary badges">
          <button
            type="button"
            className={`repair-health-badge${s.holes.length > 0 ? " is-warn" : " is-ok"}`}
            data-repair-health-badge="holes"
            aria-pressed={repairOverlays.holes}
            title="Toggle 3D hole boundary highlight overlay"
            onClick={() => editor.toolState.setRepairOverlay("holes", !repairOverlays.holes)}
          >
            <span className="repair-badge-label">Holes</span>
            <strong className="repair-badge-val">{s.holes.length}</strong>
          </button>
          <button
            type="button"
            className={`repair-health-badge${nmCount > 0 ? " is-warn" : " is-ok"}`}
            data-repair-health-badge="nonManifold"
            aria-pressed={repairOverlays.nonManifold}
            title="Toggle 3D non-manifold highlight overlay"
            onClick={() => editor.toolState.setRepairOverlay("nonManifold", !repairOverlays.nonManifold)}
          >
            <span className="repair-badge-label">Non-Manifold</span>
            <strong className="repair-badge-val">{nmCount}</strong>
          </button>
          <button
            type="button"
            className={`repair-health-badge${selfIntersects ? " is-warn" : " is-ok"}`}
            data-repair-health-badge="selfIntersections"
            aria-pressed={healerOverlays.selfIntersections}
            title="Toggle 3D self-intersection highlight overlay"
            onClick={() => {
              if (!checkSelfIntersections) {
                onToggleSelfIntersections(true);
              }
              editor.toolState.setHealerOverlay("selfIntersections", !healerOverlays.selfIntersections);
            }}
          >
            <span className="repair-badge-label">Self-Int</span>
            <strong className="repair-badge-val">
              {selfIntersects === null ? "?" : selfIntersects ? "Yes" : "0"}
            </strong>
          </button>
          <button
            type="button"
            className={`repair-health-badge${degCount > 0 ? " is-warn" : " is-ok"}`}
            data-repair-health-badge="degenerate"
            aria-pressed={repairOverlays.degenerate}
            title="Toggle 3D degenerate triangle highlight overlay"
            onClick={() => editor.toolState.setRepairOverlay("degenerate", !repairOverlays.degenerate)}
          >
            <span className="repair-badge-label">Degenerate</span>
            <strong className="repair-badge-val">{degCount}</strong>
          </button>
          <button
            type="button"
            className={`repair-health-badge${shellCount > 1 ? " is-warn" : " is-ok"}`}
            data-repair-health-badge="shells"
            aria-pressed={repairOverlays.components}
            title="Toggle 3D disconnected shell highlight overlay"
            onClick={() => editor.toolState.setRepairOverlay("components", !repairOverlays.components)}
          >
            <span className="repair-badge-label">Shells</span>
            <strong className="repair-badge-val">{shellCount}</strong>
          </button>
        </div>
      ) : null}
    </div>
  );
}
