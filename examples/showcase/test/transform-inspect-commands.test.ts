// Integration tests for headless `TransformCommands` (`editor.commands.transform`)
// and `InspectCommands` (`editor.commands.inspect`) backed by real WASM `Scene`,
// `createSceneStore`, `Editor`, and `Editor`.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { init, type PlacementInput, Scene, type Vec3 } from "fast-mesh-wasm";
import { createSceneStore, type SceneStore } from "fast-mesh-wasm/store";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Item } from "../src/editor-core/state/types";
import { Editor } from "../src/editor-core";
import {
  applyTransform as canonicalApplyTransform,
  placeMesh as canonicalPlaceMesh,
  readPlacedMesh as canonicalReadPlacedMesh,
} from "../src/engine/ops/placement-ops";
import {
  applyTransform as legacyApplyTransform,
  placeMesh as legacyPlaceMesh,
  readPlacedMesh as legacyReadPlacedMesh,
} from "../src/engine/ops/placement-ops";
import {
  moveToOrigin as legacyMoveToOrigin,
  planeToLocal as legacyPlaneToLocal,
  planeToWorld as legacyPlaneToWorld,
  worldBounds as legacyWorldBounds,
} from "../src/features/transform/ux/placement-math";
import {
  moveToOrigin as canonicalMoveToOrigin,
  planeToLocal as canonicalPlaneToLocal,
  planeToWorld as canonicalPlaneToWorld,
  worldBounds as canonicalWorldBounds,
} from "../src/shared/domain/placement-math";
import { fitAt } from "../src/shared/domain/primitive-fit";

const cleanups: (() => void)[] = [];

beforeAll(async () => {
  const candidates = [
    resolve(process.cwd(), "../../packages/fast-mesh-wasm/dist/wasm/fast_mesh_wasm_bg.wasm"),
    resolve(process.cwd(), "packages/fast-mesh-wasm/dist/wasm/fast_mesh_wasm_bg.wasm"),
  ];
  const wasmPath = candidates.find((p) => existsSync(p));
  if (!wasmPath) {
    throw new Error(`Missing prebuilt Wasm binary in: ${candidates.join(", ")}`);
  }
  await init(readFileSync(wasmPath));
});

afterEach(() => {
  for (const fn of cleanups.splice(0).reverse()) {
    fn();
  }
});

function addBox(
  store: SceneStore,
  editor: Editor,
  name: string,
  center: [number, number, number] = [0, 0, 0],
  half: [number, number, number] = [1, 2, 3],
): Item {
  const [cx, cy, cz] = center;
  const [hx, hy, hz] = half;
  const positions = Float64Array.from([
    cx - hx, cy - hy, cz - hz,
    cx + hx, cy - hy, cz - hz,
    cx + hx, cy + hy, cz - hz,
    cx - hx, cy + hy, cz - hz,
    cx - hx, cy - hy, cz + hz,
    cx + hx, cy - hy, cz + hz,
    cx + hx, cy + hy, cz + hz,
    cx - hx, cy + hy, cz + hz,
  ]);
  const indices = Uint32Array.from([
    0, 2, 1, 0, 3, 2,
    4, 5, 6, 4, 6, 7,
    0, 1, 5, 0, 5, 4,
    2, 3, 7, 2, 7, 6,
    0, 4, 7, 0, 7, 3,
    1, 2, 6, 1, 6, 5,
  ]);
  return editor.document.addMesh(store, {
    name,
    positions,
    indices,
    center,
    radius: Math.hypot(hx, hy, hz),
    volumeId: null,
    preset: null,
  });
}

function addWedge(store: SceneStore, editor: Editor, name: string): Item {
  const corners = [
    [0, 0, 0],
    [3, 0, 0],
    [3, 2, 0],
    [0, 2, 0],
    [0, 0, 1],
    [3, 0, 1.8],
    [2.4, 2, 1.1],
    [0, 2, 1.4],
  ];
  const positions = Float64Array.from(corners.flat());
  const indices = Uint32Array.from([
    0, 2, 1, 0, 3, 2,
    4, 5, 6, 4, 6, 7,
    0, 1, 5, 0, 5, 4,
    1, 2, 6, 1, 6, 5,
    2, 3, 7, 2, 7, 6,
    3, 0, 4, 3, 4, 7,
  ]);
  return editor.document.addMesh(store, {
    name,
    positions,
    indices,
    center: [1.5, 1, 0.9],
    radius: 2,
    volumeId: null,
    preset: null,
  });
}

