// Compact floating quick-action toolbar at the top-center
// of the 3D viewport (#297): instant 1-click mode switches for Select, Move,
// Rotate, Scale, Brush (Sculpt), Segment, Measure, Wireframe, and Reset Camera.
import { useEditor, useStoreSlice, useToolViewport } from "../../editor-core/react";
import { Icon } from "../../shared/ui/Icons";
import type { GizmoMode } from "../../viewport/ui/Viewport";

export function ViewportQuickBar(props: {
  mode: GizmoMode;
  wireframe: boolean;
  onSetMode: (mode: GizmoMode) => void;
  onResetView: () => void;
}) {
  const { mode, wireframe, onSetMode, onResetView } = props;
  const editor = useEditor();
  const activeTool = useStoreSlice(editor.toolbox, (s) => s.tool);
  const { hidesGizmo } = useToolViewport();

  const activateGizmo = (next: GizmoMode) => {
    editor.leaveSubTool((viewport) => viewport.hidesGizmo);
    onSetMode(next);
  };
  /** The brush that was on last, or the first. */
  const activateBrush = () => editor.openTool("sculpt", editor.toolbox.lastSubTool("sculpt") ?? "inflate");

  return (
    <div
      className="viewport-quick-bar"
      role="toolbar"
      aria-label="Viewport quick actions"
      data-viewport-quick-bar
    >
      <button
        type="button"
        className="vqb-btn"
        data-vqb-action="select"
        aria-pressed={activeTool === null}
        title="Viewport Select (Esc)"
        onClick={() => editor.closeTool()}
      >
        <Icon name="select" size={14} />
        <span>Select</span>
      </button>
      <button
        type="button"
        className="vqb-btn"
        data-vqb-action="move"
        aria-pressed={!hidesGizmo && mode === "translate"}
        title="Move Gizmo (T)"
        onClick={() => activateGizmo("translate")}
      >
        <Icon name="move" size={14} />
        <span>Move</span>
      </button>
      <button
        type="button"
        className="vqb-btn"
        data-vqb-action="rotate"
        aria-pressed={!hidesGizmo && mode === "rotate"}
        title="Rotate Gizmo (R)"
        onClick={() => activateGizmo("rotate")}
      >
        <Icon name="rotate" size={14} />
        <span>Rotate</span>
      </button>
      <button
        type="button"
        className="vqb-btn"
        data-vqb-action="scale"
        aria-pressed={!hidesGizmo && mode === "scale"}
        title="Scale Gizmo (S)"
        onClick={() => activateGizmo("scale")}
      >
        <Icon name="scale" size={14} />
        <span>Scale</span>
      </button>

      <span className="hud-divider" aria-hidden="true" />

      <button
        type="button"
        className="vqb-btn"
        data-vqb-action="brush"
        aria-pressed={activeTool === "sculpt"}
        title="Sculpt Brush"
        onClick={activateBrush}
      >
        <Icon name="brush" size={14} />
        <span>Brush</span>
      </button>
      <button
        type="button"
        className="vqb-btn"
        data-vqb-action="segment"
        aria-pressed={activeTool === "segmentCut"}
        title="2-Point Segment & Cut"
        onClick={() => editor.openTool("segmentCut")}
      >
        <Icon name="scissors" size={14} />
        <span>Segment</span>
      </button>
      <button
        type="button"
        className="vqb-btn"
        data-vqb-action="measure"
        aria-pressed={activeTool === "inspect"}
        title="Measure Distance & Angle"
        onClick={() => editor.openTool("inspect")}
      >
        <Icon name="ruler" size={14} />
        <span>Measure</span>
      </button>

      <span className="hud-divider" aria-hidden="true" />

      <button
        type="button"
        className="vqb-btn"
        data-vqb-action="wireframe"
        aria-pressed={wireframe}
        title="Toggle Wireframe (W)"
        onClick={() => editor.view.setWireframe(!wireframe)}
      >
        <Icon name="wireframe" size={14} />
      </button>
      <button
        type="button"
        className="vqb-btn"
        data-vqb-action="reset-camera"
        title="Reset Camera"
        onClick={onResetView}
      >
        <Icon name="reset" size={14} />
      </button>
    </div>
  );
}
