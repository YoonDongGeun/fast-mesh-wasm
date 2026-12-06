// Pure state-transition helpers for the SceneMeta domain slice:
// listed items, parked items for undo/redo, jobs, collision pair & contact group,
// named mesh groups, multi-selection, polylines, and the history stack timeline.
import type { MeshHandle } from "fast-mesh-wasm";
import {
  addMembersToGroup,
  createGroup,
  dropMember,
  type NamedGroup,
  removeGroup,
  renameGroup,
  restoreMember,
  setColored,
  toggleCheck,
} from "../../features/collision/ux/groups";
import type { Polyline, PolylineDisplay } from "../../features/polylines/ux/polyline";
import type { ShowcaseSettings } from "../../shared/ux/settings";
import type {
  CollisionPair,
  GroupSetup,
  HistoryStackState,
  HistoryStackStep,
  Item,
  Job,
  SceneMetaSlice,
} from "./types";

export const ITEM_PALETTE = [
  0xd9735f, 0x6ea8d9, 0x8fc46e, 0xc9a0dc, 0xe0b45c, 0x5fc4b8, 0xe08bb0, 0xa3a3f0,
] as const;

/** A listed mesh that undo or redo can bring back, with the places it had. */
export interface ParkedItem {
  item: Item;
  /** Its index in the list. */
  at: number;
  /** It was the primary selection. */
  primary: boolean;
  /** The sides of the collision pair it was picked for. */
  sides: readonly (keyof CollisionPair)[];
  /** It was a member of the contact group, with the listed pairs naming it. */
  grouped: boolean;
  pairs: readonly (readonly [MeshHandle, MeshHandle])[];
  /** The named groups it was in. */
  folders: readonly number[];
}

export function createInitialSceneMetaSlice(initial: ShowcaseSettings): SceneMetaSlice {
  return {
    items: [],
    jobs: [],
    collision: { a: null, b: null },
    collisionMode: initial.collisionMode,
    group: { members: [], pairs: "all" },
    checks: [],
    meshGroups: [],
    multi: [],
    polylines: [],
    polylineSelection: [],
    historyStack: { steps: [], cursor: 0 },
    historyOpen: false,
    historyNotice: null,
  };
}

export function uncolorOverlapping(
  groups: readonly NamedGroup<MeshHandle>[],
  members: readonly MeshHandle[],
  exceptId?: number,
): NamedGroup<MeshHandle>[] {
  const memberSet = new Set(members);
  return groups.map((g) =>
    g.id !== exceptId && g.colored && g.members.some((m) => memberSet.has(m)) ? { ...g, colored: false } : g,
  );
}

/** Computes half the axis-aligned bounding-box diagonal of a flat XYZ position array. */
export function computeBoundingRadius(positions: ArrayLike<number>): number {
  let x0 = Infinity;
  let y0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let z1 = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    if (z < z0) z0 = z;
    if (z > z1) z1 = z;
  }
  return x0 <= x1 ? Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 : 1;
}

/** Creates a headless `Item` and updates `items`, `collision`, and `group`. */
export function registerItemInMeta(
  slice: Pick<SceneMetaSlice, "items" | "collision" | "group">,
  params: {
    id: number;
    mesh: MeshHandle;
    color: number;
    meta: Pick<Item, "name" | "triangles" | "center" | "radius" | "volumeId" | "preset" | "importScale">;
    autoPick: boolean;
    autoGroup: boolean;
  },
): {
  item: Item;
  patch: Pick<SceneMetaSlice, "items" | "collision" | "group">;
  autoPick: boolean;
} {
  const { id, mesh, color, meta } = params;
  const item: Item = {
    id,
    mesh,
    name: meta.name,
    color,
    triangles: meta.triangles,
    center: meta.center,
    radius: meta.radius,
    volumeId: meta.volumeId,
    preset: meta.preset,
    importScale: meta.importScale,
    locked: false,
    shadingOverride: null,
  };
  let autoPick = params.autoPick;
  let collision = slice.collision;
  if (autoPick) {
    if (collision.a === null) {
      collision = { ...collision, a: mesh };
    } else if (collision.b === null) {
      collision = { ...collision, b: mesh };
      autoPick = false;
    }
  }
  let group = slice.group;
  if (params.autoGroup && group.members.length < 3) {
    group = { ...group, members: [...group.members, mesh] };
  }
  return {
    item,
    patch: { items: [...slice.items, item], collision, group },
    autoPick,
  };
}

