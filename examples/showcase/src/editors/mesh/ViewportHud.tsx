// Floating glassmorphic Viewport HUD (bottom-center) + empty-canvas quick actions.
import type { MeshHandle } from "fast-mesh-wasm";
import { type AppState, type DiagnosticShadingMode, type GizmoMode, useViewState } from "../../app/state/app-state";
import { useEditor } from "../../editor-core/react";
import { DIAGNOSTIC_SHADING_OPTIONS } from "../../shared/domain/shading";
import { Icon } from "../../shared/ui/Icons";

export function ViewportHud(props: {
  app: AppState;
  mode: GizmoMode;
  wireframe: boolean;
  selection: MeshHandle | null;
  hasItems: boolean;
  onSetMode: (mode: GizmoMode) => void;
  onResetView: () => void;
  onFocusSelection: () => void;
  onLoadDemo: () => void;
}) {
  const { app, mode, wireframe, selection, hasItems, onSetMode, onResetView, onFocusSelection, onLoadDemo } = props;
  const editor = useEditor();
  const shadingMode = useViewState(editor.view, (s) => s.shadingMode);
  const ortho = useViewState(editor.view, (s) => s.cameraProjection === "orthographic");

  const pickGizmo = (next: GizmoMode) => {
    app.setSculpt(null);
    app.setMaskPaint(false);
    app.disarmWave6Tools();
    onSetMode(next);
  };

  return (
    <>
      {!hasItems ? (
        <div className="viewport-empty-overlay">
          <div className="viewport-empty-card">
            <h3>3D Mesh Workspace</h3>
            <p>Drop STL, OBJ, PLY, glTF, or DICOM files anywhere, or start with a sample below.</p>
            <div className="viewport-empty-actions">
              <button type="button" className="primary" onClick={() => editor.commandBus.dispatch("file:open")}>
                <Icon name="upload" size={14} /> Open Files
              </button>
              <button type="button" data-action="empty-demo-meshes" onClick={onLoadDemo}>
                <Icon name="cube" size={14} /> Demo Meshes
              </button>
              <button type="button" data-action="empty-open-voxel" onClick={() => editor.workspace.setActiveEditor("voxel")}>
                <Icon name="volume" size={14} /> Voxel / CT Editor
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="viewport-hud" role="toolbar" aria-label="Viewport controls" data-tour="gizmo">
        <div className="hud-group" aria-label="Transform gizmo">
          <button
            type="button"
            className="hud-btn"
            aria-pressed={mode === "translate"}
            onClick={() => pickGizmo("translate")}
            title="Move (T)"
          >
            <Icon name="move" size={14} />
            <span>Move</span>
          </button>
          <button
            type="button"
            className="hud-btn"
            aria-pressed={mode === "rotate"}
            onClick={() => pickGizmo("rotate")}
            title="Rotate (R)"
          >
            <Icon name="rotate" size={14} />
            <span>Rotate</span>
          </button>
          <button
            type="button"
            className="hud-btn"
            data-action="mode-scale"
            aria-pressed={mode === "scale"}
            onClick={() => pickGizmo("scale")}
            title="Scale (S)"
          >
            <Icon name="scale" size={14} />
            <span>Scale</span>
          </button>
        </div>

        <span className="hud-divider" aria-hidden="true" />

        <div className="hud-group" aria-label="Display">
          <select
            className="hud-select"
            aria-label="Diagnostic shading"
            data-hud-shading
            value={shadingMode}
            onChange={(e) => editor.view.setShadingMode(e.currentTarget.value as DiagnosticShadingMode)}
          >
            {DIAGNOSTIC_SHADING_OPTIONS.map((opt) => (
              <option key={opt.mode} value={opt.mode}>
                {opt.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="hud-btn"
            data-action="wire"
            aria-pressed={wireframe}
            onClick={() => editor.view.setWireframe(!wireframe)}
            title="Toggle Wireframe (W)"
          >
            <Icon name="wireframe" size={14} />
          </button>
          <button
            type="button"
            className="hud-btn"
            aria-pressed={ortho}
            onClick={() => editor.view.toggleCameraProjection()}
            title="Toggle Orthographic / Perspective"
          >
            {ortho ? "Ortho" : "Persp"}
          </button>
        </div>

        <span className="hud-divider" aria-hidden="true" />

        <div className="hud-group" aria-label="Camera">
          <button
            type="button"
            className="hud-btn"
            disabled={selection === null}
            onClick={onFocusSelection}
            title="Focus Selection (F)"
          >
            <Icon name="target" size={14} />
          </button>
          <button
            type="button"
            className="hud-btn"
            data-action="view-reset"
            onClick={onResetView}
            title="Reset Camera"
          >
            <Icon name="reset" size={14} />
          </button>
        </div>
      </div>
    </>
  );
}
