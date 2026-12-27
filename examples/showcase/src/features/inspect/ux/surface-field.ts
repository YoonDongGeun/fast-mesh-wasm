// The surface field: a value of every vertex of one mesh as a colour. Which
// field there is, and how it looks, is in the document; the values are the
// engine's, or lie over the mesh as the overlay that the viewport draws.
import type { Editor } from "../../../editor-core/editor";
import { clearAppliedSurfaceField, isWorkerScene } from "../../../engine/workbench-ops";
import type { SurfaceColormap, SurfaceFieldMode, SurfaceFieldState } from "../../../shared/domain/view-types";

export const SURFACE_FIELD_MODES: readonly { id: SurfaceFieldMode; label: string; title: string }[] = [
  { id: "none", label: "Off", title: "Turn off surface field analysis" },
  { id: "distance", label: "Distance", title: "Contact distance field to another mesh" },
  { id: "thickness", label: "Thickness", title: "Wall thickness to opposite surface" },
  { id: "meanCurvature", label: "Mean κ", title: "Signed mean curvature (addCurvatureField)" },
  { id: "gaussianCurvature", label: "Gauss κ", title: "Discrete Gaussian curvature (angle defect / area)" },
];

export const COLORMAPS: readonly { id: SurfaceColormap; label: string; gradient: string }[] = [
  { id: "turbo", label: "Turbo", gradient: "linear-gradient(90deg,#30123b,#287ced,#2ed673,#f9b724,#7a0403)" },
  { id: "viridis", label: "Viridis", gradient: "linear-gradient(90deg,#440154,#3b528b,#21918c,#5ec962,#fde725)" },
  { id: "coolwarm", label: "Coolwarm", gradient: "linear-gradient(90deg,#3b4cc0,#dddddd,#b40426)" },
  { id: "grayscale", label: "Grayscale", gradient: "linear-gradient(90deg,#000000,#ffffff)" },
];

/** Takes the colours off the mesh that has them. */
export function clearSurfaceField({ document, store }: Editor): void {
  clearAppliedSurfaceField(store, document, document.getSnapshot().activeField);
  document.setActiveField({ mesh: null, field: null, target: null });
  document.setSurfaceField({ mode: "none", target: null });
  document.setLastFieldSummary(null);
}

/** Colours the field that shows anew. The values stay as they are. */
export function styleSurfaceField(
  { document, store }: Editor,
  change: Partial<Pick<SurfaceFieldState, "map" | "min" | "max">>,
): void {
  document.setSurfaceField(change);
  const { activeField, surfaceField, surfaceFieldValues: overlay } = document.getSnapshot();
  const { mode, mesh, target, map, min, maxDistance } = surfaceField;
  const { meshes } = store.getSnapshot();
  if (mode === "none" || mesh === null || !meshes.has(mesh)) {
    return;
  }
  const max = surfaceField.max > min ? surfaceField.max : min + 1;
  if (overlay?.mesh === mesh) {
    document.setSurfaceFieldValues({ ...overlay, map, min, max });
  } else if (mode === "distance" && isWorkerScene(store.scene)) {
    if (target !== null && target !== mesh && meshes.has(target)) {
      const distance = { distanceTo: target, maxDistance: Math.max(maxDistance, 1e-4) };
      store.setDisplay(mesh, { coloring: { ...distance, map, range: [min, max] } });
    }
  } else if (activeField.field !== null && activeField.mesh === mesh) {
    store.scene.inspect?.setColoring(mesh, { field: activeField.field, map, range: [min, max] });
  }
}
