// Independent external store for scene/document metadata:
// items, mesh groups, multi-selection, check ticks, and polylines (+ undo history).
import type { MeshHandle } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import {
  addMembersToGroup,
  type NamedGroup,
  removeGroup,
  renameGroup,
} from "../../shared/domain/groups";
import type { Polyline, PolylineDisplay } from "../../shared/domain/polyline";
import { PolylineHistory } from "../../shared/domain/polyline-history";
import { ExternalStore, useStoreSlice } from "./external-store";
import {
  createAnalyzeGroupInMeta,
  createGroupInMeta,
  mapItem,
  setGroupColoredInMeta,
  setPolylineDisplayInMeta,
  setPolylinesInMeta,
  toggleCheckInMeta,
} from "./scene-meta-slice";
import type { DiagnosticShadingMode, Item } from "./types";

export interface SceneStateSnapshot {
  readonly items: readonly Item[];
  readonly checks: readonly MeshHandle[];
  readonly meshGroups: readonly NamedGroup<MeshHandle>[];
  readonly multi: readonly MeshHandle[];
  readonly polylines: readonly Polyline[];
  readonly polylineSelection: readonly number[];
}

export function createInitialSceneState(): SceneStateSnapshot {
  return {
    items: [],
    checks: [],
    meshGroups: [],
    multi: [],
    polylines: [],
    polylineSelection: [],
  };
}

export class SceneState extends ExternalStore<SceneStateSnapshot> {
  readonly #polylineHistory = new PolylineHistory();
  #nextGroup = 1;
  #nextPolyline = 1;

  constructor(initial: SceneStateSnapshot = createInitialSceneState()) {
    super(initial);
  }

  /** Internal coordinator hook for applying scene-meta patch transitions atomically. */
  applyPatch(update: Partial<SceneStateSnapshot>): void {
    this.patch(update);
  }

  /** Updates a mesh's swatch/base colour immutably (`0xrrggbb`). */
  setItemColor(mesh: MeshHandle, color: number): void {
    const items = mapItem(this.getSnapshot().items, mesh, (item) => (item.color === color ? null : { ...item, color }));
    if (items !== null) {
      this.patch({ items });
    }
  }

  /** Locks or unlocks a mesh against move/rotate/scale and sculpt/mask edits (#235). */
  setMeshLocked(mesh: MeshHandle, locked: boolean): void {
    const items = mapItem(this.getSnapshot().items, mesh, (item) =>
      item.locked === locked ? null : { ...item, locked },
    );
    if (items !== null) {
      this.patch({ items });
    }
  }

  /** Sets or clears a per-mesh diagnostic shading override (#235). */
  setMeshShadingOverride(mesh: MeshHandle, shadingOverride: DiagnosticShadingMode | null): void {
    const items = mapItem(this.getSnapshot().items, mesh, (item) =>
      item.shadingOverride === shadingOverride ? null : { ...item, shadingOverride },
    );
    if (items !== null) {
      this.patch({ items });
    }
  }

  /** Renames a mesh in the scene tree (display metadata, trimmed, non-empty). */
  renameMesh(mesh: MeshHandle, name: string): void {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      return;
    }
    const items = mapItem(this.getSnapshot().items, mesh, (item) => (item.name === trimmed ? null : { ...item, name: trimmed }));
    if (items !== null) {
      this.patch({ items });
    }
  }

  /** Ticks (`on`) or unticks a mesh in the list, kept in list order. */
  toggleCheck(mesh: MeshHandle, on: boolean): void {
    const snap = this.getSnapshot();
    this.patch({ checks: toggleCheckInMeta(snap.checks, snap.items, mesh, on) });
  }

  /** Groups the ticked meshes (or explicit `members`) under `name` (blank for `Group <n>`). Needs at least one member. */
  createGroup(name: string, members?: readonly MeshHandle[]): void {
    const snap = this.getSnapshot();
    const targets = members ?? snap.checks;
    if (targets.length === 0) {
      return;
    }
    const id = this.#nextGroup++;
    this.patch({ meshGroups: createGroupInMeta(snap.meshGroups, id, name, targets) });
  }

  /**
   * Creates an occlusion/clearance Analyze Group from explicit `members` (deduplicated)
   * and immediately enables contact/clearance heatmap coloring (`colored: true`).
   */
  createAnalyzeGroup(members: readonly MeshHandle[], name?: string): number | null {
    const snap = this.getSnapshot();
    const id = this.#nextGroup;
    const nextGroups = createAnalyzeGroupInMeta(snap.items, snap.meshGroups, id, members, name);
    if (nextGroups === null) {
      return null;
    }
    this.#nextGroup++;
    this.patch({ meshGroups: nextGroups });
    return id;
  }

  /** Appends additional members to an existing group. */
  addMembersToGroup(id: number, members: readonly MeshHandle[]): void {
    const prev = this.getSnapshot().meshGroups;
    const nextGroups = addMembersToGroup(prev, id, members);
    if (nextGroups !== prev) {
      this.patch({ meshGroups: nextGroups });
    }
  }

  /** Renames an existing group. */
  renameGroup(id: number, name: string): void {
    const prev = this.getSnapshot().meshGroups;
    const nextGroups = renameGroup(prev, id, name);
    if (nextGroups !== prev) {
      this.patch({ meshGroups: nextGroups });
    }
  }

  /** Removes the named group `id` (its meshes stay). */
  removeGroup(id: number): void {
    this.patch({ meshGroups: removeGroup(this.getSnapshot().meshGroups, id) });
  }

  /** Colours (`on`) or uncolours the named group `id` by its contacts. */
  setGroupColored(id: number, on: boolean): void {
    this.patch({ meshGroups: setGroupColoredInMeta(this.getSnapshot().meshGroups, id, on) });
  }

  /** Sets the shift-clicked meshes, primary first (see `selectMesh`). */
  setMulti(multi: readonly MeshHandle[]): void {
    this.patch({ multi });
  }

  /** Replaces the polyline list as an undo step (#268). */
  editPolylines(store: SceneStore, polylines: readonly Polyline[], select?: readonly number[]): void {
    const before = this.getSnapshot().polylines;
    this.#polylineHistory.record(store, before, polylines, (edit) =>
      this.#setPolylines(edit(this.getSnapshot().polylines)),
    );
    this.#setPolylines(polylines, select);
  }

  /** Replaces the polyline list for good (no undo changes it back). */
  resetPolylines(polylines: readonly Polyline[]): void {
    this.#polylineHistory.reset();
    this.#setPolylines(polylines, []);
  }

  #setPolylines(polylines: readonly Polyline[], select: readonly number[] = this.getSnapshot().polylineSelection): void {
    this.patch(setPolylinesInMeta(polylines, select));
  }

  /** An id for a new polyline, never used before (#268). */
  newPolylineId(): number {
    return this.#nextPolyline++;
  }

  /** Selects polylines by id (#268). */
  selectPolylines(ids: readonly number[]): void {
    this.patch({ polylineSelection: ids });
  }

  /** Renames, recolours, shows or hides polylines (#268; display state, not undoable). */
  setPolylineDisplay(ids: readonly number[], patch: Partial<PolylineDisplay>): void {
    this.patch({ polylines: setPolylineDisplayInMeta(this.getSnapshot().polylines, ids, patch) });
  }
}

export function useSceneState<T>(store: SceneState, select: (snap: SceneStateSnapshot) => T): T {
  return useStoreSlice(store, select);
}