/** Snapshots an item's list position, collision roles, and group memberships before removal. */
export function createParkedItem(
  slice: Pick<SceneMetaSlice, "items" | "collision" | "group" | "meshGroups">,
  item: Item,
  primary: boolean,
): ParkedItem {
  const { items, collision, group, meshGroups } = slice;
  return {
    item,
    at: items.indexOf(item),
    primary,
    sides: (["a", "b"] as const).filter((side) => collision[side] === item.mesh),
    grouped: group.members.includes(item.mesh),
    pairs: group.pairs === "all" ? [] : group.pairs.filter(([a, b]) => a === item.mesh || b === item.mesh),
    folders: meshGroups.filter((g) => g.members.includes(item.mesh)).map((g) => g.id),
  };
}

/** Restores a parked item into `items`, `collision`, `group`, and `meshGroups`. */
export function relistParkedItem(
  slice: Pick<SceneMetaSlice, "items" | "collision" | "group" | "meshGroups">,
  parked: ParkedItem,
): Pick<SceneMetaSlice, "items" | "collision" | "group" | "meshGroups"> {
  const { item } = parked;
  const items = [...slice.items];
  items.splice(Math.min(parked.at, items.length), 0, item);
  let collision = slice.collision;
  for (const side of parked.sides) {
    if (collision[side] === null) {
      collision = { ...collision, [side]: item.mesh };
    }
  }
  let group = slice.group;
  if (parked.grouped && !group.members.includes(item.mesh)) {
    const members = [...group.members, item.mesh];
    const back = parked.pairs.filter(([a, b]) => members.includes(a) && members.includes(b));
    group = { members, pairs: group.pairs === "all" ? "all" : [...group.pairs, ...back] };
  }
  const meshGroups = restoreMember(slice.meshGroups, parked.folders, item.mesh);
  return { items, collision, group, meshGroups };
}

/** Computes detached collision pair, group setup, and any partner whose pair colouring must clear. */
export function detachItemFromCollisionAndGroup(
  slice: Pick<SceneMetaSlice, "collision" | "collisionMode" | "group">,
  mesh: MeshHandle,
  hasMesh: (handle: MeshHandle) => boolean,
): { collision: CollisionPair; group: GroupSetup; clearColoringOn: MeshHandle | null } {
  let collision = slice.collision;
  let clearColoringOn: MeshHandle | null = null;
  if (collision.a === mesh || collision.b === mesh) {
    const other = collision.a === mesh ? collision.b : collision.a;
    const shown = other !== null && other !== mesh && hasMesh(other);
    if (slice.collisionMode === "pair" && shown) {
      clearColoringOn = other;
    }
    collision = {
      a: collision.a === mesh ? null : collision.a,
      b: collision.b === mesh ? null : collision.b,
    };
  }
  const { members, pairs } = slice.group;
  return {
    collision,
    group: {
      members: members.filter((m) => m !== mesh),
      pairs: pairs === "all" ? "all" : pairs.filter(([a, b]) => a !== mesh && b !== mesh),
    },
    clearColoringOn,
  };
}

/** Removes an item from the scene-meta lists after detachment. */
export function dropItemFromMeta(
  slice: Pick<SceneMetaSlice, "items" | "checks" | "multi" | "meshGroups">,
  item: Item,
  detached: { collision: CollisionPair; group: GroupSetup },
): Pick<SceneMetaSlice, "items" | "collision" | "group" | "checks" | "multi" | "meshGroups"> {
  return {
    items: slice.items.filter((i) => i !== item),
    collision: detached.collision,
    group: detached.group,
    checks: slice.checks.filter((m) => m !== item.mesh),
    multi: slice.multi.filter((m) => m !== item.mesh),
    meshGroups: dropMember(slice.meshGroups, item.mesh),
  };
}

/** Immutably updates a single item matching `mesh`; returns `null` if unchanged. */
export function mapItem(
  items: readonly Item[],
  mesh: MeshHandle,
  update: (item: Item) => Item | null,
): Item[] | null {
  let changed = false;
  const next = items.map((item) => {
    if (item.mesh !== mesh) {
      return item;
    }
    const updated = update(item);
    if (updated === null || updated === item) {
      return item;
    }
    changed = true;
    return updated;
  });
  return changed ? next : null;
}

