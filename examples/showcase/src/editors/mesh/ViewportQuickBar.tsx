// MeshInspector-style compact floating quick-action toolbar at the top-center
// of the 3D viewport (#297): instant 1-click mode switches for Select, Move,
// Rotate, Scale, Brush (Sculpt), Segment, Measure, Wireframe, and Reset Camera.
import { useSelection } from "fast-mesh-wasm/react";
import { useDocument, useEditor, useToolState, useWorkspace } from "../../editor-core/react";
import { sculptBrush } from "../../features/sculpt/ux/sculpt";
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
  const { toolState } = editor;
  const [selection] = useSelection();
  const items = useDocument((s) => s.items);
  const activeTool = useWorkspace((s) => s.activeTool);
  const sculpt = useToolState((s) => s.sculpt);
  const maskPaint = useToolState((s) => s.maskPaint);
  const segmentArmed = useToolState((s) => s.segmentCut.armed);
  const wave6Select = useToolState((s) => s.wave6.select.activeTool);

  const disarmInteractive = () => {
    toolState.setSculpt(null);
    toolState.setMaskPaint(false);
    toolState.disarmWave6Tools();
    toolState.patchSegmentCut({ armed: false });
  };

  const isSelectIdle =
    sculpt === null && !maskPaint && !segmentArmed && wave6Select === null && activeTool === null;

  const activateSelect = () => {
    disarmInteractive();
    editor.closeTool();
  };

  const activateGizmo = (next: GizmoMode) => {
    disarmInteractive();
    onSetMode(next);
  };

  const activateBrush = () => {
    const eligible = items.filter((i) => !i.locked);
    const target =
      (selection !== null ? eligible.find((i) => i.mesh === selection) : undefined) ?? eligible[0] ?? null;
    toolState.disarmWave6Tools();
    toolState.patchSegmentCut({ armed: false });
    editor.workspace.setActiveTab("sculpt");
    editor.openTool("sculpt");
    if (target !== null && sculpt === null) {
      const snap = toolState.getSnapshot();
      const radius = target.radius * 0.15;
      toolState.setSculpt(
        sculptBrush("inflate", target.mesh, radius, radius * 0.2, "smooth", {
          methods: snap.sculptMethods,
          grabPoisson: snap.sculptGrabPoisson,
          filter: snap.sculptFilter,
          symmetry: snap.sculptSymmetry,
        }),
      );
    }
  };

  const activateSegment = () => {
    toolState.setSculpt(null);
    toolState.setMaskPaint(false);
    toolState.disarmWave6Tools();
    editor.workspace.setActiveTab("edit");
    editor.openTool("segmentCut");
  };

  const activateMeasure = () => {
    disarmInteractive();
    editor.workspace.setActiveTab("inspect");
    editor.openTool("inspect");
  };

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
        aria-pressed={isSelectIdle}
        title="Viewport Select (Esc)"
        onClick={activateSelect}
      >
        <Icon name="select" size={14} />
        <span>Select</span>
      </button>
      <button
        type="button"
        className="vqb-btn"
        data-vqb-action="move"
        aria-pressed={!sculpt && !segmentArmed && mode === "translate"}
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
        aria-pressed={!sculpt && !segmentArmed && mode === "rotate"}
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
        aria-pressed={!sculpt && !segmentArmed && mode === "scale"}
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
        aria-pressed={sculpt !== null || activeTool === "sculpt"}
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
        onClick={activateSegment}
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
        onClick={activateMeasure}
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
