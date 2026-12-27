// @vitest-environment jsdom
// Groups, locks and project files, with the engine in a real Worker. Making a
// group, adding to it, dissolving it, removing its meshes and locking meshes
// are one undo step and one History row each, and a group's collision rule goes
// and comes with the group. Opening a project is no transaction: it starts over.
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../../src/editor-core/document/editor-document";
import { createProjectPort } from "../../src/editor-core/io-adapters";
import { AddMenuPopover } from "../../src/editors/mesh/AddMenuPopover";
import { SceneTreePanel } from "../../src/editors/mesh/SceneTreePanel";
import { collectProject } from "../../src/io/project";
import {
  expectOneTransaction,
  expectOneTransactionPerClick,
  mountPanel,
  type Panel,
  stateOf,
} from "../helpers/one-transaction";
import { allDone, createWorkerEditor, placementX, type WorkerEditor } from "../helpers/worker-editor";

vi.mock("../../src/features/home/ui/mesh-preview", () => ({ useMeshPreview: () => ({ url: null, empty: false }) }));

let w: WorkerEditor;
let a: Item;
let b: Item;
let c: Item;

beforeEach(async () => {
  w = await createWorkerEditor();
  [a, b, c] = [w.addCube("A.stl"), w.addCube("B.stl", 1, [4, 0, 0]), w.addCube("C.stl", 1, [8, 0, 0])];
  await act(async () => w.settle());
});

afterEach(() => w.dispose());

const settle = () => act(async () => w.settle());
const nothing = () => {};
const groups = () => w.editor.document.getSnapshot().meshGroups;
const itemOf = (item: Item) => w.editor.document.itemOf(item.mesh)!;
const visible = (item: Item) => w.store.getSnapshot().meshes.get(item.mesh)!.desired.visible;
const ruleOf = (x: Item, y: Item) => w.scene.collisionRule(x.mesh, y.mesh).mode;

/** A group as an earlier session's user made it: not in the undo history. */
function addGroup(name: string, members: readonly Item[], colored = false): number {
  const { document } = w.editor;
  act(() => {
    document.createGroup(
      name,
      members.map((i) => i.mesh),
    );
    document.setGroupColored(groups().at(-1)!.id, colored);
  });
  return groups().at(-1)!.id;
}

const tree = () => (
  <SceneTreePanel
    onLoad={nothing}
    onCancelLoad={nothing}
    onLoadPhantom={nothing}
    onLoadSample={nothing}
    onLoadDemo={nothing}
    onFocus={nothing}
  />
);

/** Picks `items` in the tree, the first one primary. */
const pick = (...items: Item[]) =>
  act(() => items.forEach((item, k) => w.editor.select(item.mesh, k > 0)));

