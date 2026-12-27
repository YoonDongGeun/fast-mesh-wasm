// The Color Maps panel: a value of every vertex as a colour. The surface field
// and the inspect maps (#251) share one overlay, so one of them shows at a time.
import { InspectMapControls } from "./InspectMapControls";
import { SurfaceFieldControls } from "./SurfaceFieldControls";

export function ColorMapsPanel() {
  return (
    <section className="panel inspect-panel-modern" aria-label="Color maps">
      <SurfaceFieldControls />
      <InspectMapControls />
    </section>
  );
}
