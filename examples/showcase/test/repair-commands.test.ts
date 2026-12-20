// Integration tests for headless `RepairCommands` (`editor.commands.repair`)
// backed by real WASM `Scene`, `createSceneStore`, `AppState`, and `Editor`.
import { init, type MeshHandle, Scene } from "fast-mesh-wasm";
import { createSceneStore } from "fast-mesh-wasm/store";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppState } from "../src/app/state/app-state";
import { inspect } from "../src/app/state/readouts";
import { Editor } from "../src/editor-core";
import {
  AUTO_REPAIR_ANY_SIZE,
  buildAutoRepairRequest,
  DEFAULT_REPAIR_OPTIONS,
  formatRepairOpReport,
  voxelSizeField,
  wholeAtLeast,
  wholeNumber,
} from "../src/shared/domain/repair-options";
import {
  AUTO_REPAIR_ANY_SIZE as REEXPORTED_ANY_SIZE,
  DEFAULT_REPAIR_OPTIONS as REEXPORTED_DEFAULTS,
  voxelSizeField as reexportedVoxelSizeField,
  wholeAtLeast as reexportedWholeAtLeast,
  wholeNumber as reexportedWholeNumber,
} from "../src/features/mesh-repair/ux/use-repair-options";

function makeBoxGeometry(
  hx: number,
  hy: number,
  hz: number,
  opts: { cx?: number; cy?: number; cz?: number; omitBottomZ?: boolean; flipFirstFace?: boolean } = {},
): { positions: Float64Array; indices: Uint32Array } {
  const cx = opts.cx ?? 0;
  const cy = opts.cy ?? 0;
  const cz = opts.cz ?? 0;
  const x0 = cx - hx;
  const x1 = cx + hx;
  const y0 = cy - hy;
  const y1 = cy + hy;
  const z0 = cz - hz;
  const z1 = cz + hz;
  const positions = Float64Array.from([
    x0, y0, z0,
    x1, y0, z0,
    x1, y1, z0,
    x0, y1, z0,
    x0, y0, z1,
    x1, y0, z1,
    x1, y1, z1,
    x0, y1, z1,
  ]);
  const tris = [
    ...(opts.omitBottomZ ? [] : opts.flipFirstFace ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]), // -Z
    4, 5, 6, 4, 6, 7, // +Z
    0, 1, 5, 0, 5, 4, // -Y
    2, 3, 7, 2, 7, 6, // +Y
    0, 4, 7, 0, 7, 3, // -X
    1, 2, 6, 1, 6, 5, // +X
  ];
  return { positions, indices: Uint32Array.from(tris) };
}

/** A slightly noisy subdivided grid patch for `denoise` (definitely moves interior vertices). */
function makeNoisyGrid(nx = 6, ny = 6): { positions: Float64Array; indices: Uint32Array } {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const interior = i > 0 && i < nx && j > 0 && j < ny;
      const z = interior ? ((i + j) % 2 === 0 ? 0.18 : -0.18) : 0;
      positions.push(i * 2, j * 2, z);
    }
  }
  const stride = nx + 1;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * stride + i;
      const b = a + 1;
      const c = a + stride + 1;
      const d = a + stride;
      indices.push(a, b, c, a, c, d);
    }
  }
  return { positions: Float64Array.from(positions), indices: Uint32Array.from(indices) };
}

/** A diamond split along its long diagonal (opposite angles obtuse -> non-Delaunay; 1 edge flip fixes it). */
function makeNonDelaunayQuad(): { positions: Float64Array; indices: Uint32Array } {
  return {
    positions: Float64Array.from([
      0, 0, 0,
      2, -0.5, 0,
      4, 0, 0,
      2, 0.5, 0,
    ]),
    // Long diagonal 0-2 instead of short diagonal 1-3.
    indices: Uint32Array.from([0, 1, 2, 0, 2, 3]),
  };
}

