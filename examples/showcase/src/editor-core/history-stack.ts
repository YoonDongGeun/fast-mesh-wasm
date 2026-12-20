// Tracks undoable SceneStore operations at the showcase layer so the user
// sees a readable step-by-step history timeline synchronized with WASM undo/redo.
// Zero React, Three.js, DOM, or `app/` imports.
import type { AutoRepairRequest, MeshHandle, RepairOp, SculptOp } from "fast-mesh-wasm";
import type { HistoryOperation, SceneStore } from "fast-mesh-wasm/store";
import type { EditorDocument } from "./document/editor-document";
import type { EditorWorkspace } from "./state/editor-workspace";

const trackedStores = new WeakSet<SceneStore>();

const REPAIR_LABELS: Record<string, string> = {
  autoRepair: "Auto Repair",
  planeCut: "Plane Cut",
  cut: "Plane Cut",
  offset: "Offset",
  shell: "Shell",
  simplify: "Simplify",
  subdivide: "Subdivide",
  remeshSurface: "Remesh",
  remesh: "Remesh",
  fillHoles: "Fill Holes",
  weld: "Weld",
  orient: "Orient",
  makeManifold: "Make Manifold",
  removeDegenerate: "Remove Degenerate",
  removeSmallComponents: "Remove Small Parts",
  resolveSelfIntersections: "Fix Self-Intersections",
  cleanupSlivers: "Clean Slivers",
  hollow: "Hollow",
  lattice: "Lattice",
  drainHole: "Drain Hole",
  placeMesh: "Surface Stamp",
  boolean: "Boolean",
};

function capFirst(text: string): string {
  return text.length === 0 ? "Edit" : text[0].toUpperCase() + text.slice(1);
}

const IGNORED_REPAIR_OPS = new Set(["captureRestSizes", "captureStrokeState"]);

function isHousekeepingRepairOp(op: RepairOp | readonly RepairOp[] | AutoRepairRequest): boolean {
  if (Array.isArray(op)) {
    return op.length === 0 || op.every((item) => isHousekeepingRepairOp(item));
  }
  if (typeof op === "object" && op !== null && "op" in op && typeof op.op === "string") {
    return IGNORED_REPAIR_OPS.has(op.op);
  }
  return false;
}

export function describeRepairOp(op: RepairOp | readonly RepairOp[] | AutoRepairRequest): string {
  if (Array.isArray(op)) {
    const first = op[0];
    if (!first) return "Repair";
    return op.length > 1 ? `${describeRepairOp(first)} (+${op.length - 1})` : describeRepairOp(first);
  }
  if (typeof op === "object" && op !== null) {
    if ("op" in op && typeof op.op === "string") {
      return REPAIR_LABELS[op.op] ?? capFirst(op.op);
    }
    if ("preset" in op) {
      return "Auto Repair";
    }
  }
  return "Repair";
}

export function describeSculptOp(op: SculptOp | readonly SculptOp[]): string {
  const first = Array.isArray(op) ? op[0] : op;
  if (typeof first === "object" && first !== null && "op" in first && typeof first.op === "string") {
    return `Sculpt · ${capFirst(first.op)}`;
  }
  return "Sculpt";
}

function describeOperation(
  op: HistoryOperation,
  meshName: (mesh: MeshHandle | undefined) => string | undefined,
): { label: string; detail?: string } | null {
  switch (op.kind) {
    case "repair":
      if (isHousekeepingRepairOp(op.op)) {
        return null;
      }
      return { label: describeRepairOp(op.op), detail: meshName(op.mesh) };
    case "sculpt":
      return { label: describeSculptOp(op.op), detail: meshName(op.mesh) };
    case "drag":
    case "setPlacement":
      return { label: "Transform", detail: meshName(op.mesh) };
    case "addMesh":
      return { label: "Add Mesh" };
    case "removeMesh":
      return { label: "Remove Mesh", detail: meshName(op.mesh) };
    case "edit":
      return { label: "Mesh Edit", detail: meshName(op.mesh) };
    case "entry":
      return { label: "Scene Edit", detail: meshName(op.mesh) };
  }
}

