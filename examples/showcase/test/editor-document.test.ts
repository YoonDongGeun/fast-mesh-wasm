// Unit tests for EditorDocument atomic mesh-removal cleanup and Editor AbortSignal disposal.
import type {
  ContourSlice,
  FieldHandle,
  FittedPrimitiveReport,
  MeasureResult,
  MeshHandle,
  Scene,
} from "fast-mesh-wasm";
import type { EditorCommand } from "fast-mesh-wasm/editor";
import { createSceneStore, type SceneStore } from "fast-mesh-wasm/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppState } from "../src/app/state/app-state";
import { EditorDocument } from "../src/editor-core/document/editor-document";
import { Editor } from "../src/editor-core/editor";
import { createTestEditor } from "./helpers/editor-harness";

function createInspectSpyScene() {
  let nextId = 0;
  const live = new Set<MeshHandle>();
  const removeField = vi.fn();
  const setColoring = vi.fn();
  const scene = {
    addMesh: () => {
      const h = { __mesh: ++nextId } as unknown as MeshHandle;
      live.add(h);
      return h;
    },
    removeMesh: (m: MeshHandle) => {
      live.delete(m);
    },
    onChanges: () => () => {},
    onHistory: () => () => {},
    onPermanent: () => () => {},
    historyBudget: () => 0,
    setHistoryBudget: () => {},
    canUndo: () => false,
    canRedo: () => false,
    undoCount: () => 0,
    redoCount: () => 0,
    undo: () => [],
    redo: () => [],
    beginStep: () => {},
    endStep: () => false,
    cancelStep: () => {},
    clearHistory: () => {},
    recordEntry: () => {},
    meshes: () => [...live],
    inspect: {
      removeField,
      setColoring,
    },
  } as unknown as Scene;
  return { scene, removeField, setColoring };
}

function addBoxItem(doc: EditorDocument, store: SceneStore, name: string) {
  const pos = new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const idx = new Uint32Array([0, 1, 2]);
  return doc.addMesh(store, {
    name,
    positions: pos,
    indices: idx,
    center: [0, 0, 0],
    radius: 1,
    volumeId: null,
    preset: null,
  });
}

const FAKE_PRIMITIVE_REPORT = {
  primitive: { kind: "sphere", center: [0, 0, 0], radius: 1 },
  rmsError: 0.01,
  maxError: 0.02,
} as unknown as FittedPrimitiveReport;

const FAKE_CONTOUR_SLICES = [
  { plane: { origin: [0, 0, 0], normal: [0, 0, 1] }, loops: [] },
] as unknown as readonly ContourSlice[];

const FAKE_MEASURE = {
  volume: 1,
  surfaceArea: 6,
  bboxMin: [0, 0, 0],
  bboxMax: [1, 1, 1],
} as unknown as MeasureResult;

const cleanups: (() => void)[] = [];

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()!();
  }
});

