import type { DiagnosticShadingMode, InspectTool } from "../../../app/state/app-state";
import { focusElement } from "../../ux/panel-triggers";
import { INSPECT_TOOLS, type useRibbon } from "../../ux/use-ribbon";

type RibbonState = ReturnType<typeof useRibbon>;

export interface InspectTabProps {
  inspectTool: InspectTool | null;
  shadingMode: DiagnosticShadingMode;
  onToggleInspectTool: RibbonState["toggleInspectTool"];
  onToggleShading: RibbonState["toggleShading"];
}

export function InspectTab(props: InspectTabProps) {
  const { inspectTool, shadingMode, onToggleInspectTool, onToggleShading } = props;
  return (
    <div className="ribbon-strip">
      <div className="group">
        {INSPECT_TOOLS.map(([toolId, label]) => (
          <button
            key={toolId}
            type="button"
            aria-pressed={inspectTool === toolId}
            onClick={() => onToggleInspectTool(toolId)}
          >
            {label}
          </button>
        ))}
        <button type="button" data-ribbon-focus="fit" onClick={() => focusElement("[data-inspect-primitive-fit]")}>
          Fit Primitive
        </button>
        <button type="button" data-ribbon-focus="contours" onClick={() => focusElement("[data-inspect-contours]")}>
          Contours
        </button>
        <button type="button" data-ribbon-focus="maps" onClick={() => focusElement("[data-inspect-maps]")}>
          Maps
        </button>
        <button type="button" data-ribbon-focus="geodesic" onClick={() => focusElement("[data-inspect-geodesic]")}>
          Geodesic
        </button>
        <button type="button" data-ribbon-focus="polylines" onClick={() => focusElement("[data-panel='polylines']")}>
          Polylines
        </button>
        <button
          type="button"
          aria-pressed={shadingMode === "backfaceWarning"}
          onClick={() => onToggleShading("backfaceWarning")}
        >
          Backface Check
        </button>
      </div>
    </div>
  );
}
