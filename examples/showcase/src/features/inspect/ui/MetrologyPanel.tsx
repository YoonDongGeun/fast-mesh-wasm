// The Metrology panel: distances and paths along the surface (#252), primitives
// fitted to a mesh, and contour slices.
import { type ReactNode, useRef } from "react";
import { useRegisterCommands } from "../../../editor-core/react";
import { unfold } from "../../../shared/ux/unfold";
import { ContourSliceControls } from "./ContourSliceControls";
import { DistanceMapControls } from "./DistanceMapControls";
import { PrimitiveFitControls } from "./PrimitiveFitControls";
import { SurfacePathControls } from "./SurfacePathControls";

/** A part of the panel that folds. `command` unfolds it and leads there. */
function Part(props: { command: string; title: string; open?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useRegisterCommands({ [props.command]: () => unfold(ref.current) });
  return (
    <details ref={ref} className="inspect-accordion" open={props.open}>
      <summary>{props.title}</summary>
      {props.children}
    </details>
  );
}

export function MetrologyPanel() {
  return (
    <section className="panel inspect-panel-modern" aria-label="Metrology">
      <div className="inspect-accordions">
        <Part command="inspect:surface" title="Surface Geodesic Path" open>
          <DistanceMapControls />
          <SurfacePathControls />
        </Part>
        <Part command="inspect:primitive-fit" title="Primitive Fitting & Datum">
          <PrimitiveFitControls />
        </Part>
        <Part command="inspect:contours" title="Contour Slices">
          <ContourSliceControls />
        </Part>
      </div>
    </section>
  );
}
