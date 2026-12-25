// What the inspect feature brings on demand (#285): one chunk, loaded through
// app/ux/feature-chunks.ts. Import nothing from here in what the page boots with.
export { tools } from "../tools";
export { ColorMapsPanel } from "./ColorMapsPanel";
export { InspectLayers } from "./InspectLayers";
export { MeasurePanel } from "./MeasurePanel";
export { MetrologyPanel } from "./MetrologyPanel";
export { ObjectInfoBox } from "./ObjectInfoBox";
export { SectionPanel } from "./SectionPanel";
export { SurfacePathLayer } from "./SurfacePathLayer";
