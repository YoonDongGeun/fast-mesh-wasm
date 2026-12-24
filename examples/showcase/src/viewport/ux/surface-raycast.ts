// The ray through a pointer on the canvas, and how often the hover and the
// brushes may cast theirs: one raycast at a time, all through the engine's BVH
// (`engine/ops/surface-raycast.ts`), never three's per-triangle `Mesh.raycast`.
import * as THREE from "three";

/** The hover raycast runs at most this often while the pointer moves. */
export const HOVER_PERIOD_MS = 50;
/** The sculpt raycast runs at most this often while a stroke paints. */
export const STROKE_PERIOD_MS = 16;

/** Aims `caster` from `camera` through the page point (`x`, `y`, CSS pixels) on `canvas`, and returns its ray. */
export function rayThroughPointer(
  caster: THREE.Raycaster,
  canvas: HTMLCanvasElement,
  camera: THREE.Camera,
  x: number,
  y: number,
): THREE.Ray {
  const r = canvas.getBoundingClientRect();
  caster.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, 1 - ((y - r.top) / r.height) * 2), camera);
  return caster.ray;
}
