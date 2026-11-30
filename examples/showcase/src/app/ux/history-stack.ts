// Tracks undoable SceneStore operations at the showcase layer so the user
// sees a readable step-by-step history timeline synchronized with WASM undo/redo.
import type { AutoRepairRequest, EditOp, MeshHandle, RepairOp, SculptOp } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { AppState } from "../state/app-state";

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

function meshName(app: AppState, mesh: MeshHandle): string | undefined {
  return app.getSnapshot().items.find((i) => i.mesh === mesh)?.name;
}

/**
 * Installs a non-invasive wrapper on `store`'s undoable methods so every
 * committed step pushes a human-readable entry into `app.historyStack`, and
 * `undo()` / `redo()` shift the timeline cursor in lockstep.
 */
export function installHistoryTracker(store: SceneStore, app: AppState): () => void {
  if (trackedStores.has(store)) {
    return () => {};
  }
  trackedStores.add(store);

  let stepDepth = 0;
  let pendingLabel: string | null = null;
  let pendingDetail: string | undefined;
  let pendingDirty = false;
  let internalHistoryJump = false;
  let sawHistoryTrue = false;

  const noteOp = (label: string, detail?: string) => {
    if (stepDepth > 0) {
      if (!pendingDirty) {
        pendingLabel = label;
        pendingDetail = detail;
        pendingDirty = true;
      }
      return;
    }
    app.pushHistoryStep(label, detail);
  };

  const origBeginStep = store.beginStep.bind(store);
  const origEndStep = store.endStep.bind(store);
  const origCancelStep = store.cancelStep.bind(store);
  const origUndo = store.undo.bind(store);
  const origRedo = store.redo.bind(store);
  const origDrag = store.drag.bind(store);
  const origSetPlacement = store.setPlacement.bind(store);
  const origAddMesh = store.addMesh.bind(store);
  const origRemoveMesh = store.removeMesh.bind(store);
  const origRepair = store.repair.bind(store);
  const origSculpt = store.sculpt.bind(store);
  const origEdit = store.edit.bind(store);
  const origRecordEntry = store.recordEntry.bind(store);

  store.beginStep = () => {
    stepDepth += 1;
    origBeginStep();
  };

  store.endStep = () => {
    origEndStep();
    if (stepDepth > 0) {
      stepDepth -= 1;
    }
    if (stepDepth === 0) {
      const override = app.consumePendingHistoryLabel?.() ?? null;
      if (pendingDirty || override !== null) {
        const label = override?.label ?? pendingLabel ?? "Edit";
        const detail = override?.detail ?? pendingDetail;
        pendingLabel = null;
        pendingDetail = undefined;
        pendingDirty = false;
        app.pushHistoryStep(label, detail);
      }
    }
  };

  store.cancelStep = () => {
    origCancelStep();
    stepDepth = 0;
    pendingLabel = null;
    pendingDetail = undefined;
    pendingDirty = false;
    app.consumePendingHistoryLabel?.();
  };

  store.undo = () => {
    const canUndo = store.getSnapshot().history.canUndo;
    internalHistoryJump = true;
    try {
      origUndo();
    } finally {
      internalHistoryJump = false;
    }
    if (canUndo) {
      app.moveHistoryCursor(-1);
    }
  };

  store.redo = () => {
    const canRedo = store.getSnapshot().history.canRedo;
    internalHistoryJump = true;
    try {
      origRedo();
    } finally {
      internalHistoryJump = false;
    }
    if (canRedo) {
      app.moveHistoryCursor(1);
    }
  };

  store.drag = (mesh) => {
    const session = origDrag(mesh);
    return {
      move: (placement) => session.move(placement),
      get active() {
        return session.active;
      },
      end: () => {
        session.end();
        noteOp("Transform", meshName(app, mesh));
      },
      cancel: () => session.cancel(),
    };
  };

  store.setPlacement = (mesh, placement) => {
    origSetPlacement(mesh, placement);
    noteOp("Transform", meshName(app, mesh));
  };

  store.addMesh = (positions, indices, options) => {
    const handle = origAddMesh(positions, indices, options);
    if (options?.undoable === true) {
      noteOp("Add Mesh");
    }
    return handle;
  };

  store.removeMesh = (mesh, options) => {
    const name = meshName(app, mesh);
    origRemoveMesh(mesh, options);
    if (options?.undoable !== false) {
      noteOp("Remove Mesh", name);
    }
  };

  store.repair = ((mesh: MeshHandle, op: RepairOp | readonly RepairOp[] | AutoRepairRequest) => {
    if (!isHousekeepingRepairOp(op)) {
      noteOp(describeRepairOp(op), meshName(app, mesh));
    }
    return origRepair(mesh, op as RepairOp);
  }) as typeof store.repair;

  store.sculpt = ((mesh: MeshHandle, op: SculptOp | readonly SculptOp[]) => {
    noteOp(describeSculptOp(op), meshName(app, mesh));
    return origSculpt(mesh, op);
  }) as typeof store.sculpt;

  store.edit = (mesh: MeshHandle, ops: readonly EditOp[]) => {
    noteOp("Mesh Edit", meshName(app, mesh));
    return origEdit(mesh, ops);
  };

  store.recordEntry = (entry) => {
    noteOp("Scene Edit");
    origRecordEntry(entry);
  };

  const unsub = store.subscribe(() => {
    const snap = store.getSnapshot();
    const { canUndo, canRedo } = snap.history;
    if (canUndo || canRedo) {
      sawHistoryTrue = true;
      return;
    }
    if (internalHistoryJump || stepDepth > 0 || snap.status === "computing") {
      return;
    }
    if (sawHistoryTrue && app.getSnapshot().historyStack.steps.length > 0) {
      sawHistoryTrue = false;
      app.resetHistoryStack();
    }
  });

  return () => {
    unsub();
    trackedStores.delete(store);
    store.beginStep = origBeginStep;
    store.endStep = origEndStep;
    store.cancelStep = origCancelStep;
    store.undo = origUndo;
    store.redo = origRedo;
    store.drag = origDrag;
    store.setPlacement = origSetPlacement;
    store.addMesh = origAddMesh;
    store.removeMesh = origRemoveMesh;
    store.repair = origRepair;
    store.sculpt = origSculpt;
    store.edit = origEdit;
    store.recordEntry = origRecordEntry;
  };
}