/** Clicks a command of the tree's right-click menu, opened on `item`'s row. */
async function chooseFor(panel: Panel, item: Item, action: string): Promise<void> {
  const row = panel.host.querySelector(`[data-mesh="${item.name}"]`)!;
  await act(async () => void row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
  const button = document.body.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
  expect(button, `no ${action} in the menu`).not.toBeNull();
  await act(async () => button!.click());
}

async function setRule(panel: Panel, group: string, mode: string): Promise<void> {
  const select = panel.host.querySelector<HTMLSelectElement>(`[data-group-collision="${group}"]`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, mode);
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await settle();
}

describe("a group", () => {
  it("is made to compare the picked meshes: coloured instead of the one it overlaps, all shown", async () => {
    addGroup("Old", [b, c], true);
    act(() => w.store.setDisplay(b.mesh, { visible: false }));
    pick(a, b);
    await expectOneTransactionPerClick(w, tree(), '[data-action="multi-create-analyze-group"]', {
      label: "Create Analyze Group",
      detail: "A ↔ B",
    });
    expect(groups().map((g) => [g.name, g.colored])).toEqual([
      ["Old", false],
      ["A ↔ B", true],
    ]);
    expect(visible(b)).toBe(true);
  });

  it("is named after how many it compares, when more than two", async () => {
    pick(a, b, c);
    const panel = await mountPanel(w, tree());
    await expectOneTransaction(w, {
      label: "Create Analyze Group",
      detail: "Analyze (3)",
      run: () => chooseFor(panel, b, "ctx-create-analyze-group"),
    });
    await panel.close();
  });

  it("takes in more meshes", async () => {
    const id = addGroup("Arch", [a, b]);
    const panel = await mountPanel(w, tree());
    await expectOneTransaction(w, {
      label: "Add to Group",
      detail: "Arch",
      run: () => chooseFor(panel, c, `ctx-add-to-group-${id}`),
    });
    expect(groups()[0].members).toEqual([a.mesh, b.mesh, c.mesh]);
    // All of them again: nothing to do, and nothing to undo.
    w.editor.commands.addToGroup.execute(id, [a.mesh, c.mesh]);
    await settle();
    expect(w.counts()).toEqual(allDone("Add to Group"));
    await panel.close();
  });

  it("is dissolved, its rule gone with it and back with it", async () => {
    const id = addGroup("Arch", [a, b]);
    const panel = await mountPanel(w, tree());
    await setRule(panel, "Arch", "rigid");
    expect(ruleOf(a, b)).toBe("rigid");
    await expectOneTransaction(w, {
      label: "Remove Group",
      detail: "Arch",
      run: () => panel.click(`[data-action="group-ungroup-${id}"]`),
    });
    expect([groups(), ruleOf(a, b)]).toEqual([[], "passThrough"]);
    act(() => w.editor.undo());
    await settle();
    expect(ruleOf(a, b)).toBe("rigid");
    expect(panel.host.querySelector<HTMLSelectElement>('[data-group-collision="Arch"]')!.value).toBe("rigid");
    await panel.close();
  });

  it("keeps its rule while no panel shows it, and leaves none behind when undone", async () => {
    pick(a, b);
    let panel = await mountPanel(w, tree());
    await panel.click('[data-action="multi-create-analyze-group"]');
    await settle();
    await setRule(panel, "A ↔ B", "rigid");
    const id = groups()[0].id;
    await chooseFor(panel, c, `ctx-add-to-group-${id}`);
    await settle();
    expect([ruleOf(a, b), ruleOf(a, c), ruleOf(b, c)]).toEqual(["rigid", "rigid", "rigid"]);
    // The left panel hidden, as the status bar does.
    await panel.close();
    act(() => w.editor.undo());
    await settle();
    expect([ruleOf(a, b), ruleOf(a, c), ruleOf(b, c)]).toEqual(["rigid", "passThrough", "passThrough"]);
    act(() => w.editor.undo());
    await settle();
    expect(ruleOf(a, b)).toBe("passThrough");
    act(() => w.editor.redo());
    await settle();
    expect(ruleOf(a, b)).toBe("rigid");
    panel = await mountPanel(w, tree());
    expect(panel.host.querySelector<HTMLSelectElement>('[data-group-collision="A ↔ B"]')!.value).toBe("rigid");
    await panel.close();
  });

  it("loses its meshes in one go, and has them and its rule back with one undo", async () => {
    addGroup("Arch", [a, b]);
    const panel = await mountPanel(w, tree());
    await setRule(panel, "Arch", "rigid");
    pick(a, b);
    await expectOneTransaction(w, {
      label: "Remove 2 Meshes",
      detail: "2 items",
      run: () => chooseFor(panel, b, "ctx-remove"),
    });
    expect(groups()[0].members).toEqual([]);
    act(() => w.editor.undo());
    await settle();
    expect(groups()[0].members).toEqual([a.mesh, b.mesh]);
    expect(ruleOf(a, b)).toBe("rigid");
    expect(panel.host.querySelector<HTMLSelectElement>('[data-group-collision="Arch"]')!.value).toBe("rigid");
    await panel.close();
  });
});

describe("locks", () => {
  it("set on all picked meshes at once, and undone to what each was", async () => {
    act(() => w.editor.document.setMeshLocked(a.mesh, true));
    pick(a, b, c);
    const panel = await mountPanel(w, tree());
    await expectOneTransaction(w, {
      label: "Lock 2 Meshes",
      detail: "2 items",
      run: () => chooseFor(panel, b, "ctx-toggle-locked"),
    });
    expect([a, b, c].map((i) => itemOf(i).locked)).toEqual([true, true, true]);
    await panel.close();
  });

  it("taken off all picked meshes at once", async () => {
    act(() => [a, b].forEach((i) => w.editor.document.setMeshLocked(i.mesh, true)));
    pick(a, b);
    const panel = await mountPanel(w, tree());
    await expectOneTransaction(w, {
      label: "Unlock 2 Meshes",
      detail: "2 items",
      run: () => chooseFor(panel, b, "ctx-toggle-locked"),
    });
    await panel.close();
  });
});

describe("opening a project", () => {
  const menu = () => (
    <AddMenuPopover
      open
      anchorRef={{ current: null }}
      onClose={nothing}
      onPickFiles={nothing}
      onLoadDemo={nothing}
      onLoadSample={nothing}
      onLoadPhantom={nothing}
    />
  );

  /** Moves `item` as a transaction of its own, and leaves it landing. */
  const move = (item: Item, x: number) => {
    const transaction = w.editor.transactions.begin({ label: "Move", detail: item.name })!;
    w.store.setPlacement(item.mesh, { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [x, 0, 0] });
    return transaction;
  };

  /** Opens the project `text` from the Add menu; `reading` runs as the file is read. */
  async function open(text: string, reading: () => void = nothing): Promise<void> {
    const file = {
      text: async () => {
        reading();
        return text;
      },
    };
    vi.stubGlobal("showOpenFilePicker", async () => [{ getFile: async () => file }]);
    await act(async () => document.body.querySelector<HTMLButtonElement>('[data-action="project-open"]')!.click());
    await settle();
  }

  const session = async () => {
    await act(async () => move(a, 5).commit());
    await settle();
    return JSON.stringify(collectProject(w.store, createProjectPort(w.editor)));
  };
  const places = () => w.editor.document.getSnapshot().items.map((i) => [i.name, placementX(w.store, i.mesh)]);

  afterEach(() => vi.unstubAllGlobals());

  it("starts over: no step, no row, and undo leaves the meshes where the project has them", async () => {
    const saved = await session();
    const were = places();
    await act(async () => move(a, 9).commit());
    await settle();
    expect(w.counts()).toEqual(allDone("Move", "Move"));
    const panel = await mountPanel(w, menu());
    await open(saved);
    expect(w.counts()).toEqual(allDone());
    expect(places()).toEqual(were);
    act(() => w.editor.undo());
    await settle();
    expect(places()).toEqual(were);
    // What comes next is undone as ever.
    const [first] = w.editor.document.getSnapshot().items;
    await act(async () => move(first, 7).commit());
    await settle();
    expect(w.counts()).toEqual(allDone("Move"));
    act(() => w.editor.undo());
    await settle();
    expect(places()).toEqual(were);
    await panel.close();
  });

  it("waits for a transaction that is landing", async () => {
    const saved = await session();
    const were = places();
    const panel = await mountPanel(w, menu());
    await open(saved, () => void move(a, 9).commit());
    expect(w.counts()).toEqual(allDone());
    expect(places()).toEqual(were);
    await panel.close();
  });

  it("does not open while a transaction is open, and says why", async () => {
    const saved = await session();
    const before = stateOf(w);
    const panel = await mountPanel(w, menu());
    await open(saved, () => {
      const transaction = move(b, 9);
      setTimeout(() => transaction.cancel(), 30);
    });
    expect(w.counts()).toEqual(allDone("Move"));
    expect(stateOf(w)).toEqual(before);
    const why = "Could not open the project: an edit is in progress";
    expect(document.body.querySelector(".report.error")!.textContent).toBe(why);
    // The menu closed when it was clicked: a toast is what is seen.
    expect(w.editor.view.getSnapshot().toast?.message).toBe(why);
    await open(saved);
    expect(document.body.querySelector(".report.error")).toBeNull();
    expect(w.counts()).toEqual(allDone());
    await panel.close();
  });
});
