// Integration tests for headless `SceneCommands` (`editor.commands`)
// backed by real WASM `Scene`, `createSceneStore`, and `Editor`.
import { init, type MeshHandle, Scene } from "fast-mesh-wasm";
import { createSceneStore } from "fast-mesh-wasm/store";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Editor } from "../src/editor-core";
import { makeCurve, type Polyline } from "../src/shared/domain/polyline";

// Asymmetric tetrahedron so X-mirror changes coordinates and reverses winding clearly.
const TET_POS = new Float64Array([
  1, 0, 0,
  3, 0, 0,
  1, 2, 0,
  1, 0, 2,
]);
const TET_IDX = new Uint32Array([
  0, 2, 1,
  0, 1, 3,
  1, 2, 3,
  2, 0, 3,
]);

const editors: Editor[] = [];

beforeAll(async () => {
  await init();
});

afterEach(() => {
  while (editors.length > 0) {
    editors.pop()!.dispose();
  }
});

function makeSceneEditor() {
  const scene = new Scene();
  const store = createSceneStore(scene);
  const editor = new Editor({ store });
  editors.push(editor);
  return { scene, store, state: editor.document, editor };
}

function addTet(editor: Editor, name: string) {
  return editor.document.addMesh(editor.store, {
    name,
    positions: new Float64Array(TET_POS),
    indices: new Uint32Array(TET_IDX),
    center: [1.5, 0.5, 0.5],
    radius: 2,
    volumeId: null,
    preset: null,
  });
}

function historySnapshot(editor: Editor) {
  return editor.view.getSnapshot().historyStack;
}