export function updateGroupMemberInMeta(
  items: readonly Item[],
  group: GroupSetup,
  mesh: MeshHandle,
  on: boolean,
): GroupSetup {
  const { members, pairs } = group;
  const next = on
    ? items.map((i) => i.mesh).filter((m) => m === mesh || members.includes(m))
    : members.filter((m) => m !== mesh);
  return { members: next, pairs };
}

export function toggleCheckInMeta(
  checks: readonly MeshHandle[],
  items: readonly Item[],
  mesh: MeshHandle,
  on: boolean,
): readonly MeshHandle[] {
  const order = items.map((i) => i.mesh);
  return toggleCheck(checks, order, mesh, on);
}

export function createGroupInMeta(
  meshGroups: readonly NamedGroup<MeshHandle>[],
  id: number,
  name: string,
  members: readonly MeshHandle[],
): NamedGroup<MeshHandle>[] {
  return createGroup(meshGroups, id, name, `Group ${id}`, members);
}

export function createAnalyzeGroupInMeta(
  items: readonly Item[],
  meshGroups: readonly NamedGroup<MeshHandle>[],
  id: number,
  members: readonly MeshHandle[],
  name?: string,
): NamedGroup<MeshHandle>[] | null {
  const live = new Set(items.map((i) => i.mesh));
  const unique: MeshHandle[] = [];
  const seen = new Set<MeshHandle>();
  for (const m of members) {
    if (live.has(m) && !seen.has(m)) {
      seen.add(m);
      unique.push(m);
    }
  }
  if (unique.length < 2) {
    return null;
  }
  const cleared = uncolorOverlapping(meshGroups, unique);
  return setColored(createGroup(cleared, id, name ?? "", `Analyze ${id}`, unique), id, true);
}

export function setGroupColoredInMeta(
  meshGroups: readonly NamedGroup<MeshHandle>[],
  id: number,
  on: boolean,
): NamedGroup<MeshHandle>[] {
  let base = meshGroups;
  if (on) {
    const target = base.find((g) => g.id === id);
    if (target) {
      base = uncolorOverlapping(base, target.members, id);
    }
  }
  return setColored(base, id, on);
}

export { addMembersToGroup, removeGroup, renameGroup };

export function pushHistoryStepInMeta(
  cur: HistoryStackState,
  id: number,
  label: string,
  detail?: string,
  now: number = Date.now(),
): HistoryStackState {
  const base = cur.steps.slice(0, cur.cursor);
  const nextStep: HistoryStackStep = {
    id,
    label,
    ...(detail === undefined ? {} : { detail }),
    at: now,
  };
  const combined = [...base, nextStep];
  const trimmed = combined.length > 100 ? combined.slice(combined.length - 100) : combined;
  return {
    steps: trimmed,
    cursor: trimmed.length,
  };
}

export function moveHistoryCursorInMeta(cur: HistoryStackState, delta: number): HistoryStackState | null {
  const nextCursor = Math.max(0, Math.min(cur.steps.length, cur.cursor + delta));
  if (nextCursor === cur.cursor) {
    return null;
  }
  return {
    steps: cur.steps,
    cursor: nextCursor,
  };
}

export function upsertJobInMeta(jobs: readonly Job[], job: Job): Job[] {
  return jobs.some((j) => j.id === job.id) ? jobs.map((j) => (j.id === job.id ? job : j)) : [...jobs, job];
}

export function dropJobInMeta(jobs: readonly Job[], id: number): Job[] {
  return jobs.filter((j) => j.id !== id);
}

export function setPolylinesInMeta(
  polylines: readonly Polyline[],
  select: readonly number[],
): Pick<SceneMetaSlice, "polylines" | "polylineSelection"> {
  const ids = new Set(polylines.map((p) => p.id));
  return { polylines, polylineSelection: select.filter((id) => ids.has(id)) };
}

export function setPolylineDisplayInMeta(
  polylines: readonly Polyline[],
  ids: readonly number[],
  patch: Partial<PolylineDisplay>,
): Polyline[] {
  const on = new Set(ids);
  return polylines.map((p) => (on.has(p.id) ? { ...p, ...patch } : p));
}
