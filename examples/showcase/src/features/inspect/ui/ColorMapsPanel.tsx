// The Color Maps panel: a value of every vertex as a colour. The surface field
// and the inspect maps (#251) share one overlay, so one of them shows at a time.
import { useSelection } from "fast-mesh-wasm/react";
import { useDocument, useView } from "../../../editor-core/react";
import { InspectMapControls } from "./InspectMapControls";
import { SurfaceFieldControls } from "./SurfaceFieldControls";

export function ColorMapsPanel() {
  const [selection] = useSelection();
  const items = useDocument((s) => s.items);
  const unit = useView((s) => s.units);
  return (
    <section className="panel inspect-panel-modern" aria-label="Color maps">
      <SurfaceFieldControls items={items} selection={selection} unit={unit} />
      <InspectMapControls items={items} selection={selection} unit={unit} />
    </section>
  );
}