describe("EditorDocument atomic cleanup & Editor disposal", () => {
  it("clears symmetry, surfaceField, metrology, boolPair.target, and alignPair.moving in a single notification on mesh removal", () => {
    const { scene, removeField } = createInspectSpyScene();
    const store = createSceneStore(scene);
    const editor = new Editor({ store });
    cleanups.push(() => editor.dispose());

    const itemA = addBoxItem(editor.document, store, "A");
    const itemB = addBoxItem(editor.document, store, "B");
    const fieldHandle = { __field: 1 } as unknown as FieldHandle;

    editor.document.setSymmetry({
      mesh: itemA.mesh,
      point: [0, 0, 0],
      normal: [1, 0, 0],
      errorRms: 0.01,
      score: 0.99,
    });
    editor.document.setSurfaceField({
      mode: "thickness",
      mesh: itemA.mesh,
      target: null,
      map: "turbo",
      min: 0,
      max: 5,
      maxDistance: 10,
    });
    editor.document.setSurfaceFieldValues({
      mesh: itemA.mesh,
      values: new Float32Array([1, 2, 3]),
      map: "turbo",
      min: 0,
      max: 5,
    });
    editor.document.setActiveField({
      mesh: itemA.mesh,
      field: fieldHandle,
      target: null,
    });
    editor.document.setLastFieldSummary({ min: 1, max: 3, mean: 2, count: 3 });
    editor.document.setMetrology({
      fittedPrimitive: { mesh: itemA.mesh, report: FAKE_PRIMITIVE_REPORT },
      showPrimitiveOverlay: true,
      contourSlices: { mesh: itemA.mesh, slices: FAKE_CONTOUR_SLICES },
      showContoursOverlay: true,
      measure: { mesh: itemA.mesh, result: FAKE_MEASURE },
    });
    editor.document.setBoolPair({ target: itemA.mesh, source: itemB.mesh });
    editor.document.setAlignPair({ moving: itemA.mesh, fixed: itemB.mesh });

    const notifications = vi.fn();
    const unsub = editor.document.subscribe(notifications);
    cleanups.push(unsub);

    editor.document.removeMesh(store, itemA);

    expect(notifications).toHaveBeenCalledTimes(1);
    const snap = editor.document.getSnapshot();
    expect(snap.items.map((i) => i.mesh)).toEqual([itemB.mesh]);
    expect(snap.symmetry).toBeNull();
    expect(snap.surfaceField.mode).toBe("none");
    expect(snap.surfaceField.mesh).toBeNull();
    expect(snap.surfaceField.target).toBeNull();
    expect(snap.surfaceFieldValues).toBeNull();
    expect(snap.activeField).toEqual({ mesh: null, field: null, target: null });
    expect(snap.lastFieldSummary).toBeNull();
    expect(snap.metrology.fittedPrimitive).toBeNull();
    expect(snap.metrology.contourSlices).toBeNull();
    expect(snap.metrology.measure).toBeNull();
    expect(snap.boolPair).toEqual({ target: null, source: itemB.mesh });
    expect(snap.alignPair).toEqual({ moving: null, fixed: itemB.mesh });
    expect(removeField).toHaveBeenCalledWith(fieldHandle);
  });

  it("resets distance surfaceField, clears activeField/lastFieldSummary, and clears coloring on surviving mesh when target is removed", () => {
    const { scene, removeField, setColoring } = createInspectSpyScene();
    const store = createSceneStore(scene);
    const editor = new Editor({ store });
    cleanups.push(() => editor.dispose());

    const inspected = addBoxItem(editor.document, store, "Inspected");
    const target = addBoxItem(editor.document, store, "Target");
    const fieldHandle = { __field: 2 } as unknown as FieldHandle;

    editor.document.setSurfaceField({
      mode: "distance",
      mesh: inspected.mesh,
      target: target.mesh,
      map: "viridis",
      min: 0,
      max: 10,
      maxDistance: 20,
    });
    editor.document.setSurfaceFieldValues({
      mesh: inspected.mesh,
      values: new Float32Array([0.5, 1.5, 2.5]),
      map: "viridis",
      min: 0,
      max: 10,
    });
    editor.document.setActiveField({
      mesh: inspected.mesh,
      field: fieldHandle,
      target: target.mesh,
    });
    editor.document.setLastFieldSummary({ min: 0.5, max: 2.5, mean: 1.5, count: 3 });

    const setDisplaySpy = vi.spyOn(store, "setDisplay");
    const notifications = vi.fn();
    const unsub = editor.document.subscribe(notifications);
    cleanups.push(unsub);

    editor.document.removeMesh(store, target);

    expect(notifications).toHaveBeenCalledTimes(1);
    const snap = editor.document.getSnapshot();
    expect(snap.items.map((i) => i.mesh)).toEqual([inspected.mesh]);
    expect(snap.surfaceField.mode).toBe("none");
    expect(snap.surfaceField.target).toBeNull();
    expect(snap.surfaceField.mesh).toBe(inspected.mesh);
    expect(snap.surfaceFieldValues).toBeNull();
    expect(snap.activeField).toEqual({ mesh: null, field: null, target: null });
    expect(snap.lastFieldSummary).toBeNull();
    expect(removeField).toHaveBeenCalledWith(fieldHandle);
    expect(setDisplaySpy).toHaveBeenCalledWith(inspected.mesh, { coloring: null });
    expect(setColoring).toHaveBeenCalledWith(inspected.mesh, null);
  });

  it("detaches external AbortSignal listeners passed to registerCommand when editor.dispose() runs", () => {
    const { scene } = createInspectSpyScene();
    const store = createSceneStore(scene);
    const editor = new Editor({ store });

    const ac = new AbortController();
    const removeSpy = vi.spyOn(ac.signal, "removeEventListener");

    const cmd: EditorCommand = {
      id: "test:signal-detach",
      label: "Signal Detach",
      canExecute: () => true,
      execute: () => {},
    };

    editor.registerCommand(cmd, ac.signal);
    expect(editor.getCommand("test:signal-detach")).toBe(cmd);

    editor.dispose();

    expect(editor.getCommand("test:signal-detach")).toBeUndefined();
    expect(removeSpy).toHaveBeenCalledWith("abort", expect.any(Function));
  });

  it("preserves single live store when overriding document in createTestEditor or new Editor", () => {
    const customDoc = new EditorDocument();
    const harness = createTestEditor({ document: customDoc });
    cleanups.push(() => harness.dispose());

    expect(harness.document).toBe(customDoc);
    expect(harness.editor.document).toBe(customDoc);
    expect(harness.editor.state.document).toBe(customDoc);
    expect(harness.app.document).toBe(customDoc);

    const { scene } = createInspectSpyScene();
    const store = createSceneStore(scene);
    const legacyApp = new AppState();
    const customDoc2 = new EditorDocument();
    const editor2 = new Editor({ store, state: legacyApp, document: customDoc2 });
    cleanups.push(() => editor2.dispose());

    expect(editor2.document).toBe(customDoc2);
    expect(editor2.state.document).toBe(customDoc2);
    expect(editor2.state.view).toBe(legacyApp.view);
    expect(editor2.state.workspace).toBe(legacyApp.workspace);
    expect(editor2.state.tools).toBe(legacyApp.tools);
  });

  it("drains re-entrant subscriber mutations across document and tools without dropping sync or AppState notify", () => {
    const { scene } = createInspectSpyScene();
    const store = createSceneStore(scene);
    const app = new AppState();
    const editor = new Editor({ store, state: app });
    cleanups.push(() => editor.dispose());

    const itemA = addBoxItem(editor.document, store, "A");
    let triggered = false;
    const overlay = {
      mesh: itemA.mesh,
      values: new Float32Array([1, 2, 3]),
      map: "viridis" as const,
      min: 0,
      max: 3,
    };

    // Simulate a tools subscriber that synchronously mutates both stores when a mirrored update lands.
    const unsubTools = editor.toolState.subscribe(() => {
      if (triggered) return;
      if (editor.toolState.getSnapshot().surfaceField.mode === "thickness") {
        triggered = true;
        editor.document.setSurfaceFieldValues(overlay);
        editor.toolState.setSurfaceField({ min: 2, max: 9 });
      }
    });
    cleanups.push(unsubTools);

    const appNotifications = vi.fn();
    cleanups.push(app.subscribe(appNotifications));

    editor.document.setSurfaceField({ mode: "thickness", mesh: itemA.mesh, min: 0, max: 5 });

    expect(triggered).toBe(true);
    expect(appNotifications).toHaveBeenCalled();
    expect(editor.document.getSnapshot().surfaceField).toMatchObject({
      mode: "thickness",
      mesh: itemA.mesh,
      min: 2,
      max: 9,
    });
    expect(editor.toolState.getSnapshot().surfaceField).toMatchObject({
      mode: "thickness",
      mesh: itemA.mesh,
      min: 2,
      max: 9,
    });
    expect(app.getSnapshot().surfaceField).toMatchObject({
      mode: "thickness",
      mesh: itemA.mesh,
      min: 2,
      max: 9,
    });
    expect(editor.document.getSnapshot().surfaceFieldValues).toBe(overlay);
    expect(editor.toolState.getSnapshot().surfaceFieldValues).toBe(overlay);
    expect(app.getSnapshot().surfaceFieldValues).toBe(overlay);
  });
});
