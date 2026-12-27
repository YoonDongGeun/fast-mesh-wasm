// The convex hull: which meshes it goes around.
import { useTool, useToolPanel } from "../../../editor-core/react";
import { ReportLine } from "../../../shared/ui/ReportLine";
import { ConvexHullTool } from "../tools/convex-hull-tool";
import type { ModelingSectionProps } from "./modeling-section";

export function ConvexHullSection({ activeItem, disabled, showHeading }: ModelingSectionProps) {
  const tool = useTool(ConvexHullTool);
  const { report } = useToolPanel(tool);
  const { sources } = tool;
  const { hull } = tool.commands;

  return (
    <div className="op modeling-card" data-modeling-hull-section>
      {showHeading ? <h3>Convex Hull</h3> : null}
      <p className="muted small" data-modeling-hull-sources>
        {sources.length > 1
          ? `Hull of ${sources.length} selected meshes, as a new mesh.`
          : `Hull of ${activeItem?.name ?? "the selection"}, as a new mesh. Shift-click to add meshes.`}
      </p>
      <button
        type="button"
        className="primary modeling-primary-cta"
        data-modeling-hull-run
        disabled={disabled || !hull.canExecute()}
        onClick={() => void hull.execute()}
      >
        Convex Hull
      </button>
      <ReportLine report={report} />
    </div>
  );
}