describe("SceneCommands", () => {
  it("renames a mesh in 1 undoable step, no-ops on same/whitespace, and supports consecutive sync commands", () => {
    const { editor } = makeSceneEditor();
    const item = addTet(editor, "Molar");
    editor.select(item.mesh);

    expect(historySnapshot(editor).steps).toHaveLength(0);

    expect(editor.commands.rename.canExecute("Crown")).toBe(true);
    editor.commands.rename.execute("Crown");
    expect(editor.document.getSnapshot().items[0].name).toBe("Crown");
    expect(historySnapshot(editor).steps).toHaveLength(1);
    expect(historySnapshot(editor).cursor).toBe(1);

    // Same name or whitespace triggers markNoOp() -> 0 steps pushed.
    expect(editor.commands.rename.canExecute("Crown")).toBe(false);
    editor.commands.rename.execute("Crown");
    editor.commands.rename.execute("   ");
    expect(historySnapshot(editor).steps).toHaveLength(1);
    expect(historySnapshot(editor).cursor).toBe(1);

    // Undo / redo round-trip.
    editor.undo();
    expect(editor.document.getSnapshot().items[0].name).toBe("Molar");
    expect(historySnapshot(editor).cursor).toBe(0);

    editor.redo();
    expect(editor.document.getSnapshot().items[0].name).toBe("Crown");
    expect(historySnapshot(editor).cursor).toBe(1);

    // Consecutive synchronous commands + immediate undo (Review Focus #1).
    editor.commands.rename.execute("Bridge");
    editor.commands.setLocked.execute(true);
    expect(editor.busy).toBe(false);
    expect(editor.document.getSnapshot().items[0].name).toBe("Bridge");
    expect(editor.document.getSnapshot().items[0].locked).toBe(true);
    expect(historySnapshot(editor).steps).toHaveLength(3);

    editor.undo();
    expect(editor.document.getSnapshot().items[0].name).toBe("Bridge");
    expect(editor.document.getSnapshot().items[0].locked).toBe(false);
  });

  it("locks/unlocks mesh, blocks mirror when locked, and allows unlock + mirror undo/redo", async () => {
    const { editor, store } = makeSceneEditor();
    const item = addTet(editor, "Incisor");
    editor.select(item.mesh);

    const beforePos = Float32Array.from(store.scene.views(item.mesh).positions());
    const beforeIdx = Uint32Array.from(store.scene.views(item.mesh).indices());

    editor.commands.setLocked.execute(true);
    expect(editor.document.getSnapshot().items[0].locked).toBe(true);
    expect(editor.commands.mirror.canExecute("x")).toBe(false);

    const stepsAfterLock = historySnapshot(editor).steps.length;
    expect(await editor.commands.mirror.execute("x")).toBeUndefined();
    expect(store.scene.views(item.mesh).positions()).toEqual(beforePos);
    expect(store.scene.views(item.mesh).indices()).toEqual(beforeIdx);
    expect(historySnapshot(editor).steps).toHaveLength(stepsAfterLock);

    // Unlock remains permitted on locked mesh and is undoable (Review Focus #3).
    expect(editor.commands.setLocked.canExecute(false)).toBe(true);
    editor.commands.setLocked.execute(false);
    expect(editor.document.getSnapshot().items[0].locked).toBe(false);

    expect(editor.commands.mirror.canExecute("x")).toBe(true);
    expect(await editor.commands.mirror.execute("x")).toBe(true);
    const afterPos = Float32Array.from(store.scene.views(item.mesh).positions());
    expect(afterPos).not.toEqual(beforePos);
    expect(historySnapshot(editor).steps).toHaveLength(stepsAfterLock + 2);

    editor.undo();
    expect(store.scene.views(item.mesh).positions()).toEqual(beforePos);
    editor.undo();
    expect(editor.document.getSnapshot().items[0].locked).toBe(true);
    editor.redo();
    expect(editor.document.getSnapshot().items[0].locked).toBe(false);

    // Rename remains allowed and undoable on a locked mesh.
    editor.commands.setLocked.execute(true);
    expect(editor.commands.rename.canExecute("LockedIncisor")).toBe(true);
    editor.commands.rename.execute("LockedIncisor");
    expect(editor.document.getSnapshot().items[0].name).toBe("LockedIncisor");
    editor.undo();
    expect(editor.document.getSnapshot().items[0].name).toBe("Incisor");
  });

  it("no-ops mirror without pushing a history step when all triangle slots are dead [0, 0, 0]", async () => {
    const { editor, store } = makeSceneEditor();
    const item = addTet(editor, "EmptySlots");
    editor.select(item.mesh);

    await store.edit(item.mesh, [{ op: "removeTriangles", triangles: [0, 1, 2, 3] }]);
    const indices = store.scene.views(item.mesh).indices();
    expect(indices.length).toBe(12);
    expect(Array.from(indices).every((v) => v === 0)).toBe(true);

    const stepsBefore = historySnapshot(editor).steps.length;
    const cursorBefore = historySnapshot(editor).cursor;

    expect(await editor.commands.mirror.execute("x")).toBeUndefined();

    expect(historySnapshot(editor).steps).toHaveLength(stepsBefore);
    expect(historySnapshot(editor).cursor).toBe(cursorBefore);
  });

  it("returns undefined and records lastError when scene.mirror throws", async () => {
    const { editor, store } = makeSceneEditor();
    const item = addTet(editor, "FailingMirror");
    editor.select(item.mesh);

    const spy = vi.spyOn(store.scene, "matrix4").mockImplementation(() => {
      throw new Error("mirror boom");
    });
    const stepsBefore = historySnapshot(editor).steps.length;
    try {
      expect(await editor.commands.mirror.execute("x")).toBeUndefined();
      expect(editor.runner.getSnapshot().lastError?.id).toBe("scene:mirror");
      expect(editor.runner.getSnapshot().lastError?.message).toContain("mirror boom");
      expect(historySnapshot(editor).steps).toHaveLength(stepsBefore);
    } finally {
      spy.mockRestore();
    }
  });

  it("undoes and redoes setColor and setShadingOverride cleanly", () => {
    const { editor } = makeSceneEditor();
    const item = addTet(editor, "Canine");
    editor.select(item.mesh);

    const initialColor = item.color;
    editor.commands.setColor.execute(0x112233);
    expect(editor.document.getSnapshot().items[0].color).toBe(0x112233);

    // Setting same color is a no-op.
    editor.commands.setColor.execute(0x112233);
    expect(historySnapshot(editor).steps).toHaveLength(1);

    editor.commands.setShadingOverride.execute("flat");
    expect(editor.document.getSnapshot().items[0].shadingOverride).toBe("flat");
    expect(historySnapshot(editor).steps).toHaveLength(2);

    editor.commands.setShadingOverride.execute("flat");
    expect(historySnapshot(editor).steps).toHaveLength(2);

    editor.undo();
    expect(editor.document.getSnapshot().items[0].shadingOverride).toBeNull();
    editor.undo();
    expect(editor.document.getSnapshot().items[0].color).toBe(initialColor);

    editor.redo();
    expect(editor.document.getSnapshot().items[0].color).toBe(0x112233);
    editor.redo();
    expect(editor.document.getSnapshot().items[0].shadingOverride).toBe("flat");
  });

  it("duplicates in 1 undo step and removes unlocked selections in 1 undo step", () => {
    const { editor, store } = makeSceneEditor();
    const itemA = addTet(editor, "ArchA");
    editor.select(itemA.mesh);

    const copy = editor.commands.duplicate.execute();
    expect(copy).toBeDefined();
    expect(editor.document.getSnapshot().items).toHaveLength(2);
    expect(copy!.name).toBe("ArchA copy");
    expect(historySnapshot(editor).steps).toHaveLength(1);

    editor.undo();
    expect(editor.document.getSnapshot().items).toHaveLength(1);
    expect(store.getSnapshot().meshes.has(copy!.mesh)).toBe(false);

    editor.redo();
    expect(editor.document.getSnapshot().items).toHaveLength(2);
    expect(store.getSnapshot().meshes.has(copy!.mesh)).toBe(true);

    // Add a locked third item; remove on all 3 skips locked item and removes the 2 unlocked in 1 step.
    const itemC = addTet(editor, "LockedC");
    editor.commands.setLocked.execute(true, [itemC.mesh]);
    editor.select(itemA.mesh, false);
    editor.select(copy!.mesh, true);
    editor.select(itemC.mesh, true);

    expect(editor.commands.remove.canExecute([itemC.mesh])).toBe(false);
    const stepsBeforeAllLocked = historySnapshot(editor).steps.length;
    editor.commands.remove.execute([itemC.mesh]);
    expect(editor.document.getSnapshot().items).toHaveLength(3);
    expect(historySnapshot(editor).steps).toHaveLength(stepsBeforeAllLocked);

    expect(editor.commands.remove.canExecute()).toBe(true);
    editor.commands.remove.execute();
    expect(editor.document.getSnapshot().items.map((i) => i.mesh)).toEqual([itemC.mesh]);
    expect(historySnapshot(editor).steps).toHaveLength(stepsBeforeAllLocked + 1);

    editor.undo();
    expect(editor.document.getSnapshot().items).toHaveLength(3);
    expect(store.getSnapshot().meshes.has(itemA.mesh)).toBe(true);
    expect(store.getSnapshot().meshes.has(copy!.mesh)).toBe(true);
  });

  it("undoes and redoes createGroup, renameGroup, and removeGroup preserving order and members", () => {
    const { editor } = makeSceneEditor();
    const a = addTet(editor, "A");
    const b = addTet(editor, "B");
    const c = addTet(editor, "C");

    editor.commands.createGroup.execute("Upper", [a.mesh, b.mesh]);
    editor.commands.createGroup.execute("Lower", [c.mesh]);

    const groupsAfterCreate = editor.document.getSnapshot().meshGroups;
    expect(groupsAfterCreate).toHaveLength(2);
    expect(groupsAfterCreate.map((g) => g.name)).toEqual(["Upper", "Lower"]);
    expect(groupsAfterCreate[0].members).toEqual([a.mesh, b.mesh]);
    expect(groupsAfterCreate[1].members).toEqual([c.mesh]);
    expect(groupsAfterCreate[0].id).not.toBe(groupsAfterCreate[1].id);

    const upperId = groupsAfterCreate[0].id;
    editor.commands.renameGroup.execute(upperId, "Maxilla");
    expect(editor.document.getSnapshot().meshGroups[0].name).toBe("Maxilla");

    // Same name, blank name, and unknown id no-op.
    const stepsAfterRename = historySnapshot(editor).steps.length;
    editor.commands.renameGroup.execute(upperId, "Maxilla");
    editor.commands.renameGroup.execute(upperId, "   ");
    editor.commands.removeGroup.execute(99999);
    expect(historySnapshot(editor).steps).toHaveLength(stepsAfterRename);

    editor.commands.removeGroup.execute(upperId);
    expect(editor.document.getSnapshot().meshGroups.map((g) => g.name)).toEqual(["Lower"]);

    // Undo removeGroup -> exact ordering & members restored.
    editor.undo();
    const restoredAfterRemove = editor.document.getSnapshot().meshGroups;
    expect(restoredAfterRemove.map((g) => [g.id, g.name, g.members])).toEqual([
      [upperId, "Maxilla", [a.mesh, b.mesh]],
      [groupsAfterCreate[1].id, "Lower", [c.mesh]],
    ]);

    // Undo renameGroup -> back to "Upper".
    editor.undo();
    expect(editor.document.getSnapshot().meshGroups[0].name).toBe("Upper");

    // Undo both createGroups -> empty.
    editor.undo();
    expect(editor.document.getSnapshot().meshGroups.map((g) => g.name)).toEqual(["Upper"]);
    editor.undo();
    expect(editor.document.getSnapshot().meshGroups).toEqual([]);

    // Redo forward restores everything.
    editor.redo();
    editor.redo();
    editor.redo();
    expect(editor.document.getSnapshot().meshGroups.map((g) => g.name)).toEqual(["Maxilla", "Lower"]);
    editor.redo();
    expect(editor.document.getSnapshot().meshGroups.map((g) => g.name)).toEqual(["Lower"]);
  });

  it("removes polylines in one step, and does nothing for those that are not there", () => {
    const { editor } = makeSceneEditor();
    const { document } = editor;
    const { removePolylines } = editor.commands;
    const line = (name: string): Polyline => ({
      ...makeCurve([0, 0, 0, 1, 0, 0], false)!,
      id: document.newPolylineId(),
      name,
      color: 0xffffff,
      visible: true,
    });
    const names = () => document.getSnapshot().polylines.map((p) => p.name);
    const [a, b, c] = ["A", "B", "C"].map(line);
    document.resetPolylines([a, b, c]);
    document.selectPolylines([a.id, c.id]);

    removePolylines.execute([a.id, b.id]);
    expect(names()).toEqual(["C"]);
    expect(document.getSnapshot().polylineSelection).toEqual([c.id]);
    removePolylines.execute([c.id]);
    expect(names()).toEqual([]);
    expect(historySnapshot(editor).steps.map((s) => [s.label, s.detail])).toEqual([
      ["Remove Polylines", "2 polylines"],
      ["Remove Polylines", "C"],
    ]);

    expect(removePolylines.canExecute([c.id])).toBe(false);
    removePolylines.execute([c.id]);
    expect(historySnapshot(editor).steps).toHaveLength(2);
    editor.undo();
    editor.undo();
    expect(names()).toEqual(["A", "B", "C"]);
    expect(removePolylines.canExecute([c.id])).toBe(true);
  });

  it("changes visibility via toggleVisible, isolate, and showAll without adding history steps", () => {
    const { editor, store } = makeSceneEditor();
    const a = addTet(editor, "A");
    const b = addTet(editor, "B");
    const c = addTet(editor, "C");
    const vis = (m: MeshHandle) => store.getSnapshot().meshes.get(m)?.desired.visible ?? true;

    editor.select(a.mesh);
    editor.commands.toggleVisible.execute();
    expect(vis(a.mesh)).toBe(false);
    expect(vis(b.mesh)).toBe(true);
    expect(historySnapshot(editor).steps).toHaveLength(0);

    // Consecutive synchronous toggle reads desired.visible (not stale display.visible).
    editor.commands.toggleVisible.execute();
    expect(vis(a.mesh)).toBe(true);
    editor.commands.toggleVisible.execute();
    expect(vis(a.mesh)).toBe(false);
    expect(historySnapshot(editor).steps).toHaveLength(0);

    editor.commands.isolate.execute([b.mesh, c.mesh]);
    expect(vis(a.mesh)).toBe(false);
    expect(vis(b.mesh)).toBe(true);
    expect(vis(c.mesh)).toBe(true);
    expect(historySnapshot(editor).steps).toHaveLength(0);

    editor.commands.showAll.execute();
    expect(vis(a.mesh)).toBe(true);
    expect(vis(b.mesh)).toBe(true);
    expect(vis(c.mesh)).toBe(true);
    expect(historySnapshot(editor).steps).toHaveLength(0);
  });

  it("blocks commands while runner.busy is true", async () => {
    const { editor } = makeSceneEditor();
    const a = addTet(editor, "BusyTarget");
    editor.select(a.mesh);

    let release!: () => void;
    const pending = editor.runner.run({ id: "hold", label: "Hold" }, () => new Promise<void>((res) => { release = res; }));

    expect(editor.busy).toBe(true);
    expect(editor.commands.duplicate.canExecute()).toBe(false);
    expect(editor.commands.mirror.canExecute("x")).toBe(false);
    expect(editor.commands.remove.canExecute()).toBe(false);
    expect(editor.commands.rename.canExecute("Other")).toBe(false);
    expect(editor.commands.duplicate.execute()).toBeUndefined();
    expect(await editor.commands.mirror.execute("x")).toBeUndefined();

    release();
    await pending;
    expect(editor.busy).toBe(false);
    expect(editor.commands.duplicate.canExecute()).toBe(true);
  });
});