function addCylinder(store: SceneStore, editor: Editor, name: string, radius = 2, height = 6, segments = 24): Item {
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const x = Math.cos(a) * radius;
    const z = Math.sin(a) * radius;
    pos.push(x, -height / 2, z);
    pos.push(x, height / 2, z);
  }
  const bottomCenter = pos.length / 3;
  pos.push(0, -height / 2, 0);
  const topCenter = pos.length / 3;
  pos.push(0, height / 2, 0);
  for (let i = 0; i < segments; i++) {
    const next = (i + 1) % segments;
    const b0 = i * 2;
    const t0 = b0 + 1;
    const b1 = next * 2;
    const t1 = b1 + 1;
    idx.push(b0, b1, t1, b0, t1, t0);
    idx.push(bottomCenter, b1, b0);
    idx.push(topCenter, t0, t1);
  }
  return editor.document.addMesh(store, {
    name,
    positions: Float64Array.from(pos),
    indices: Uint32Array.from(idx),
    center: [0, 0, 0],
    radius: Math.hypot(radius, height / 2),
    volumeId: null,
    preset: null,
  });
}

function setup() {
  const scene = new Scene();
  const store = createSceneStore(scene);
  const editor = new Editor({ store  });
  cleanups.push(() => {
    editor.dispose();
    store.dispose();
    scene.free();
  });
  return { scene, store, editor };
}

function bounds(scene: Scene, item: Item) {
  const b = canonicalWorldBounds(canonicalReadPlacedMesh(scene, item.mesh))!;
  return { min: b.min.map((v) => v + 0), max: b.max.map((v) => v + 0) };
}

const rotZ = (a: number): number[] => [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1];

describe("promoted pure modules re-exports", () => {
  it("re-exports canonical placement math and placement ops from legacy paths", () => {
    expect(legacyMoveToOrigin).toBe(canonicalMoveToOrigin);
    expect(legacyWorldBounds).toBe(canonicalWorldBounds);
    expect(legacyPlaneToLocal).toBe(canonicalPlaneToLocal);
    expect(legacyPlaneToWorld).toBe(canonicalPlaneToWorld);
    expect(legacyReadPlacedMesh).toBe(canonicalReadPlacedMesh);
    expect(legacyPlaceMesh).toBe(canonicalPlaceMesh);
    expect(legacyApplyTransform).toBe(canonicalApplyTransform);
  });
});

