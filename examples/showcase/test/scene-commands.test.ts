// Integration tests for headless `SceneCommands` (`editor.commands.scene`)
// backed by real WASM `Scene`, `createSceneStore`, `AppState`, and `Editor`.
import { init, type MeshHandle, Scene } from "fast-mesh-wasm";
import { createSceneStore } from "fast-mesh-wasm/store";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { AppState } from "../src/app/state/app-state";
import { Editor } from "../src/editor-core";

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
  const state = new AppState();
  const editor = new Editor({ store, state });
  editors.push(editor);
  return { scene, store, state, editor };
}

function addTet(editor: Editor, name: string) {
  return editor.state.addMesh(editor.store, {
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
  return editor.workspace.getSnapshot().historyStack;
}

describe("SceneCommands", () => {
  it("renames a mesh in 1 undoable step, no-ops on same/whitespace, and supports consecutive sync commands", () => {
    const { editor } = makeSceneEditor();
    const item = addTet(editor, "Molar");
    editor.select(item.mesh);

    expect(historySnapshot(editor).steps).toHaveLength(0);

    expect(editor.commands.scene.rename.canExecute("Crown")).toBe(true);
    editor.commands.scene.rename.execute("Crown");
    expect(editor.sceneState.getSnapshot().items[0].name).toBe("Crown");
    expect(historySnapshot(editor).steps).toHaveLength(1);
    expect(historySnapshot(editor).cursor).toBe(1);

    // Same name or whitespace triggers markNoOp() -> 0 steps pushed.
    expect(editor.commands.scene.rename.canExecute("Crown")).toBe(false);
    editor.commands.scene.rename.execute("Crown");
    editor.commands.scene.rename.execute("   ");
    expect(historySnapshot(editor).steps).toHaveLength(1);
    expect(historySnapshot(editor).cursor).toBe(1);

    // Undo / redo round-trip.
    editor.undo();
    expect(editor.sceneState.getSnapshot().items[0].name).toBe("Molar");
    expect(historySnapshot(editor).cursor).toBe(0);

    editor.redo();
    expect(editor.sceneState.getSnapshot().items[0].name).toBe("Crown");
    expect(historySnapshot(editor).cursor).toBe(1);

    // Consecutive synchronous commands + immediate undo (Review Focus #1).
    editor.commands.scene.rename.execute("Bridge");
    editor.commands.scene.setLocked.execute(true);
    expect(editor.busy).toBe(false);
    expect(editor.sceneState.getSnapshot().items[0].name).toBe("Bridge");
    expect(editor.sceneState.getSnapshot().items[0].locked).toBe(true);
    expect(historySnapshot(editor).steps).toHaveLength(3);

    editor.undo();
    expect(editor.sceneState.getSnapshot().items[0].name).toBe("Bridge");
    expect(editor.sceneState.getSnapshot().items[0].locked).toBe(false);
  });

  it("locks/unlocks mesh, blocks mirror when locked, and allows unlock + mirror undo/redo", async () => {
    const { editor, store } = makeSceneEditor();
    const item = addTet(editor, "Incisor");
    editor.select(item.mesh);

    const beforePos = Float32Array.from(store.scene.views(item.mesh).positions());
    const beforeIdx = Uint32Array.from(store.scene.views(item.mesh).indices());

    editor.commands.scene.setLocked.execute(true);
    expect(editor.sceneState.getSnapshot().items[0].locked).toBe(true);
    expect(editor.commands.scene.mirror.canExecute("x")).toBe(false);

    const stepsAfterLock = historySnapshot(editor).steps.length;
    expect(await editor.commands.scene.mirror.execute("x")).toBeUndefined();
    expect(store.scene.views(item.mesh).positions()).toEqual(beforePos);
    expect(store.scene.views(item.mesh).indices()).toEqual(beforeIdx);
    expect(historySnapshot(editor).steps).toHaveLength(stepsAfterLock);

    // Unlock remains permitted on locked mesh and is undoable (Review Focus #3).
    expect(editor.commands.scene.setLocked.canExecute(false)).toBe(true);
    editor.commands.scene.setLocked.execute(false);
    expect(editor.sceneState.getSnapshot().items[0].locked).toBe(false);

    expect(editor.commands.scene.mirror.canExecute("x")).toBe(true);
    expect(await editor.commands.scene.mirror.execute("x")).toBe(true);
    const afterPos = Float32Array.from(store.scene.views(item.mesh).positions());
    expect(afterPos).not.toEqual(beforePos);
    expect(historySnapshot(editor).steps).toHaveLength(stepsAfterLock + 2);

    editor.undo();
    expect(store.scene.views(item.mesh).positions()).toEqual(beforePos);
    editor.undo();
    expect(editor.sceneState.getSnapshot().items[0].locked).toBe(true);
    editor.redo();
    expect(editor.sceneState.getSnapshot().items[0].locked).toBe(false);

    // Rename remains allowed and undoable on a locked mesh.
    editor.commands.scene.setLocked.execute(true);
    expect(editor.commands.scene.rename.canExecute("LockedIncisor")).toBe(true);
    editor.commands.scene.rename.execute("LockedIncisor");
    expect(editor.sceneState.getSnapshot().items[0].name).toBe("LockedIncisor");
    editor.undo();
    expect(editor.sceneState.getSnapshot().items[0].name).toBe("Incisor");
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

    expect(await editor.commands.scene.mirror.execute("x")).toBeUndefined();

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
      expect(await editor.commands.scene.mirror.execute("x")).toBeUndefined();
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
    editor.commands.scene.setColor.execute(0x112233);
    expect(editor.sceneState.getSnapshot().items[0].color).toBe(0x112233);

    // Setting same color is a no-op.
    editor.commands.scene.setColor.execute(0x112233);
    expect(historySnapshot(editor).steps).toHaveLength(1);

    editor.commands.scene.setShadingOverride.execute("flat");
    expect(editor.sceneState.getSnapshot().items[0].shadingOverride).toBe("flat");
    expect(historySnapshot(editor).steps).toHaveLength(2);

    editor.commands.scene.setShadingOverride.execute("flat");
    expect(historySnapshot(editor).steps).toHaveLength(2);

    editor.undo();
    expect(editor.sceneState.getSnapshot().items[0].shadingOverride).toBeNull();
    editor.undo();
    expect(editor.sceneState.getSnapshot().items[0].color).toBe(initialColor);

    editor.redo();
    expect(editor.sceneState.getSnapshot().items[0].color).toBe(0x112233);
    editor.redo();
    expect(editor.sceneState.getSnapshot().items[0].shadingOverride).toBe("flat");
  });

  it("duplicates in 1 undo step and removes unlocked selections in 1 undo step", () => {
    const { editor, store } = makeSceneEditor();
    const itemA = addTet(editor, "ArchA");
    editor.select(itemA.mesh);

    const copy = editor.commands.scene.duplicate.execute();
    expect(copy).toBeDefined();
    expect(editor.sceneState.getSnapshot().items).toHaveLength(2);
    expect(copy!.name).toBe("ArchA copy");
    expect(historySnapshot(editor).steps).toHaveLength(1);

    editor.undo();
    expect(editor.sceneState.getSnapshot().items).toHaveLength(1);
    expect(store.getSnapshot().meshes.has(copy!.mesh)).toBe(false);

    editor.redo();
    expect(editor.sceneState.getSnapshot().items).toHaveLength(2);
    expect(store.getSnapshot().meshes.has(copy!.mesh)).toBe(true);

    // Add a locked third item; remove on all 3 skips locked item and removes the 2 unlocked in 1 step.
    const itemC = addTet(editor, "LockedC");
    editor.commands.scene.setLocked.execute(true, itemC.mesh);
    editor.select(itemA.mesh, false);
    editor.select(copy!.mesh, true);
    editor.select(itemC.mesh, true);

    expect(editor.commands.scene.remove.canExecute([itemC.mesh])).toBe(false);
    const stepsBeforeAllLocked = historySnapshot(editor).steps.length;
    editor.commands.scene.remove.execute([itemC.mesh]);
    expect(editor.sceneState.getSnapshot().items).toHaveLength(3);
    expect(historySnapshot(editor).steps).toHaveLength(stepsBeforeAllLocked);

    expect(editor.commands.scene.remove.canExecute()).toBe(true);
    editor.commands.scene.remove.execute();
    expect(editor.sceneState.getSnapshot().items.map((i) => i.mesh)).toEqual([itemC.mesh]);
    expect(historySnapshot(editor).steps).toHaveLength(stepsBeforeAllLocked + 1);

    editor.undo();
    expect(editor.sceneState.getSnapshot().items).toHaveLength(3);
    expect(store.getSnapshot().meshes.has(itemA.mesh)).toBe(true);
    expect(store.getSnapshot().meshes.has(copy!.mesh)).toBe(true);
  });

  it("undoes and redoes createGroup, renameGroup, and removeGroup preserving order and members", () => {
    const { editor } = makeSceneEditor();
    const a = addTet(editor, "A");
    const b = addTet(editor, "B");
    const c = addTet(editor, "C");

    // createGroup with explicit members
    editor.commands.scene.createGroup.execute("Upper", [a.mesh, b.mesh]);
    // createGroup defaulting to checks
    editor.sceneState.toggleCheck(c.mesh, true);
    editor.commands.scene.createGroup.execute("Lower");

    const groupsAfterCreate = editor.sceneState.getSnapshot().meshGroups;
    expect(groupsAfterCreate).toHaveLength(2);
    expect(groupsAfterCreate.map((g) => g.name)).toEqual(["Upper", "Lower"]);
    expect(groupsAfterCreate[0].members).toEqual([a.mesh, b.mesh]);
    expect(groupsAfterCreate[1].members).toEqual([c.mesh]);
    expect(groupsAfterCreate[0].id).not.toBe(groupsAfterCreate[1].id);

    const upperId = groupsAfterCreate[0].id;
    editor.commands.scene.renameGroup.execute(upperId, "Maxilla");
    expect(editor.sceneState.getSnapshot().meshGroups[0].name).toBe("Maxilla");

    // Same name, blank name, and unknown id no-op.
    const stepsAfterRename = historySnapshot(editor).steps.length;
    editor.commands.scene.renameGroup.execute(upperId, "Maxilla");
    editor.commands.scene.renameGroup.execute(upperId, "   ");
    editor.commands.scene.removeGroup.execute(99999);
    expect(historySnapshot(editor).steps).toHaveLength(stepsAfterRename);

    editor.commands.scene.removeGroup.execute(upperId);
    expect(editor.sceneState.getSnapshot().meshGroups.map((g) => g.name)).toEqual(["Lower"]);

    // Undo removeGroup -> exact ordering & members restored.
    editor.undo();
    const restoredAfterRemove = editor.sceneState.getSnapshot().meshGroups;
    expect(restoredAfterRemove.map((g) => [g.id, g.name, g.members])).toEqual([
      [upperId, "Maxilla", [a.mesh, b.mesh]],
      [groupsAfterCreate[1].id, "Lower", [c.mesh]],
    ]);

    // Undo renameGroup -> back to "Upper".
    editor.undo();
    expect(editor.sceneState.getSnapshot().meshGroups[0].name).toBe("Upper");

    // Undo both createGroups -> empty.
    editor.undo();
    expect(editor.sceneState.getSnapshot().meshGroups.map((g) => g.name)).toEqual(["Upper"]);
    editor.undo();
    expect(editor.sceneState.getSnapshot().meshGroups).toEqual([]);

    // Redo forward restores everything.
    editor.redo();
    editor.redo();
    editor.redo();
    expect(editor.sceneState.getSnapshot().meshGroups.map((g) => g.name)).toEqual(["Maxilla", "Lower"]);
    editor.redo();
    expect(editor.sceneState.getSnapshot().meshGroups.map((g) => g.name)).toEqual(["Lower"]);
  });

  it("changes visibility via toggleVisible, isolate, and showAll without adding history steps", () => {
    const { editor, store } = makeSceneEditor();
    const a = addTet(editor, "A");
    const b = addTet(editor, "B");
    const c = addTet(editor, "C");
    const vis = (m: MeshHandle) => store.getSnapshot().meshes.get(m)?.desired.visible ?? true;

    editor.select(a.mesh);
    editor.commands.scene.toggleVisible.execute();
    expect(vis(a.mesh)).toBe(false);
    expect(vis(b.mesh)).toBe(true);
    expect(historySnapshot(editor).steps).toHaveLength(0);

    // Consecutive synchronous toggle reads desired.visible (not stale display.visible).
    editor.commands.scene.toggleVisible.execute();
    expect(vis(a.mesh)).toBe(true);
    editor.commands.scene.toggleVisible.execute();
    expect(vis(a.mesh)).toBe(false);
    expect(historySnapshot(editor).steps).toHaveLength(0);

    editor.commands.scene.isolate.execute([b.mesh, c.mesh]);
    expect(vis(a.mesh)).toBe(false);
    expect(vis(b.mesh)).toBe(true);
    expect(vis(c.mesh)).toBe(true);
    expect(historySnapshot(editor).steps).toHaveLength(0);

    editor.commands.scene.showAll.execute();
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
    expect(editor.commands.scene.duplicate.canExecute()).toBe(false);
    expect(editor.commands.scene.mirror.canExecute("x")).toBe(false);
    expect(editor.commands.scene.remove.canExecute()).toBe(false);
    expect(editor.commands.scene.rename.canExecute("Other")).toBe(false);
    expect(editor.commands.scene.duplicate.execute()).toBeUndefined();
    expect(await editor.commands.scene.mirror.execute("x")).toBeUndefined();

    release();
    await pending;
    expect(editor.busy).toBe(false);
    expect(editor.commands.scene.duplicate.canExecute()).toBe(true);
  });
});