/** Structural target accepted by `installHistoryTracker` (satisfied by `Editor`). */
export interface HistoryTrackerLegacyTarget {
  getSnapshot(): {
    readonly items: readonly { readonly mesh: MeshHandle; readonly name: string }[];
    readonly historyStack: { readonly steps: readonly unknown[] };
  };
  subscribe(listener: () => void): () => void;
  pushHistoryStep(label: string, detail?: string): void;
  moveHistoryCursor(delta: number): void;
  resetHistoryStack(): void;
  consumePendingHistoryLabel?(): { label: string; detail?: string } | null;
}

export type HistoryTrackerTarget =
  | { readonly document: EditorDocument; readonly workspace: EditorWorkspace }
  | HistoryTrackerLegacyTarget;

/**
 * Subscribes to `store.onHistory(...)` so every committed step pushes a
 * human-readable entry into `workspace.historyStack`, and `undo()` / `redo()` shift
 * the timeline cursor in lockstep without mutating or wrapping `store`.
 */
export function installHistoryTracker(store: SceneStore, target: HistoryTrackerTarget): () => void {
  if (trackedStores.has(store)) {
    return () => {};
  }
  trackedStores.add(store);

  const isSplit = "document" in target && "workspace" in target;
  const getItems = () => (isSplit ? target.document.getSnapshot().items : target.getSnapshot().items);
  const subscribeItems = (listener: () => void) =>
    isSplit ? target.document.subscribe(listener) : target.subscribe(listener);
  const getStepsLength = () =>
    isSplit ? target.workspace.getSnapshot().historyStack.steps.length : target.getSnapshot().historyStack.steps.length;
  const pushStep = (label: string, detail?: string) =>
    isSplit ? target.workspace.pushHistoryStep(label, detail) : target.pushHistoryStep(label, detail);
  const moveCursor = (delta: number) =>
    isSplit ? target.workspace.moveHistoryCursor(delta) : target.moveHistoryCursor(delta);
  const resetStack = () => (isSplit ? target.workspace.resetHistoryStack() : target.resetHistoryStack());
  const consumeOverride = () =>
    isSplit ? target.workspace.consumePendingHistoryLabel() : (target.consumePendingHistoryLabel?.() ?? null);

  const knownNames = new WeakMap<MeshHandle, string>();
  const syncMeshNames = () => {
    for (const item of getItems()) {
      if (typeof item.mesh === "object" && item.mesh !== null) {
        knownNames.set(item.mesh, item.name);
      }
    }
  };
  syncMeshNames();
  const unsubItems = subscribeItems(syncMeshNames);

  const meshName = (mesh: MeshHandle | undefined): string | undefined => {
    if (mesh === undefined) {
      return undefined;
    }
    const found = getItems().find((i) => i.mesh === mesh)?.name;
    if (found !== undefined) {
      return found;
    }
    return typeof mesh === "object" && mesh !== null ? knownNames.get(mesh) : undefined;
  };

  const unsubHistory = store.onHistory((event) => {
    switch (event.type) {
      case "commit": {
        let firstDesc: { label: string; detail?: string } | null = null;
        for (const op of event.operations) {
          const desc = describeOperation(op, meshName);
          if (desc !== null) {
            firstDesc = desc;
            break;
          }
        }
        if (firstDesc === null && event.meta === undefined) {
          return;
        }
        const override = consumeOverride();
        const label = override?.label ?? event.meta?.label ?? firstDesc?.label ?? "Edit";
        const detail = override?.detail ?? event.meta?.detail ?? firstDesc?.detail;
        pushStep(label, detail);
        return;
      }
      case "undo":
        moveCursor(-1);
        return;
      case "redo":
        moveCursor(1);
        return;
      case "cancel":
        consumeOverride();
        return;
      case "clear":
        if (getStepsLength() > 0) {
          resetStack();
        }
        return;
    }
  });

  let disposed = false;
  return () => {
    if (disposed) {
      return;
    }
    disposed = true;
    unsubHistory();
    unsubItems();
    trackedStores.delete(store);
  };
}