describe("TransformCommands", () => {
  it("moveToOriginBottom moves an offset box synchronously so min[up] === 0 and X/Y centered at 0, and undo restores it", () => {
    const { scene, store, editor } = setup();
    const box = addBox(store, editor, "Box", [10, 20, 30], [1, 2, 3]);
    editor.select(box.mesh);
    scene.clearHistory();

    const original = scene.placement(box.mesh);
    expect(editor.commands.transform.moveToOriginBottom.canExecute()).toBe(true);
    editor.commands.transform.moveToOriginBottom.execute();

    expect(bounds(scene, box)).toEqual({ min: [-1, -2, 0], max: [1, 2, 6] });
    expect(scene.canUndo()).toBe(true);

    // Repeating is a no-op (no second undo entry).
    const beforeNoOp = editor.view.getSnapshot().historyStack.cursor;
    expect(editor.commands.transform.moveToOriginBottom.execute()).toBeNull();
    expect(editor.view.getSnapshot().historyStack.cursor).toBe(beforeNoOp);

    editor.undo();
    expect(scene.placement(box.mesh)).toEqual(original);
    expect(scene.canUndo()).toBe(false);
  });

  it("moveToOriginCenter centers an offset box at (0, 0, 0) and blocks locked meshes", () => {
    const { scene, store, editor } = setup();
    const box = addBox(store, editor, "Box", [10, 20, 30], [1, 2, 3]);
    editor.select(box.mesh);
    scene.clearHistory();

    editor.commands.transform.moveToOriginCenter.execute();
    expect(bounds(scene, box)).toEqual({ min: [-1, -2, -3], max: [1, 2, 3] });
    expect(editor.commands.transform.moveToOriginCenter.execute()).toBeNull();

    editor.document.setMeshLocked(box.mesh, true);
    expect(editor.commands.transform.moveToOriginCenter.canExecute()).toBe(false);
    expect(editor.commands.transform.moveToOriginBottom.canExecute()).toBe(false);
  });

  it("applyTransform bakes non-identity placement in 1 undo step, no-ops on identity, and blocks locked meshes", async () => {
    const { scene, store, editor } = setup();
    const box = addBox(store, editor, "Box", [10, 20, 30], [1, 2, 3]);
    editor.select(box.mesh);
    const placement: PlacementInput = {
      rotation: [0, -1, 0, 1, 0, 0, 0, 0, 1],
      translation: [5, -7, 2],
      scale: [2, 1, 1],
    };
    store.setPlacement(box.mesh, placement);
    scene.clearHistory();

    const beforeBounds = bounds(scene, box);
    const beforePositions = Array.from(scene.views(box.mesh).positions());
    const cursorBefore = editor.view.getSnapshot().historyStack.cursor;

    const applied = await editor.commands.transform.applyTransform.execute();
    expect(applied).toBe(true);
    expect(scene.placement(box.mesh)).toEqual({
      rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      translation: [0, 0, 0],
      scale: [1, 1, 1],
    });
    expect(bounds(scene, box)).toEqual(beforeBounds);
    const cursorAfter = editor.view.getSnapshot().historyStack.cursor;
    expect(cursorAfter).toBe(cursorBefore + 1);
    expect(editor.view.getSnapshot().historyStack.steps[cursorAfter - 1]?.label).toBe("Apply Transform");

    // Calling again on identity placement is a no-op with no history entry added.
    const second = await editor.commands.transform.applyTransform.execute();
    expect(second).toBe(false);
    expect(editor.view.getSnapshot().historyStack.cursor).toBe(cursorAfter);

    editor.undo();
    expect(scene.placement(box.mesh).translation).toEqual([5, -7, 2]);
    expect(Array.from(scene.views(box.mesh).positions())).toEqual(beforePositions);
    expect(scene.canUndo()).toBe(false);

    // Locked mesh guard
    editor.document.setMeshLocked(box.mesh, true);
    expect(editor.commands.transform.applyTransform.canExecute()).toBe(false);
    expect(await editor.commands.transform.applyTransform.execute()).toBeUndefined();
  });

  it("detectSymmetry populates state.symmetry without pushing history (even when locked) and clears on mesh removal", async () => {
    const { scene, store, editor } = setup();
    const box = addBox(store, editor, "Box", [10, 20, 30], [2, 1, 0.5]);
    store.setPlacement(box.mesh, { rotation: rotZ(Math.PI / 4), translation: [5, -3, 2] });
    editor.select(box.mesh);
    scene.clearHistory();

    editor.document.setMeshLocked(box.mesh, true);
    expect(editor.commands.transform.detectSymmetry.canExecute()).toBe(true);

    const detected = await editor.commands.transform.detectSymmetry.execute();
    expect(detected).toBeDefined();
    expect(editor.document.getSnapshot().symmetry).toEqual(detected);
    expect(detected!.mesh).toBe(box.mesh);
    expect(detected!.score).toBeGreaterThan(0.99);
    expect(scene.canUndo()).toBe(false);

    // mirrorAcrossSymmetry requires unlocked target mesh and returns true when mirrored.
    expect(editor.commands.transform.mirrorAcrossSymmetry.canExecute()).toBe(false);
    editor.document.setMeshLocked(box.mesh, false);
    expect(editor.commands.transform.mirrorAcrossSymmetry.canExecute()).toBe(true);
    expect(await editor.commands.transform.mirrorAcrossSymmetry.execute()).toBe(true);
    expect(scene.canUndo()).toBe(true);
    editor.undo();
    expect(scene.canUndo()).toBe(false);

    // Removing the mesh clears symmetry automatically.
    editor.document.removeMesh(store, box);
    expect(editor.document.getSnapshot().symmetry).toBeNull();
  });

  it("applyTransform leaves the symmetry plane and what was fitted where they are, and so do its undo and redo", async () => {
    const { store, editor } = setup();
    const box = addBox(store, editor, "Box", [10, 20, 30], [2, 1, 0.5]);
    editor.select(box.mesh);
    store.setPlacement(box.mesh, { rotation: rotZ(Math.PI / 5), translation: [5, -3, 2] });
    await editor.commands.transform.detectSymmetry.execute();
    await editor.commands.inspect.fitPrimitive.execute({ kind: "plane" });
    store.setPlacement(box.mesh, { rotation: rotZ(1), translation: [-4, 7, 1] });

    /** Both planes in the world: how far from its origin, and which way they face. */
    const planes = () => {
      const { metrology, symmetry } = editor.document.getSnapshot();
      const matrix = store.scene.matrix4(box.mesh);
      const plane = canonicalPlaneToWorld(matrix, symmetry!.point, symmetry!.normal);
      const { primitive } = fitAt(metrology.fittedPrimitive!, matrix).report;
      const face = primitive as Extract<typeof primitive, { kind: "plane" }>;
      return [
        [plane.point, plane.normal],
        [face.origin, face.normal],
      ].flatMap(([p, n]) => [...n, p[0] * n[0] + p[1] * n[1] + p[2] * n[2]]);
    };
    const same = planes().map((c) => expect.closeTo(c, 4));
    expect(await editor.commands.transform.applyTransform.execute()).toBe(true);
    expect(planes()).toEqual(same);
    editor.undo();
    expect(planes()).toEqual(same);
    editor.redo();
    expect(planes()).toEqual(same);
  });

  it("mirrorAcrossSymmetry distinguishes mirrored (true), empty-mesh no-op (false), and busy skip (undefined)", async () => {
    const { scene, store, editor } = setup();
    const box = addBox(store, editor, "Box", [0, 0, 0], [1, 1, 1]);
    const plane = {
      mesh: box.mesh,
      point: [0, 0, 0] as [number, number, number],
      normal: [1, 0, 0] as [number, number, number],
      errorRms: 0,
      score: 1,
    };
    editor.document.setSymmetry(plane);
    scene.clearHistory();

    // Busy skip returns undefined and does not clear or run while another command is active.
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const active = editor.runner.run({ id: "test:hold", label: "Hold", recordHistory: false }, async () => {
      await gate;
    });
    expect(editor.commands.transform.mirrorAcrossSymmetry.canExecute()).toBe(false);
    expect(await editor.commands.transform.mirrorAcrossSymmetry.execute()).toBeUndefined();
    expect(editor.commands.transform.detectSymmetry.canExecute(box.mesh)).toBe(false);
    expect(await editor.commands.transform.detectSymmetry.execute(box.mesh)).toBeUndefined();
    release();
    await active;
    expect(scene.canUndo()).toBe(false);

    // Empty mesh (no live vertices) returns false and records no undo step.
    const empty = editor.document.addMesh(store, {
      name: "Empty",
      positions: new Float64Array(0),
      indices: new Uint32Array(0),
      center: [0, 0, 0],
      radius: 0,
      volumeId: null,
      preset: null,
    });
    scene.clearHistory();
    const emptyPlane = { ...plane, mesh: empty.mesh };
    expect(await editor.commands.transform.mirrorAcrossSymmetry.execute({ plane: emptyPlane })).toBe(false);
    expect(scene.canUndo()).toBe(false);
  });

  it("mirrorAcrossSymmetry transforms plane point and normal using matrix4(plane.mesh) when options.mesh !== plane.mesh", async () => {
    const { scene, store, editor } = setup();
    const planeOwner = addBox(store, editor, "PlaneOwner", [0, 0, 0], [1, 1, 1]);
    const target = addBox(store, editor, "Target", [0, 0, 0], [1, 1, 1]);
    store.setPlacement(planeOwner.mesh, { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [10, 0, 0] });
    store.setPlacement(target.mesh, { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0] });
    scene.clearHistory();

    // Local plane x = 0 on planeOwner sits at world x = 10; mirroring Target ([-1, 1]) yields [19, 21].
    const plane = {
      mesh: planeOwner.mesh,
      point: [0, 0, 0] as [number, number, number],
      normal: [1, 0, 0] as [number, number, number],
      errorRms: 0,
      score: 1,
    };
    expect(await editor.commands.transform.mirrorAcrossSymmetry.execute({ mesh: target.mesh, plane })).toBe(true);
    const b = bounds(scene, target);
    expect(b.min[0]).toBeCloseTo(19, 6);
    expect(b.max[0]).toBeCloseTo(21, 6);

    // Removing planeOwner makes explicit plane.mesh stale even while target stays live.
    editor.document.removeMesh(store, planeOwner);
    expect(editor.commands.transform.mirrorAcrossSymmetry.canExecute({ mesh: target.mesh, plane })).toBe(false);
    expect(await editor.commands.transform.mirrorAcrossSymmetry.execute({ mesh: target.mesh, plane })).toBeUndefined();
  });

  it("icpAlign, multistageAlign, and landmarkAlign commit 1 undo step and respect moving lock", async () => {
    const { scene, store, editor } = setup();
    const fixed = addWedge(store, editor, "Fixed");
    const moving = addWedge(store, editor, "Moving");
    store.setPlacement(moving.mesh, { rotation: rotZ(0.25), translation: [0.4, -0.3, 0.2] });
    scene.clearHistory();

    editor.document.setAlignPair({ moving: moving.mesh, fixed: fixed.mesh });
    editor.document.setMeshLocked(moving.mesh, true);
    expect(editor.commands.transform.icpAlign.canExecute()).toBe(false);
    expect(editor.commands.transform.multistageAlign.canExecute()).toBe(false);
    expect(
      editor.commands.transform.landmarkAlign.canExecute({
        pairs: [
          { source: [0, 0, 0], target: [0, 0, 0] },
          { source: [1, 0, 0], target: [1, 0, 0] },
          { source: [0, 1, 0], target: [0, 1, 0] },
        ],
      }),
    ).toBe(false);

    editor.document.setMeshLocked(moving.mesh, false);
    const icp = await editor.commands.transform.icpAlign.execute();
    expect(icp).toBeDefined();
    expect(editor.commands.transform.state.getSnapshot().icpResult).toEqual(icp);
    expect(scene.canUndo()).toBe(true);
    editor.undo();
    expect(scene.canUndo()).toBe(false);

    const multi = await editor.commands.transform.multistageAlign.execute();
    expect(multi).toBeDefined();
    expect(editor.commands.transform.state.getSnapshot().multistageResult).toEqual(multi);
    expect(scene.canUndo()).toBe(true);
    editor.undo();
    expect(scene.canUndo()).toBe(false);

    // The same four corners on both, each in its own mesh's coordinates.
    const corners: Vec3[] = [
      [-1.5, -1, -0.9],
      [1.5, -1, -0.9],
      [-1.5, 1, -0.9],
      [-1.5, -1, 0.1],
    ];
    const pairs = corners.map((corner) => ({ source: corner, target: corner }));
    const lm = await editor.commands.transform.landmarkAlign.execute({ pairs });
    expect(lm?.rmse).toBeLessThan(1e-6);
    expect(editor.commands.transform.state.getSnapshot().landmarkResult).toEqual(lm);
    expect(scene.canUndo()).toBe(true);
    editor.undo();
    expect(scene.canUndo()).toBe(false);
  });
});

