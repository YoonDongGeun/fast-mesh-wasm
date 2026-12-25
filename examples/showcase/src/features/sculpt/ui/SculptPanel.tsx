// The sculpt panel: which brush is on, how large and strong it is, and what its
// strokes do to the triangles. What is needed less often is folded away.
import { useSelection } from "fast-mesh-wasm/react";
import { useDocument, useUnlock } from "../../../editor-core/react";
import { LockedNote } from "../../../shared/ui/LockedNote";
import { useSculpt } from "../ux/use-sculpt";
import { SculptSizeFields, SculptStrengthField } from "./SculptBrushFields";
import { SculptBrushPicker } from "./SculptBrushPicker";
import { SculptMaskFields } from "./SculptMaskFields";
import {
  CoDirectedField,
  FalloffField,
  SculptFilterFields,
  SculptMethodField,
  SymmetryButtons,
} from "./SculptSurfaceFields";
import { DyntopoFields, MeshModeField, StrokeRemeshFields } from "./SculptTriangleFields";

export function SculptPanel() {
  const unlock = useUnlock();
  const { tool, settings } = useSculpt();
  const [selection] = useSelection();
  // The brushes pass over a locked mesh, also over the one that is selected.
  const locked = useDocument(({ items }) =>
    items.find((i) => i.locked && (i.mesh === selection || (selection === null && settings.target === null))),
  );
  const note = <LockedNote item={locked} onUnlock={unlock} />;
  if (settings.target === null && !settings.pinned) {
    // No mesh is there to be sculpted.
    return note;
  }
  return (
    <div className="sculpt-drawer-stack">
      {note}
      <div className="toolbox sculpt-panel-modern" role="toolbar" aria-label="Sculpt tools">
        <SculptBrushPicker />
        <SculptSizeFields />
        <SculptStrengthField />
        <MeshModeField />

        <details className="sculpt-advanced">
          <summary>Advanced</summary>
          <div className="sculpt-advanced-body">
            <CoDirectedField />
            <SculptMethodField />
            <FalloffField />
            <SculptFilterFields />
            <SymmetryButtons />
            <StrokeRemeshFields />
            <PinField />
            <DyntopoFields />
            <SculptMaskFields />
          </div>
        </details>

        <button
          type="button"
          className="sculpt-reset-btn"
          data-action="sculpt-reset-defaults"
          onClick={() => tool.resetDefaults()}
        >
          Reset to Defaults
        </button>
      </div>
    </div>
  );
}

function PinField() {
  const { tool, settings } = useSculpt();
  return (
    <label
      className="check"
      title="Restrict sculpt and mask strokes to the selected mesh only (Alt+Click any mesh to quick-pin)"
    >
      <input
        type="checkbox"
        data-action="sculpt-pin-mesh"
        checked={settings.pinned}
        onChange={(e) => tool.setPinned(e.currentTarget.checked)}
      />
      Pin to active mesh
    </label>
  );
}
