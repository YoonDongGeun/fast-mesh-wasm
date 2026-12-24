// The Metrology panel: distances and paths along the surface (#252), primitives
// fitted to a mesh, and contour slices.
import { useScene, useSelection } from "fast-mesh-wasm/react";
import { type ReactNode, useRef } from "react";
import { useDocument, useRegisterCommands, useView } from "../../../editor-core/react";
import { ContourSliceControls } from "./ContourSliceControls";
import { DistanceMapControls } from "./DistanceMapControls";
import { PrimitiveFitControls } from "./PrimitiveFitControls";
import { SurfacePathControls } from "./SurfacePathControls";

/** A part of the panel that folds. `command` unfolds it and leads there. */
function Part(props: { command: string; title: string; open?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useRegisterCommands({
    [props.command]: () => {
      const part = ref.current;
      if (part !== null) {
        part.open = true;
        part.scrollIntoView({ block: "nearest" });
        part.querySelector("summary")?.focus();
      }
    },
  });
  return (
    <details ref={ref} className="inspect-accordion" open={props.open}>
      <summary>{props.title}</summary>
      {props.children}
    </details>
  );
}

export function MetrologyPanel() {
  const store = useScene();
  const [selection] = useSelection();
  const items = useDocument((s) => s.items);
  const unit = useView((s) => s.units);
  const item = items.find((i) => i.mesh === selection) ?? null;
  return (
    <section className="panel inspect-panel-modern" aria-label="Metrology">
      <div className="inspect-accordions">
        <Part command="inspect:surface" title="Surface Geodesic Path" open>
          <DistanceMapControls item={item} unit={unit} />
          <SurfacePathControls item={item} unit={unit} />
        </Part>
        <Part command="inspect:primitive-fit" title="Primitive Fitting & Datum">
          <PrimitiveFitControls store={store} items={items} item={item} unit={unit} />
        </Part>
        <Part command="inspect:contours" title="Contour Slices">
          <ContourSliceControls store={store} items={items} item={item} unit={unit} />
        </Part>
      </div>
    </section>
  );
}