describe("InspectCommands", () => {
  it("applySurfaceField({ mode: 'thickness' }) and measureSelected update state with recordHistory: false", async () => {
    const { scene, store, editor } = setup();
    const box = addBox(store, editor, "Box", [0, 0, 0], [2, 2, 2]);
    editor.select(box.mesh);
    editor.document.setMeshLocked(box.mesh, true);
    scene.clearHistory();

    const applied = await editor.commands.inspect.applySurfaceField.execute({ mode: "thickness" });
    expect(applied).toBeDefined();
    expect(applied!.summary).not.toBeNull();
    expect(editor.document.getSnapshot().lastFieldSummary).toEqual(applied!.summary);
    expect(editor.document.getSnapshot().lastFieldSummary!.count).toBeGreaterThan(0);
    expect(scene.canUndo()).toBe(false);

    // Missing or self target for mode: "distance" is rejected before entering runner, leaving prior field/summary intact.
    expect(editor.commands.inspect.applySurfaceField.canExecute({ mode: "distance" })).toBe(false);
    expect(await editor.commands.inspect.applySurfaceField.execute({ mode: "distance" })).toBeUndefined();
    expect(editor.commands.inspect.applySurfaceField.canExecute({ mode: "distance", target: box.mesh })).toBe(false);
    expect(await editor.commands.inspect.applySurfaceField.execute({ mode: "distance", target: box.mesh })).toBeUndefined();
    expect(editor.document.getSnapshot().surfaceField.mode).toBe("thickness");
    expect(editor.document.getSnapshot().lastFieldSummary).toEqual(applied!.summary);
    expect(scene.canUndo()).toBe(false);

    editor.commands.inspect.clearSurfaceField.execute();
    expect(editor.document.getSnapshot().lastFieldSummary).toBeNull();
    expect(scene.canUndo()).toBe(false);

    const measured = await editor.commands.inspect.measureSelected.execute();
    expect(measured).toBeDefined();
    expect(editor.document.getSnapshot().metrology.measure?.result).toEqual(measured);
    expect(measured!.volume).toBeCloseTo(64, 4);
    expect(scene.canUndo()).toBe(false);
  });

  it("fitPrimitive, sliceContours run with recordHistory: false, and alignToFittedPrimitive records 1 undo step", async () => {
    const { scene, store, editor } = setup();
    const cyl = addCylinder(store, editor, "Cyl", 2, 6, 24);
    editor.select(cyl.mesh);
    scene.clearHistory();

    const fit = await editor.commands.inspect.fitPrimitive.execute({ kind: "cylinder" });
    expect(fit).toBeDefined();
    expect(fit!.primitive.kind).toBe("cylinder");
    expect(editor.document.getSnapshot().metrology.fittedPrimitive?.report).toEqual(fit);
    expect(scene.canUndo()).toBe(false);

    const slices = await editor.commands.inspect.sliceContours.execute({ normal: [0, 1, 0] });
    expect(slices).toBeDefined();
    expect(slices!.length).toBe(1);
    expect(editor.document.getSnapshot().metrology.contourSlices?.slices).toEqual(slices);
    expect(scene.canUndo()).toBe(false);

    editor.document.setMeshLocked(cyl.mesh, true);
    expect(editor.commands.inspect.alignToFittedPrimitive.canExecute()).toBe(false);
    editor.document.setMeshLocked(cyl.mesh, false);
    expect(editor.commands.inspect.alignToFittedPrimitive.canExecute()).toBe(true);

    const placement = await editor.commands.inspect.alignToFittedPrimitive.execute({ targetAxis: [0, 0, 1] });
    expect(placement).toBeDefined();
    expect(scene.canUndo()).toBe(true);
    editor.undo();
    expect(scene.canUndo()).toBe(false);
  });

  it("alignToFittedPrimitive goes by where the mesh is now, and only with the mesh it was fitted to", async () => {
    const { store, editor } = setup();
    const { alignToFittedPrimitive, fitPrimitive } = editor.commands.inspect;
    const X: Vec3 = [1, 0, 0];
    const boxOf = ({ mesh }: Item) => {
      const box = canonicalWorldBounds(canonicalReadPlacedMesh(store.scene, mesh))!;
      return [...box.min, ...box.max];
    };
    /** Where the cylinder lies along X once `between` came after its fit. */
    const alongX = async (between: (cyl: Item) => unknown) => {
      const cyl = addCylinder(store, editor, "Cyl", 2, 6, 24);
      editor.select(cyl.mesh);
      await fitPrimitive.execute({ kind: "cylinder" });
      await between(cyl);
      expect(await alignToFittedPrimitive.execute({ targetAxis: X })).toBeDefined();
      return boxOf(cyl);
    };
    const straight = await alongX(() => {});
    expect(straight.map(Math.abs)).toEqual([3, 2, 2, 3, 2, 2].map((c) => expect.closeTo(c, 3)));
    const same = straight.map((c) => expect.closeTo(c, 3));
    expect(await alongX(() => alignToFittedPrimitive.execute({ targetAxis: [0, 0, 1] }))).toEqual(same);
    expect(await alongX(() => alignToFittedPrimitive.execute({ targetAxis: X }))).toEqual(same);
    expect(
      await alongX(({ mesh }) => store.setPlacement(mesh, { rotation: rotZ(1), translation: [5, -3, 2] })),
    ).toEqual(same);
    expect(
      await alongX(async (cyl) => {
        await alignToFittedPrimitive.execute({ targetAxis: [0, 0, 1] });
        await editor.commands.transform.applyTransform.execute(cyl.mesh);
      }),
    ).toEqual(same);

    const other = addCylinder(store, editor, "Other", 2, 6, 24);
    const before = boxOf(other);
    editor.select(other.mesh);
    expect(alignToFittedPrimitive.canExecute({ targetAxis: X })).toBe(false);
    expect(await alignToFittedPrimitive.execute({ targetAxis: X })).toBeUndefined();
    expect(boxOf(other)).toEqual(before);
  });

  it("clears the metrology overlays on mesh removal and reconciles deleted distance-field targets", async () => {
    const { store, editor } = setup();
    const cyl = addCylinder(store, editor, "CylOverlay", 2, 6, 24);
    const target = addBox(store, editor, "DistTarget", [5, 0, 0], [1, 1, 1]);
    editor.select(cyl.mesh);

    await editor.commands.inspect.fitPrimitive.execute({ kind: "cylinder" });
    await editor.commands.inspect.sliceContours.execute({ normal: [0, 1, 0] });
    expect(editor.document.getSnapshot().metrology.fittedPrimitive).not.toBeNull();
    expect(editor.document.getSnapshot().metrology.contourSlices).not.toBeNull();

    // Removing the inspected mesh clears EditorDocument.metrology overlays atomically.
    editor.document.removeMesh(store, cyl);
    expect(editor.document.getSnapshot().metrology.fittedPrimitive).toBeNull();
    expect(editor.document.getSnapshot().metrology.contourSlices).toBeNull();

    // Distance surface field: deleting target while inspected mesh stays live clears lastFieldSummary
    // and prevents updateSurfaceFieldAppearance from forwarding a dead target handle to store.setDisplay.
    const box = addBox(store, editor, "DistSource", [0, 0, 0], [1, 1, 1]);
    const applied = await editor.commands.inspect.applySurfaceField.execute({
      mesh: box.mesh,
      mode: "distance",
      target: target.mesh,
    });
    expect(applied?.summary).not.toBeNull();
    expect(editor.document.getSnapshot().lastFieldSummary).not.toBeNull();

    const setDisplaySpy = vi.spyOn(store, "setDisplay");
    try {
      editor.document.removeMesh(store, target);
      expect(editor.document.getSnapshot().lastFieldSummary).toBeNull();
      expect(editor.document.getSnapshot().surfaceField.mode).toBe("none");
      expect(editor.document.getSnapshot().surfaceField.target).toBeNull();

      // Even if distance mode is set with a stale target handle, setDisplay must not receive the dead target.
      setDisplaySpy.mockClear();
      editor.document.setSurfaceField({ mode: "distance", mesh: box.mesh, target: target.mesh });
      editor.commands.inspect.updateSurfaceFieldAppearance({ map: "viridis", target: target.mesh });
      expect(setDisplaySpy).not.toHaveBeenCalled();
    } finally {
      setDisplaySpy.mockRestore();
    }
  });
});