/** Two parallel open squares facing each other for `bridgePartialArcs`. */
function makeTwoOpenSquares(): { positions: Float64Array; indices: Uint32Array } {
  // Each square is framed by a thin skirt so it has a clean 4-vertex closed loop.
  const positions = Float64Array.from([
    // Loop A at z = 0 (open at z = 1)
    0, 0, 0, 4, 0, 0, 4, 4, 0, 0, 4, 0,
    0, 0, 1, 4, 0, 1, 4, 4, 1, 0, 4, 1,
    // Loop B at z = 5 (open at z = 4)
    0, 0, 4, 4, 0, 4, 4, 4, 4, 0, 4, 4,
    0, 0, 5, 4, 0, 5, 4, 4, 5, 0, 4, 5,
  ]);
  const indices = Uint32Array.from([
    // Closed bottom at z=0 + walls up to z=1 (leaving open top loop 4-5-6-7)
    0, 2, 1, 0, 3, 2,
    0, 1, 5, 0, 5, 4,
    1, 2, 6, 1, 6, 5,
    2, 3, 7, 2, 7, 6,
    3, 0, 4, 3, 4, 7,
    // Walls from z=4 to closed top at z=5 (leaving open bottom loop 8-9-10-11)
    12, 13, 14, 12, 14, 15,
    8, 9, 13, 8, 13, 12,
    9, 10, 14, 9, 14, 13,
    10, 11, 15, 10, 15, 14,
    11, 8, 12, 11, 12, 15,
  ]);
  return { positions, indices };
}

function historySnapshot(editor: Editor) {
  return editor.workspace.getSnapshot().historyStack;
}

function countLiveTriangles(editor: Editor, mesh: MeshHandle): number {
  const indices = editor.store.scene.views(mesh).indices();
  let count = 0;
  for (let k = 0; k + 2 < indices.length; k += 3) {
    if (indices[k] !== 0 || indices[k + 1] !== 0 || indices[k + 2] !== 0) {
      count++;
    }
  }
  return count;
}

const editors: Editor[] = [];

beforeAll(async () => {
  await init();
});

beforeEach(() => {
  inspect.repair.report = null;
  inspect.repair.busy = null;
  inspect.repair.analysis = null;
});

afterEach(() => {
  while (editors.length > 0) {
    editors.pop()!.dispose();
  }
  inspect.repair.report = null;
  inspect.repair.busy = null;
});

function makeSceneEditor() {
  const scene = new Scene();
  const store = createSceneStore(scene);
  const state = new AppState();
  const editor = new Editor({ store, state });
  editors.push(editor);
  return { scene, store, state, editor };
}

function addMesh(
  editor: Editor,
  name: string,
  geom: { positions: Float64Array; indices: Uint32Array },
  center: [number, number, number] = [0, 0, 0],
  radius = 10,
) {
  return editor.state.addMesh(editor.store, {
    name,
    positions: geom.positions,
    indices: geom.indices,
    center,
    radius,
    volumeId: null,
    preset: null,
  });
}

