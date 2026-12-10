import type { MeshHandle } from "fast-mesh-wasm";
import type { AppState, DiagnosticShadingMode } from "../../../app/state/app-state";
import { ARRANGE_SCOPE, CLONE_COPIES, toggleBuildPlate } from "../../../features/build-plate/ux/build-plate-commands";
import { createDialogOf } from "../../../features/home/ux/create-dialog-state";
import { textDialogOf } from "../../../features/mesh-edit/ux/text-dialog-state";
import { DIAGNOSTIC_SHADING_OPTIONS } from "../../../features/view/ui/shading";
import { focusElement, openFilePicker, triggerClick } from "../../ux/panel-triggers";

export interface HomeTabProps {
  app: AppState;
  selection: MeshHandle | null;
  plateShown: boolean;
  shadingMode: DiagnosticShadingMode;
  onResetView: () => void;
  onFocusSelection: () => void;
}

export function HomeTab(props: HomeTabProps) {
  const { app, selection, plateShown, shadingMode, onResetView, onFocusSelection } = props;
  return (
    <div className="ribbon-strip">
      <div className="group">
        <button type="button" onClick={openFilePicker}>
          Load File
        </button>
        <button type="button" onClick={() => triggerClick('[data-action="demo-meshes"]')}>
          Load Sample Stage
        </button>
        <button
          type="button"
          data-action="create-primitive"
          title="Create a box, cylinder, sphere, torus or other shape"
          onClick={() => createDialogOf(app).open()}
        >
          Create Shape…
        </button>
        <button
          type="button"
          data-action="create-text"
          title="Create solid text, or emboss or engrave it on a surface"
          onClick={() => textDialogOf(app).open()}
        >
          Create Text…
        </button>
        <button
          type="button"
          data-ribbon-focus="height-map"
          title="Export an orthographic depth image as a 16-bit PNG"
          onClick={() => focusElement('[data-action="export-height-map"]')}
        >
          Height Map…
        </button>
        <button type="button" onClick={onResetView}>
          Reset View
        </button>
        <button type="button" disabled={selection === null} onClick={onFocusSelection}>
          Focus Selection
        </button>
        <button type="button" onClick={() => app.setCommandPaletteOpen(true)}>
          Command Search (Ctrl+K)
        </button>
      </div>
      <div className="group" aria-label="Build plate">
        <button
          type="button"
          data-action="build-plate"
          aria-pressed={plateShown}
          title="Show or hide the build plate"
          onClick={() => toggleBuildPlate(app)}
        >
          Build Plate
        </button>
        <button type="button" data-ribbon-focus="arrange" onClick={() => focusElement(ARRANGE_SCOPE)}>
          Arrange…
        </button>
        <button type="button" data-ribbon-focus="multi-clone" onClick={() => focusElement(CLONE_COPIES)}>
          Multi-Clone…
        </button>
      </div>
      <div className="group ribbon-shading-strip" aria-label="Shading">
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
