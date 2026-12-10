import type { AppState, DiagnosticShadingMode } from "../../../app/state/app-state";
import { reliefDialogOf } from "../../../features/mesh-edit/ux/relief-dialog-state";
import { textDialogOf } from "../../../features/mesh-edit/ux/text-dialog-state";
import { focusElement } from "../../ux/panel-triggers";
import type { useRibbon } from "../../ux/use-ribbon";

type RibbonState = ReturnType<typeof useRibbon>;

export interface EditTabProps {
  app: AppState;
  shadingMode: DiagnosticShadingMode;
  onToggleShading: RibbonState["toggleShading"];
}

export function EditTab(props: EditTabProps) {
  const { app, shadingMode, onToggleShading } = props;
  return (
    <div className="ribbon-strip">
      <div className="group">
        <button type="button" onClick={() => focusElement("[data-modeling-boolean-run]")}>
          Boolean CSG
        </button>
        <button
          type="button"
          data-ribbon-focus="batch-boolean"
          onClick={() => focusElement("[data-batch-boolean-section]")}
        >
          Multi Boolean
        </button>
        <button type="button" onClick={() => focusElement("[data-modeling-cut-run]")}>
          Plane Cut
        </button>
        <button type="button" onClick={() => focusElement("[data-modeling-offset-run]")}>
          Offset &amp; Shell
        </button>
        <button type="button" onClick={() => focusElement("[data-modeling-simplify-run]")}>
          Simplify
        </button>
        <button type="button" onClick={() => focusElement("[data-modeling-subdivide-run]")}>
          Subdivide
        </button>
        <button
          type="button"
          data-ribbon-focus="isotropic-remesh"
          onClick={() => focusElement("[data-isotropic-section]")}
        >
          Isotropic Remesh
        </button>
        <button
          type="button"
          data-ribbon-focus="extrude-faces"
          onClick={() => focusElement("[data-extrude-faces-distance]")}
        >
          Extrude Faces
        </button>
        <button
          type="button"
          data-ribbon-focus="extrude-base"
          onClick={() => focusElement("[data-extrude-base-run]")}
        >
          Extrude Base
        </button>
        <button type="button" data-ribbon-focus="hull" onClick={() => focusElement("[data-modeling-hull-run]")}>
          Convex Hull
        </button>
        <button type="button" data-ribbon-focus="hollow" onClick={() => focusElement("[data-modeling-hollow-section]")}>
          Hollow
        </button>
        <button type="button" data-ribbon-focus="lattice" onClick={() => focusElement("[data-lattice-cell]")}>
          Lattice
        </button>
        <button type="button" data-ribbon-focus="drain" onClick={() => focusElement("[data-modeling-drain-section]")}>
          Drain Hole
        </button>
        <button type="button" data-ribbon-focus="place" onClick={() => focusElement("[data-modeling-place-section]")}>
          Surface Stamp
        </button>
        <button type="button" data-ribbon-focus="polylines" onClick={() => focusElement("[data-panel='polylines']")}>
          Polylines
        </button>
        <button
          type="button"
          data-action="text-tool"
          title="Solid text, or text embossed or engraved on a surface"
          onClick={() => textDialogOf(app).open()}
        >
          Text…
        </button>
        <button
          type="button"
          data-action="image-to-relief"
          title="Turn an image into a closed relief"
          onClick={() => reliefDialogOf(app).open()}
        >
          Image to Relief…
        </button>
        <button
          type="button"
          aria-pressed={shadingMode === "wireframeShaded"}
          onClick={() => onToggleShading("wireframeShaded")}
        >
          Wire-on-Shaded
        </button>
      </div>
    </div>
  );
}
