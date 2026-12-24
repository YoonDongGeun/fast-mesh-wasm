// The section plane's and the clip box's panel side (#110): where the plane
// is anchored, what its axis buttons and offset slider read, the store
// calls behind them, and the clip box's fit and slider edits. Both work in
// world coordinates, through the mesh's placement.
import type { Scene, SectionPlane } from "fast-mesh-wasm";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import type { ClipBox, InspectSection, Item } from "../../../editor-core/document/types";
import type { Editor } from "../../../editor-core/editor";
import { type Axis, AXIS_NORMAL } from "../../../shared/domain/section-math";
import { worldCenter } from "../../../shared/ux/mesh-center";

export { type Axis, AXIS_NORMAL };
export const AXES: Axis[] = ["x", "y", "z"];

/**
 * The section's anchor: the selected mesh's world center (through the
 * placement, so the offset slider follows gizmo moves).
 */
export function sectionCenter(scene: Scene | WorkerScene, item: Item | null): [number, number, number] | null {
  if (item === null) {
    return null;
  }
  try {
    return worldCenter(scene, item.mesh);
  } catch {
    return null; // removed meanwhile
  }
}

/** What the section controls read: the anchor, the normal, its dominant axis, the slider's half range and the plane's offset from the anchor. */
export interface SectionReadout {
  center: [number, number, number] | null;
  normal: readonly [number, number, number];
  axis: Axis;
  range: number;
  offset: number;
}

/**
 * The section controls' readout. Without a section the normal is +Z; the
 * axis is the normal's largest component (ties go to x, then y); the
 * slider spans the selected mesh's radius each way.
 */
export function sectionReadout(
  scene: Scene | WorkerScene,
  section: Pick<InspectSection, "plane"> | null,
  item: Item | null,
): SectionReadout {
  const center = sectionCenter(scene, item);
  const normal = section?.plane.normal ?? ([0, 0, 1] as readonly [number, number, number]);
  const axis: Axis = Math.abs(normal[0]) >= Math.abs(normal[1]) && Math.abs(normal[0]) >= Math.abs(normal[2]) ? "x" : Math.abs(normal[1]) >= Math.abs(normal[2]) ? "y" : "z";
  const range = Math.max(item?.radius ?? 1, 1e-6);
  const offset =
    section === null || center === null
      ? 0
      : (section.plane.origin[0] - center[0]) * normal[0] +
        (section.plane.origin[1] - center[1]) * normal[1] +
        (section.plane.origin[2] - center[2]) * normal[2];
  return { center, normal, axis, range, offset };
}

/** Cuts every mesh open with a plane through the middle of `item`, or else the world's, across the z axis. */
export function addSection({ document, store }: Editor, item: Item | null): void {
  const { items } = document.getSnapshot();
  if (items.length === 0) {
    return;
  }
  const scene = store.scene as Scene | WorkerScene;
  const plane: SectionPlane = { origin: sectionCenter(scene, item) ?? [0, 0, 0], normal: [0, 0, 1] };
  const handle = store.addSection({ plane, meshes: items.map((i) => i.mesh), fill: false });
  document.setInspectSection({ handle, plane });
}

export function moveSection({ document, store }: Editor, plane: SectionPlane): void {
  const section = document.getSnapshot().inspectSection;
  if (section === null) {
    return;
  }
  try {
    store.setSection(section.handle, { plane });
  } catch {
    // Gone with its meshes: what is left of it is moved, and can be removed.
  }
  document.setInspectSection({ handle: section.handle, plane });
}

export function removeSection({ document, store }: Editor): void {
  const section = document.getSnapshot().inspectSection;
  if (section === null) {
    return;
  }
  try {
    store.removeSection(section.handle);
  } catch {
    // Gone with its meshes.
  }
  document.setInspectSection(null);
}

/**
 * The selected mesh's middle half in world coordinates: around its world
 * center, half the world radius (scale-aware) each way.
 */
export function fitWorldBox(scene: Scene | WorkerScene, item: Item): ClipBox | null {
  try {
    const m = scene.matrix4(item.mesh);
    const [cx, cy, cz] = worldCenter(scene, item.mesh);
    // How far the matrix takes a unit ball along each world axis (its rows' lengths):
    // non-uniform scale (#103) stretches the box, and a turned one along other axes.
    const sx = Math.sqrt(m[0] * m[0] + m[4] * m[4] + m[8] * m[8]);
    const sy = Math.sqrt(m[1] * m[1] + m[5] * m[5] + m[9] * m[9]);
    const sz = Math.sqrt(m[2] * m[2] + m[6] * m[6] + m[10] * m[10]);
    const r = Math.max(item.radius, 1e-6) / 2;
    return {
      min: [cx - sx * r, cy - sy * r, cz - sz * r],
      max: [cx + sx * r, cy + sy * r, cz + sz * r],
    };
  } catch {
    return null; // removed meanwhile
  }
}

/** The clip sliders' bounds: the box grown by its own span (at least 1e-6) on every side. */
export function clipSliderBounds(clip: ClipBox): { lo: [number, number, number]; hi: [number, number, number] } {
  const span: [number, number, number] = [
    Math.max(clip.max[0] - clip.min[0], 1e-6),
    Math.max(clip.max[1] - clip.min[1], 1e-6),
    Math.max(clip.max[2] - clip.min[2], 1e-6),
  ];
  const lo: [number, number, number] = [clip.min[0] - span[0], clip.min[1] - span[1], clip.min[2] - span[2]];
  const hi: [number, number, number] = [clip.max[0] + span[0], clip.max[1] + span[1], clip.max[2] + span[2]];
  return { lo, hi };
}

/** The box with one end of one axis moved to `v`, clamped so the min never passes the max. */
export function clipBoxWithEnd(clip: ClipBox, axis: number, end: 0 | 1, v: number): ClipBox {
  const min: [number, number, number] = [...clip.min];
  const max: [number, number, number] = [...clip.max];
  if (end === 0) {
    min[axis] = Math.min(v, max[axis]);
  } else {
    max[axis] = Math.max(v, min[axis]);
  }
  return { min, max };
}