describe("RepairCommands", () => {
  it("guards autoRepair when unselected or locked, repairs an open box in 1 undo step, and mirrors inspect.repair", async () => {
    const { editor } = makeSceneEditor();
    const repair = editor.commands.repair;

    expect(repair.autoRepair.canExecute()).toBe(false);

    const openBox = addMesh(editor, "OpenBox", makeBoxGeometry(5, 5, 5, { omitBottomZ: true }));
    editor.select(openBox.mesh);

    const beforeTris = countLiveTriangles(editor, openBox.mesh);
    editor.commands.scene.setLocked.execute(true);
    expect(repair.autoRepair.canExecute()).toBe(false);
    const stepsLocked = historySnapshot(editor).steps.length;
    await repair.autoRepair.execute();
    expect(countLiveTriangles(editor, openBox.mesh)).toBe(beforeTris);
    expect(historySnapshot(editor).steps).toHaveLength(stepsLocked);

    editor.commands.scene.setLocked.execute(false);
    expect(repair.autoRepair.canExecute()).toBe(true);

    const stepsBefore = historySnapshot(editor).steps.length;
    const origRepair = editor.store.repair.bind(editor.store);
    let busyDuringRun: string | null = null;
    editor.store.repair = ((...args: Parameters<typeof origRepair>) => {
      busyDuringRun = inspect.repair.busy;
      return origRepair(...args);
    }) as typeof editor.store.repair;
    const report = await repair.autoRepair.execute().finally(() => {
      editor.store.repair = origRepair;
    });
    expect(busyDuringRun).toBe("Auto repair");
    expect(report).toBeDefined();
    expect(countLiveTriangles(editor, openBox.mesh)).toBeGreaterThan(beforeTris);

    const snap = repair.state.getSnapshot();
    expect(snap.report?.mesh).toBe(openBox.mesh);
    expect(snap.report?.failed).toBe(false);
    expect(snap.report?.line).toContain("Auto repair");
    expect(snap.healerDelta?.mesh).toBe(openBox.mesh);
    expect(snap.healerDelta?.text).toContain("Holes:");
    expect(inspect.repair.report).toBe(snap.report?.line);
    expect(inspect.repair.busy).toBeNull();
    expect(historySnapshot(editor).steps).toHaveLength(stepsBefore + 1);

    editor.undo();
    expect(countLiveTriangles(editor, openBox.mesh)).toBe(beforeTris);
    expect(repair.state.getSnapshot().report).toBeNull();
    expect(repair.state.getSnapshot().healerDelta).toBeNull();
    expect(inspect.repair.report).toBeNull();
  });

  it("executes runOp(orient), denoise, delaunayFlips, and wrap in 1 undo step each and clears reports on undo/redo", async () => {
    const { editor } = makeSceneEditor();
    const repair = editor.commands.repair;

    // 1. orient on box with flipped -Z face
    const flipped = addMesh(editor, "FlippedBox", makeBoxGeometry(5, 5, 5, { flipFirstFace: true }));
    editor.select(flipped.mesh);
    const stepsOrient = historySnapshot(editor).steps.length;
    await repair.runOp.execute({ op: "orient" });
    expect(repair.state.getSnapshot().report?.mesh).toBe(flipped.mesh);
    expect(repair.state.getSnapshot().report?.failed).toBe(false);
    expect(repair.state.getSnapshot().report?.line).toContain("Orient:");
    expect(inspect.repair.report).toBe(repair.state.getSnapshot().report?.line);
    expect(historySnapshot(editor).steps).toHaveLength(stepsOrient + 1);
    editor.undo();
    expect(repair.state.getSnapshot().report).toBeNull();
    expect(inspect.repair.report).toBeNull();

    // Redo also clears any report shown after undo.
    repair.showReport(flipped.mesh, "Stale report", false);
    editor.redo();
    expect(repair.state.getSnapshot().report).toBeNull();
    expect(inspect.repair.report).toBeNull();

    // 2. denoise on noisy grid
    const noisy = addMesh(editor, "NoisyPatch", makeNoisyGrid(6, 6));
    editor.select(noisy.mesh);
    const stepsDenoise = historySnapshot(editor).steps.length;
    const denoiseRes = await repair.denoise.execute({ iterations: 5, strength: 0.5, featureAngle: 45 });
    expect(denoiseRes?.moved).toBeGreaterThan(0);
    expect(repair.state.getSnapshot().report?.line).toContain("Denoise:");
    expect(inspect.repair.report).toBe(repair.state.getSnapshot().report?.line);
    expect(historySnapshot(editor).steps).toHaveLength(stepsDenoise + 1);
    editor.undo();
    expect(repair.state.getSnapshot().report).toBeNull();
    expect(inspect.repair.report).toBeNull();

    // 3. delaunayFlips on non-Delaunay quad
    const quad = addMesh(editor, "Quad", makeNonDelaunayQuad());
    editor.select(quad.mesh);
    const cursorFlips = historySnapshot(editor).cursor;
    const flipsRes = await repair.delaunayFlips.execute({ dihedralLimit: 10 });
    expect(flipsRes?.flips).toBeGreaterThan(0);
    expect(repair.state.getSnapshot().report?.line).toContain("Delaunay flips:");
    expect(inspect.repair.report).toBe(repair.state.getSnapshot().report?.line);
    expect(historySnapshot(editor).cursor).toBe(cursorFlips + 1);
    editor.undo();
    expect(repair.state.getSnapshot().report).toBeNull();
    expect(inspect.repair.report).toBeNull();

    // 4. wrap creates a new mesh (non-destructive -> allowed even on locked source)
    const solid = addMesh(editor, "WrapSource", makeBoxGeometry(5, 5, 5));
    editor.select(solid.mesh);
    editor.commands.scene.setLocked.execute(true, solid.mesh);
    expect(repair.wrap.canExecute()).toBe(true);
    const itemsBeforeWrap = editor.sceneState.getSnapshot().items.length;
    const cursorWrap = historySnapshot(editor).cursor;
    const wrapRes = await repair.wrap.execute({ detail: 24 });
    expect(wrapRes).toBeDefined();
    expect(editor.sceneState.getSnapshot().items).toHaveLength(itemsBeforeWrap + 1);
    expect(repair.state.getSnapshot().report?.mesh).toBe(wrapRes!.item.mesh);
    expect(repair.state.getSnapshot().report?.line).toContain("WrapSource wrap");
    expect(inspect.repair.report).toBe(repair.state.getSnapshot().report?.line);
    expect(historySnapshot(editor).cursor).toBe(cursorWrap + 1);
    editor.undo();
    expect(editor.sceneState.getSnapshot().items).toHaveLength(itemsBeforeWrap);
    expect(repair.state.getSnapshot().report).toBeNull();
    expect(inspect.repair.report).toBeNull();
  });

  it("supports fillAllHoles, fillHole, and bridgePartialArcs with undo and lock guards", async () => {
    const { editor, scene } = makeSceneEditor();
    const repair = editor.commands.repair;

    const openA = addMesh(editor, "OpenA", makeBoxGeometry(5, 5, 5, { omitBottomZ: true }));
    editor.select(openA.mesh);
    const beforeA = countLiveTriangles(editor, openA.mesh);
    const cursor0 = historySnapshot(editor).cursor;
    const allRes = await repair.fillAllHoles.execute({ continuity: "flat" });
    expect(allRes?.filledTriangles).toBeGreaterThan(0);
    expect(repair.state.getSnapshot().report?.line).toContain("Fill continuity (G0):");
    expect(historySnapshot(editor).cursor).toBe(cursor0 + 1);
    editor.undo();
    expect(countLiveTriangles(editor, openA.mesh)).toBe(beforeA);

    const cursor1 = historySnapshot(editor).cursor;
    const holeRes = await repair.fillHole.execute({ loopIndex: 0, continuity: "curvature" });
    expect(holeRes?.filledTriangles).toBeGreaterThan(0);
    expect(repair.state.getSnapshot().report?.line).toContain("Fill continuity (G2):");
    expect(historySnapshot(editor).cursor).toBe(cursor1 + 1);
    editor.undo();
    expect(countLiveTriangles(editor, openA.mesh)).toBe(beforeA);

    const two = addMesh(editor, "TwoLoops", makeTwoOpenSquares());
    editor.select(two.mesh);
    const analysis = scene.analyze(two.mesh);
    expect(analysis.loops.length).toBeGreaterThanOrEqual(2);
    const beforeBridge = countLiveTriangles(editor, two.mesh);
    const cursor2 = historySnapshot(editor).cursor;
    const bridgeRes = await repair.bridgePartialArcs.execute({
      loopAVertices: analysis.loops[0].vertices,
      loopBVertices: analysis.loops[1].vertices,
      loopAIndex: 0,
      arcARange: [0, 2],
      loopBIndex: 1,
      arcBRange: [0, 2],
      twistOffset: 0,
      subdivisions: 1,
    });
    expect(bridgeRes?.trianglesAdded).toBeGreaterThan(0);
    expect(repair.state.getSnapshot().report?.line).toContain("Arc bridge:");
    expect(historySnapshot(editor).cursor).toBe(cursor2 + 1);
    editor.undo();
    expect(countLiveTriangles(editor, two.mesh)).toBe(beforeBridge);

    // Locked blocks all destructive in-place repair commands.
    editor.commands.scene.setLocked.execute(true, two.mesh);
    expect(repair.autoRepair.canExecute()).toBe(false);
    expect(repair.runOp.canExecute({ op: "orient" })).toBe(false);
    expect(repair.fillAllHoles.canExecute()).toBe(false);
    expect(repair.fillHole.canExecute({ loopIndex: 0 })).toBe(false);
    expect(
      repair.bridgePartialArcs.canExecute({
        loopAVertices: analysis.loops[0].vertices,
        loopBVertices: analysis.loops[1].vertices,
      }),
    ).toBe(false);
    expect(repair.denoise.canExecute()).toBe(false);
    expect(repair.delaunayFlips.canExecute()).toBe(false);
    // Non-destructive wrap stays enabled.
    expect(repair.wrap.canExecute()).toBe(true);
  });

  it("calls markNoOp on 0-change repair ops so no phantom history step is emitted", async () => {
    const { editor } = makeSceneEditor();
    const repair = editor.commands.repair;
    const cleanBox = addMesh(editor, "CleanBox", makeBoxGeometry(5, 5, 5));
    editor.select(cleanBox.mesh);

    const stepsBefore = historySnapshot(editor).steps.length;
    const orientRes = await repair.runOp.execute({ op: "orient" });
    expect(orientRes).toBeDefined();
    expect(repair.state.getSnapshot().report?.line).toContain("Orient: flipped 0 triangles");
    expect(historySnapshot(editor).steps).toHaveLength(stepsBefore);
    expect(editor.store.getSnapshot().history.canUndo).toBe(false);

    const denoiseRes = await repair.denoise.execute({ iterations: 0 });
    expect(denoiseRes?.moved).toBe(0);
    expect(repair.state.getSnapshot().report?.line).toContain("nothing to smooth");
    expect(historySnapshot(editor).steps).toHaveLength(stepsBefore);

    const flipsRes = await repair.delaunayFlips.execute({ dihedralLimit: 0 });
    expect(flipsRes?.flips).toBe(0);
    expect(repair.state.getSnapshot().report?.line).toContain("nothing to flip");
    expect(historySnapshot(editor).steps).toHaveLength(stepsBefore);
  });

  it("clears report, healerDelta, and inspect.repair.report when the referenced mesh is removed", () => {
    const { editor, store } = makeSceneEditor();
    const repair = editor.commands.repair;
    const a = addMesh(editor, "MeshA", makeBoxGeometry(5, 5, 5));
    const b = addMesh(editor, "MeshB", makeBoxGeometry(5, 5, 5, { cx: 20 }));

    repair.showReport(a.mesh, "Report for A", false);
    expect(repair.state.getSnapshot().report?.mesh).toBe(a.mesh);
    expect(inspect.repair.report).toBe("Report for A");

    // Removing a different mesh keeps A's report.
    editor.state.removeMesh(store, b, { undoable: false });
    expect(repair.state.getSnapshot().report?.mesh).toBe(a.mesh);
    expect(inspect.repair.report).toBe("Report for A");

    // Removing A clears A's report and inspect.repair.report.
    editor.state.removeMesh(store, a, { undoable: false });
    expect(repair.state.getSnapshot().report).toBeNull();
    expect(repair.state.getSnapshot().healerDelta).toBeNull();
    expect(inspect.repair.report).toBeNull();

    // Direct store.removeMesh also clears immediately.
    const c = addMesh(editor, "MeshC", makeBoxGeometry(5, 5, 5, { cx: 40 }));
    repair.showReport(c.mesh, "Report for C", false);
    store.removeMesh(c.mesh);
    expect(repair.state.getSnapshot().report).toBeNull();
    expect(inspect.repair.report).toBeNull();
  });

  it("blocks commands while runner.busy is true and detaches listeners on dispose()", async () => {
    const { editor, store } = makeSceneEditor();
    const repair = editor.commands.repair;
    const box = addMesh(editor, "BusyBox", makeBoxGeometry(5, 5, 5));
    editor.select(box.mesh);

    let release!: () => void;
    const pending = editor.runner.run({ id: "hold", label: "Hold" }, () => new Promise<void>((r) => { release = r; }));
    expect(repair.autoRepair.canExecute()).toBe(false);
    expect(repair.runOp.canExecute({ op: "orient" })).toBe(false);
    expect(repair.fillAllHoles.canExecute()).toBe(false);
    expect(repair.fillHole.canExecute({ loopIndex: 0 })).toBe(false);
    expect(repair.bridgePartialArcs.canExecute({ loopAVertices: [0, 1], loopBVertices: [2, 3] })).toBe(false);
    expect(repair.denoise.canExecute()).toBe(false);
    expect(repair.delaunayFlips.canExecute()).toBe(false);
    expect(repair.wrap.canExecute()).toBe(false);
    release();
    await pending;

    repair.showReport(box.mesh, "Kept after dispose", false);
    repair.dispose();
    repair.patch({ maxEdges: 999 });
    expect(repair.state.getSnapshot().maxEdges).toBe(64);
    repair.showReport(box.mesh, "Ignored", false);
    expect(repair.state.getSnapshot().report?.line).toBe("Kept after dispose");
    store.removeMesh(box.mesh);
    expect(repair.state.getSnapshot().report?.line).toBe("Kept after dispose");
  });

  it("reports wrap plan overflow cleanly and supports preset autoRepair", async () => {
    const { editor } = makeSceneEditor();
    const repair = editor.commands.repair;
    const openBox = addMesh(editor, "PresetBox", makeBoxGeometry(5, 5, 5, { omitBottomZ: true }));
    editor.select(openBox.mesh);

    const presetRes = await repair.autoRepair.execute({ preset: "scan3d" });
    expect(presetRes).toBeDefined();
    expect(repair.state.getSnapshot().report?.line).toContain("Auto repair (3D Scan, one undo step):");
    expect(repair.state.getSnapshot().healerDelta?.mesh).toBe(openBox.mesh);
    expect(inspect.repair.busy).toBeNull();

    const itemsBefore = editor.sceneState.getSnapshot().items.length;
    const overflowRes = await repair.wrap.execute({ detail: 128, maxVoxels: 64 });
    expect(overflowRes).toBeUndefined();
    expect(editor.sceneState.getSnapshot().items).toHaveLength(itemsBefore);
    expect(repair.state.getSnapshot().report?.failed).toBe(true);
    expect(repair.state.getSnapshot().report?.line).toContain("Wrap failed:");
    expect(inspect.repair.report).toBe(repair.state.getSnapshot().report?.line);
    expect(inspect.repair.busy).toBeNull();
  });

  it("clears stale healerDelta atomically when a subsequent non-autoRepair command succeeds", async () => {
    const { editor } = makeSceneEditor();
    const repair = editor.commands.repair;
    const openBox = addMesh(editor, "OpenBox", makeBoxGeometry(5, 5, 5, { omitBottomZ: true }));
    const otherBox = addMesh(editor, "OtherBox", makeBoxGeometry(5, 5, 5, { cx: 20, flipFirstFace: true }));
    editor.select(openBox.mesh);

    await repair.autoRepair.execute();
    expect(repair.state.getSnapshot().healerDelta?.mesh).toBe(openBox.mesh);

    let notifications = 0;
    const unsub = repair.state.subscribe(() => {
      notifications++;
    });
    try {
      await repair.runOp.execute({ op: "orient" }, otherBox.mesh);
    } finally {
      unsub();
    }

    const snap = repair.state.getSnapshot();
    expect(notifications).toBe(1);
    expect(snap.healerDelta).toBeNull();
    expect(snap.report?.mesh).toBe(otherBox.mesh);
    expect(snap.report?.failed).toBe(false);
    expect(snap.report?.line).toContain("Orient:");
    expect(inspect.repair.report).toBe(snap.report?.line);
  });

  it("exports matching pure helpers from shared/domain/repair-options and use-repair-options", () => {
    expect(AUTO_REPAIR_ANY_SIZE).toBe(1e9);
    expect(REEXPORTED_ANY_SIZE).toBe(AUTO_REPAIR_ANY_SIZE);
    expect(REEXPORTED_DEFAULTS).toBe(DEFAULT_REPAIR_OPTIONS);
    expect(DEFAULT_REPAIR_OPTIONS.maxEdges).toBe(64);
    expect(DEFAULT_REPAIR_OPTIONS.weldTolerance).toBe(1e-5);
    expect(DEFAULT_REPAIR_OPTIONS.minTriangles).toBe(500);
    expect(wholeAtLeast("", 3)).toBe(3);
    expect(wholeAtLeast("7.6", 1)).toBe(8);
    expect(reexportedWholeAtLeast).toBe(wholeAtLeast);
    expect(wholeNumber("-2.4")).toBe(-2);
    expect(wholeNumber("bad")).toBe(0);
    expect(reexportedWholeNumber).toBe(wholeNumber);
    expect(voxelSizeField("")).toEqual({});
    expect(voxelSizeField("-1")).toEqual({});
    expect(voxelSizeField("0.25")).toEqual({ voxelSize: 0.25 });
    expect(reexportedVoxelSizeField).toBe(voxelSizeField);
    expect(buildAutoRepairRequest({ weldTolerance: 1e-4, minTriangles: 10, maxEdges: 0, fair: false })).toEqual({
      kind: "auto",
      weldTolerance: 1e-4,
      minTriangles: 10,
      maxEdges: Number.POSITIVE_INFINITY,
      fair: false,
    });
    expect(
      formatRepairOpReport("orient", {
        flippedTriangles: 2,
        patches: 1,
        nonOrientablePatches: 0,
        flippedOutwardComponents: 0,
      }),
    ).toBe("Orient: flipped 2 triangles in 1 patch");
  });

  it("preserves Slivers and Self-intersect tris counts in healerDelta and forwards checkSelfIntersections to analyze", async () => {
    const { editor } = makeSceneEditor();
    const repair = editor.commands.repair;
    const openBox = addMesh(editor, "OpenBox", makeBoxGeometry(5, 5, 5, { omitBottomZ: true }));
    editor.select(openBox.mesh);

    const analyzeSpy = vi.spyOn(editor.store.scene as Scene, "analyze");
    await repair.autoRepair.execute({ checkSelfIntersections: true });

    expect(analyzeSpy).toHaveBeenCalled();
    expect(analyzeSpy.mock.calls.every(([, opts]) => opts?.selfIntersection === true)).toBe(true);
    const generalDelta = repair.state.getSnapshot().healerDelta?.text ?? "";
    expect(generalDelta).toContain("Holes:");
    expect(generalDelta).toContain("Slivers:");
    expect(generalDelta).toContain("Self-intersect tris:");

    // Preset path with checkSelfIntersections: true also includes full healer delta and forwards selfIntersection: true.
    analyzeSpy.mockClear();
    repair.patch({ preset: "cadImport" });
    await repair.autoRepair.execute({ checkSelfIntersections: true });
    expect(analyzeSpy).toHaveBeenCalled();
    expect(analyzeSpy.mock.calls.every(([, opts]) => opts?.selfIntersection === true)).toBe(true);
    const presetDelta = repair.state.getSnapshot().healerDelta?.text ?? "";
    expect(presetDelta).toContain("Slivers:");
    expect(presetDelta).toContain("Self-intersect tris:");
  });

  it("formats autoRepair general+auto stage reports using view.units", async () => {
    const { editor } = makeSceneEditor();
    const repair = editor.commands.repair;
    const box = addMesh(editor, "UnitBox", makeBoxGeometry(5, 5, 5));
    editor.select(box.mesh);
    editor.view.setUnits("in");

    const repairSpy = vi.spyOn(editor.store, "repair").mockResolvedValueOnce({
      smooth: { moved: 3, maxDisplacement: 25.4 },
    } as unknown as Awaited<ReturnType<typeof editor.store.repair>>);
    try {
      await repair.autoRepair.execute({ preset: "general", selfIntersectionMode: "auto" });
    } finally {
      repairSpy.mockRestore();
    }

    expect(repair.state.getSnapshot().report?.line).toContain("Smooth: moved 3 vertices (max 1 in)");
  });
});
