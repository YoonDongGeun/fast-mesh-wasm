import type { MeshHandle } from "fast-mesh-wasm";
import type { AppState, DiagnosticShadingMode } from "../../../app/state/app-state";
import { PLACEMENT_COMMANDS } from "../../../features/transform/ux/placement-picks";
import { DIAGNOSTIC_SHADING_OPTIONS } from "../../../features/view/ui/shading";
import type { GizmoMode } from "../../../viewport/ui/Viewport";
import { triggerClick } from "../../ux/panel-triggers";
import { FACE_SELECT_TOOLS, type useRibbon } from "../../ux/use-ribbon";

type RibbonState = ReturnType<typeof useRibbon>;

export interface SelectTabProps {
  app: AppState;
  mode: GizmoMode;
  selection: MeshHandle | null;
  hasItems: boolean;
  ortho: boolean;
  faceSelectTool: RibbonState["faceSelectTool"];
  shadingMode: DiagnosticShadingMode;
  onPickMode: RibbonState["pickMode"];
  onFocusSelection: () => void;
  onClearSelection: () => void;
  onToggleFaceSelectTool: RibbonState["toggleFaceSelectTool"];
}

export function SelectTab(props: SelectTabProps) {
  const {
    app,
    mode,
    selection,
    hasItems,
    ortho,
    faceSelectTool,
    shadingMode,
    onPickMode,
    onFocusSelection,
    onClearSelection,
    onToggleFaceSelectTool,
  } = props;
  return (
    <div className="ribbon-strip">
      <div className="group">
        <button type="button" aria-pressed={mode === "translate"} onClick={() => onPickMode("translate")}>
          Move (T)
        </button>
        <button type="button" aria-pressed={mode === "rotate"} onClick={() => onPickMode("rotate")}>
          Rotate (R)
        </button>
        <button type="button" aria-pressed={mode === "scale"} onClick={() => onPickMode("scale")}>
          Scale (S)
        </button>
        <button type="button" disabled={selection === null} onClick={onFocusSelection}>
          Focus (F)
        </button>
        <button type="button" disabled={selection === null} onClick={onClearSelection}>
          Deselect
        </button>
        <button
          type="button"
          aria-pressed={ortho}
          onClick={() => app.toggleCameraProjection()}
        >
          {ortho ? "Orthographic" : "Perspective"}
        </button>
      </div>
      <div className="group" aria-label="Face selection">
        {FACE_SELECT_TOOLS.map(([toolId, label]) => (
          <button
            key={toolId}
            type="button"
            data-ribbon-select-tool={toolId}
            aria-pressed={faceSelectTool === toolId}
            onClick={() => onToggleFaceSelectTool(toolId)}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          data-ribbon-select-clear
          disabled={!hasItems}
          onClick={() => triggerClick('[data-select-action="clear"]')}
        >
          Clear Faces
        </button>
      </div>
      <div className="group" aria-label="Placement">
        {PLACEMENT_COMMANDS.filter((c) => c.shelf).map((c) => (
          <button
            key={c.action}
            type="button"
            data-ribbon-placement={c.action}
            disabled={selection === null}
            onClick={() => triggerClick(`[data-placement-action="${c.action}"]`)}
          >
            {c.short}
          </button>
        ))}
      </div>
      <div className="group ribbon-shading-strip" aria-label="Diagnostic shading">
        {DIAGNOSTIC_SHADING_OPTIONS.map((opt) => (
          <button
            key={opt.mode}
            type="button"
            data-ribbon-shading={opt.mode}
            aria-pressed={shadingMode === opt.mode}
            title={opt.title}
            onClick={() => app.setShadingMode(opt.mode)}
          >
            {opt.shortLabel}
          </button>
        ))}
      </div>
    </div>
  );
}
