// Tracks undoable SceneStore operations at the showcase layer so the user
// sees a readable step-by-step history timeline synchronized with WASM undo/redo.
import type { AutoRepairRequest, MeshHandle, RepairOp, SculptOp } from "fast-mesh-wasm";
import type { HistoryOperation, SceneStore } from "fast-mesh-wasm/store";
import type { AppState } from "../app/state/app-state";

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

/**
 * Subscribes to `store.onHistory(...)` so every committed step pushes a
 * human-readable entry into `app.historyStack`, and `undo()` / `redo()` shift
 * the timeline cursor in lockstep without mutating or wrapping `store`.
 */
export function installHistoryTracker(store: SceneStore, app: AppState): () => void {
  if (trackedStores.has(store)) {
    return () => {};
  }
  trackedStores.add(store);

  const knownNames = new WeakMap<MeshHandle, string>();
  const syncMeshNames = () => {
    for (const item of app.getSnapshot().items) {
      knownNames.set(item.mesh, item.name);
    }
  };
  syncMeshNames();
  const unsubApp = app.subscribe(syncMeshNames);

  const meshName = (mesh: MeshHandle | undefined): string | undefined => {
    if (mesh === undefined) {
      return undefined;
    }
    return app.getSnapshot().items.find((i) => i.mesh === mesh)?.name ?? knownNames.get(mesh);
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
        const override = app.consumePendingHistoryLabel?.() ?? null;
        const label = override?.label ?? event.meta?.label ?? firstDesc?.label ?? "Edit";
        const detail = override?.detail ?? event.meta?.detail ?? firstDesc?.detail;
        app.pushHistoryStep(label, detail);
        return;
      }
      case "undo":
        app.moveHistoryCursor(-1);
        return;
      case "redo":
        app.moveHistoryCursor(1);
        return;
      case "cancel":
        app.consumePendingHistoryLabel?.();
        return;
      case "clear":
        if (app.getSnapshot().historyStack.steps.length > 0) {
          app.resetHistoryStack();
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
    unsubApp();
    trackedStores.delete(store);
  };
}
