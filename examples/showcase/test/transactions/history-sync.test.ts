// The History panel and the engine's undo steps, on a real Worker: they agree
// whatever is asked for before the Worker has answered.
import { afterEach, describe, expect, it } from "vitest";
import { allDone, createWorkerEditor, placementX, type WorkerEditor } from "../helpers/worker-editor";

let t: WorkerEditor;
afterEach(() => t.dispose());

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];

async function start() {
  t = await createWorkerEditor();
  const item = t.addCube("Cube");
  await t.settle();
  const name = () => t.editor.document.getSnapshot().items.find((i) => i.mesh === item.mesh)?.name;
  const put = (x: number) => t.store.setPlacement(item.mesh, { rotation: IDENTITY, translation: [x, 0, 0] });
  const rename = (to: string) => t.editor.commands.rename.execute(to, item.mesh);
  return { item, name, put, rename };
}

describe("History and the engine", () => {
  it("undoes a rename asked to be undone right away", async () => {
    const { name, rename } = await start();
    rename("Renamed");
    t.editor.undo();
    await t.settle();
    expect(name()).toBe("Cube");
    expect(t.counts()).toEqual({ undo: 0, redo: 1, rows: ["Rename Mesh"], cursor: 0 });
  });

  it("comes back to the same place after an undo and a redo in a row", async () => {
    const { name, rename } = await start();
    rename("Renamed");
    t.editor.undo();
    t.editor.redo();
    await t.settle();
    expect(name()).toBe("Renamed");
    expect(t.counts()).toEqual(allDone("Rename Mesh"));
  });

  it("goes back as many steps as undo was asked for", async () => {
    const { name, rename } = await start();
    rename("A");
    rename("B");
    rename("C");
    t.editor.undo();
    t.editor.undo();
    await t.settle();
    expect(name()).toBe("A");
    expect(t.counts()).toEqual({ undo: 1, redo: 2, rows: ["Rename Mesh", "Rename Mesh", "Rename Mesh"], cursor: 1 });
  });

  it("drops the undone rows with the engine's when a cancelled transaction had changed the mesh", async () => {
    const { item, put, rename } = await start();
    rename("A");
    rename("B");
    t.editor.undo();
    await t.settle();
    expect(t.counts()).toMatchObject({ undo: 1, redo: 1, cursor: 1 });

    const transaction = t.editor.transactions.begin({ label: "Move" });
    put(5);
    transaction?.cancel();
    await t.settle();
    expect(placementX(t.store, item.mesh)).toBe(0);
    expect(t.counts()).toEqual(allDone("Rename Mesh"));
  });

  it("keeps the undone rows when the cancelled transaction had changed nothing", async () => {
    const { rename } = await start();
    rename("A");
    t.editor.undo();
    await t.settle();
    t.editor.transactions.begin({ label: "Move" })?.cancel();
    await t.settle();
    expect(t.counts()).toEqual({ undo: 0, redo: 1, rows: ["Rename Mesh"], cursor: 0 });
    t.editor.redo();
    await t.settle();
    expect(t.counts()).toEqual(allDone("Rename Mesh"));
  });

  it("names the row after the transaction and leaves none for a transaction that changed nothing", async () => {
    const { put } = await start();
    const transaction = t.editor.transactions.begin({ label: "Move", detail: "Cube" });
    put(3);
    await transaction?.commit();
    await t.editor.transactions.begin({ label: "Move" })?.commit();
    await t.settle();
    expect(t.counts()).toEqual(allDone("Move"));
    expect(t.editor.view.getSnapshot().historyStack.steps[0].detail).toBe("Cube");
  });

  it("empties both on a restart of the Worker, open transaction and all", async () => {
    const { put, rename } = await start();
    rename("A");
    await t.settle();
    const transaction = t.editor.transactions.begin({ label: "Move" });
    put(4);
    await t.store.restart();
    await t.settle();
    expect(transaction?.signal.aborted).toBe(true);
    expect(t.counts()).toEqual(allDone());
    rename("B");
    await t.settle();
    expect(t.counts()).toEqual(allDone("Rename Mesh"));
  });
});
