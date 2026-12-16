// Pure diagnostic shading metadata options shared by UI selectors and viewport shading.
import type { DiagnosticShadingMode } from "./view-types";

export const DIAGNOSTIC_SHADING_OPTIONS: readonly {
  mode: DiagnosticShadingMode;
  label: string;
  shortLabel: string;
  title: string;
}[] = [
  { mode: "smooth", label: "Smooth", shortLabel: "Smooth", title: "Standard smooth PBR shading" },
  { mode: "flat", label: "Flat", shortLabel: "Flat", title: "Per-triangle flat faceted normals" },
  {
    mode: "autoCrease",
    label: "Auto-Crease",
    shortLabel: "Crease",
    title: "Creased normals & feature edges split above the dihedral threshold",
  },
  {
    mode: "wireframeShaded",
    label: "Wire-on-Shaded",
    shortLabel: "Wire",
    title: "Shaded surface overlaid with triangle wireframe",
  },
  { mode: "matcap", label: "MatCap", shortLabel: "MatCap", title: "Sculptor ceramic MatCap shading" },
  {
    mode: "backfaceWarning",
    label: "Backface Warning",
    shortLabel: "Backface",
    title: "Highlight back-facing / inverted faces in warning pink",
  },
];
