// What a tool is given by its base: commands of its own, and to hear of what
// changes around it while it is on.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../src/editor-core/document/types";
import type { Editor } from "../src/editor-core/editor";
import { EditorTool, watch } from "../src/editor-core/editor-tool";
import { allDone, createWorkerEditor, type WorkerEditor } from "./helpers/worker-editor";

/** Tells all that listen when it begins to, as the scene's store does. */
function makeStore() {
  const listeners = new Set<() => void>();
  return {
    listeners,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    tell: () => [...listeners].forEach((listener) => listener()),
  };
}

/** Lifts the mesh by the number it is set to. It goes by the name of a tool of the app, which is not there then. */
class LiftTool extends EditorTool<{ readonly by: number }> {
  readonly id = "simplify";
  /** The engine takes this long. */
  work: Promise<void> = Promise.resolve();
  override readonly commands = {
    lift: this.command({
      label: "Lift",
      run: async ({ mesh, name }, { by }) => {
        const { store } = this.editor;
        store.setPlacement(mesh, { ...store.scene.placement(mesh), translation: [0, 0, by] });
        await this.work;
        if (by > 100) {
          throw new Error("too high");
        }
        return { value: by, text: `${name} up by ${by}` };
      },
    }),
  };

  constructor(editor: Editor) {
    super(editor, { by: 1 });
  }

  set(by: number): void {
    this.patch({ by });
  }
}

/** Commands of the other kinds: on two meshes, on what they are asked for, and one that only looks. */
class StackTool extends EditorTool<{
  readonly gap: number;
  readonly movesBoth: boolean;
  /** What Measure found last. */
  readonly measured: number | null;
}> {
  readonly id = "boolean";
  override readonly commands = {
    /** Puts the second mesh on the first. */
    stack: this.command({
      label: "Stack",
      on: ({ gap }) => (gap < 0 ? null : this.pair),
      detail: ({ upper, lower }) => `${upper.name} on ${lower.name}`,
      changes: ({ upper, lower }, { movesBoth }) => (movesBoth ? [lower, upper] : [upper]),
      run: async ({ upper, lower }, { gap, movesBoth }) => {
        const base = movesBoth ? 0 : this.heightOf(lower);
        this.put(lower, base);
        this.put(upper, base + 2 + gap);
      },
    }),
    lift: this.command({
      label: "Lift",
      on: (_state, to: number) => (this.workItem === null || to > 100 ? null : { item: this.workItem, to }),
      labelFor: ({ to }) => (to < 0 ? "Lower" : "Raise"),
      run: async ({ item, to }, _state, { markNoOp }) => {
        if (this.heightOf(item) === to) {
          markNoOp();
          return { value: false, text: "It is there" };
        }
        this.put(item, to);
        return { value: true, text: `Now at ${to}` };
      },
    }),
    measure: this.command({
      label: "Measure",
      undoable: false,
      run: async (item) => {
        const height = this.heightOf(item);
        return { value: height, text: `${item.name} is at ${height}`, state: { measured: height } };
      },
    }),
    /** What it makes is new. */
    note: this.command({
      label: "Note",
      on: ({ gap }) => gap,
      changes: () => [],
      run: async (gap) => ({ value: gap }),
    }),
  };

  constructor(editor: Editor) {
    super(editor, { gap: 0, movesBoth: false, measured: null });
  }

  get pair(): { readonly lower: Item; readonly upper: Item } | null {
    const [lower, upper] = this.editor.document.getSnapshot().items;
    return upper === undefined ? null : { lower, upper };
  }

  heightOf({ mesh }: Item): number {
    return this.scene.placement(mesh).translation[2];
  }

  put({ mesh }: Item, z: number): void {
    this.editor.store.setPlacement(mesh, { ...this.scene.placement(mesh), translation: [0, 0, z] });
  }

  set(change: { gap?: number; movesBoth?: boolean }): void {
    this.patch(change);
  }
}

describe("a command of a tool", () => {
  let w: WorkerEditor;
  let tool: LiftTool;
  let box: Item;
  beforeEach(async () => {
    w = await createWorkerEditor([]);
    tool = new LiftTool(w.editor);
    w.editor.toolbox.add(tool);
    box = w.addCube("Box");
    w.addCube("Other", 1, [9, 0, 0]);
    await w.settle();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    w.dispose();
  });
  const heightOf = (item: Item) => w.store.scene.placement(item.mesh).translation[2];
  const report = () => tool.getSnapshot().report;

  it("changes the mesh that the panels are about, as one step of its name, and the tool says how it went", async () => {
    expect(report()).toBeNull();
    expect(await tool.commands.lift.execute()).toBe(1);
    await w.settle();
    expect(heightOf(box)).toBe(1);
    expect(w.counts()).toEqual(allDone("Lift"));
    expect(w.editor.view.getSnapshot().historyStack.steps[0].detail).toBe("Box");
    expect(report()).toEqual({ label: "Lift", text: "Box up by 1", error: false, mesh: box.mesh });
    w.editor.undo();
    await w.settle();
    expect(heightOf(box)).toBe(0);
  });

  it("goes by the mesh and the settings of when it was asked for, also when it has to wait its turn", async () => {
    const [, other] = w.editor.document.getSnapshot().items;
    w.editor.runner.runSync({ label: "Move" }, () =>
      w.store.setPlacement(other.mesh, { ...w.store.scene.placement(other.mesh), translation: [5, 0, 0] }),
    );
    expect(w.editor.transactions.pending).toBe(true);
    const lifted = tool.commands.lift.execute();
    tool.set(7);
    w.editor.select(other.mesh);
    expect(await lifted).toBe(1);
    await w.settle();
    expect([heightOf(box), heightOf(other)]).toEqual([1, 0]);
    expect(w.counts()).toEqual(allDone("Move", "Lift"));
  });

  it("does nothing when its mesh has gone before its turn came, and has nothing to say", async () => {
    // What the engine says of a mesh that has gone depends on what it is asked.
    vi.spyOn(w.store, "setPlacement").mockImplementation(() => {
      throw new Error("no triangles");
    });
    let land = () => {};
    const before = w.editor.transactions.begin({ label: "Remove Mesh" })!;
    void before.commit(new Promise<void>((done) => (land = done)));
    const lifted = tool.commands.lift.execute();
    w.editor.document.removeMesh(w.store, box);
    land();
    expect(await lifted).toBeUndefined();
    await w.settle();
    expect(w.counts()).toEqual(allDone("Remove Mesh"));
    expect(report()).toBeNull();
    expect(w.editor.view.getSnapshot().toast).toBeNull();
  });

  it("is of no use without a mesh, for a locked one, and while another command runs", async () => {
    const { lift } = tool.commands;
    expect(lift.canExecute()).toBe(true);
    w.editor.document.setMeshLocked(box.mesh, true);
    expect(lift.canExecute()).toBe(false);
    expect(await lift.execute()).toBeUndefined();
    expect(w.editor.view.getSnapshot().toast?.message).toBe('"Box" is locked: unlock it to change it.');
    w.editor.document.setMeshLocked(box.mesh, false);

    let finish = () => {};
    const another = w.editor.runner.run(
      { label: "Another", recordHistory: false },
      () => new Promise<void>((done) => (finish = done)),
    );
    expect(lift.canExecute()).toBe(false);
    expect(await lift.execute()).toBeUndefined();
    finish();
    await another;

    w.editor.commands.remove.execute(w.editor.document.getSnapshot().items.map((i) => i.mesh));
    await w.settle();
    expect(lift.canExecute()).toBe(false);
    expect(await lift.execute()).toBeUndefined();
    expect(w.counts()).toEqual(allDone("Remove 2 Meshes"));
    expect(report()).toBeNull();
  });

  it("leaves nothing behind when it fails, and the tool says why", async () => {
    tool.set(101);
    expect(await tool.commands.lift.execute()).toBeUndefined();
    await w.settle();
    expect(heightOf(box)).toBe(0);
    expect(w.counts()).toEqual(allDone());
    expect(report()).toEqual({ label: "Lift", text: "too high", error: true, mesh: box.mesh });
    expect(w.editor.view.getSnapshot().toast?.message).toBe("Lift failed: too high");
  });

  it("is spoken of until the next one begins, also when the tool was left meanwhile", async () => {
    tool.set(101);
    await tool.commands.lift.execute();
    w.editor.openTool("simplify");
    w.editor.openTool("offset");
    expect(report()).toMatchObject({ error: true });
    tool.set(2);
    const said: unknown[] = [];
    const off = tool.subscribe(() => said.push(report()?.text ?? null));
    await tool.commands.lift.execute();
    expect(said).toEqual([null, "Box up by 2"]);
    off();
  });

  it("says so when its step cannot be opened, and can be asked for again", async () => {
    vi.spyOn(w.store, "beginStep").mockImplementationOnce(() => {
      throw new Error("no step");
    });
    expect(await tool.commands.lift.execute()).toBeUndefined();
    expect(report()).toMatchObject({ text: "no step", error: true });
    expect(w.editor.transactions.current).toBeNull();
    expect(await tool.commands.lift.execute()).toBe(1);
  });

  it("is taken back at once when the editor goes in the middle of it, and only once", async () => {
    let finish = () => {};
    tool.work = new Promise((done) => (finish = done));
    const cancel = vi.spyOn(w.store, "cancelStep");
    const lifted = tool.commands.lift.execute();
    expect(w.editor.busy).toBe(true);
    w.editor.dispose();
    expect(cancel).toHaveBeenCalledTimes(1);
    finish();
    expect(await lifted).toBeUndefined();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(report()).toBeNull();
  });
});

describe("a command of a tool that is not simply about one mesh", () => {
  let w: WorkerEditor;
  let tool: StackTool;
  let box: Item;
  let other: Item;
  beforeEach(async () => {
    w = await createWorkerEditor([]);
    tool = new StackTool(w.editor);
    [box, other] = [w.addCube("Box"), w.addCube("Other")];
    await w.settle();
  });
  afterEach(() => w.dispose());
  const heights = () => [tool.heightOf(box), tool.heightOf(other)];
  const lock = (item: Item, locked = true) => w.editor.document.setMeshLocked(item.mesh, locked);
  const report = () => tool.getSnapshot().report;

  it("works on what it says it is on, and has nothing to say when it says nothing", async () => {
    await tool.commands.stack.execute();
    await w.settle();
    expect(heights()).toEqual([0, 2]);
    expect(w.counts()).toEqual(allDone("Stack"));
    expect(w.editor.view.getSnapshot().historyStack.steps[0].detail).toBe("Other on Box");
    expect(report()).toBeNull();
  });

  it("is of no use while there is nothing for it to do, by the settings or by what it is asked with", async () => {
    const { stack, lift } = tool.commands;
    tool.set({ gap: -1 });
    expect([stack.canExecute(), lift.canExecute(101)]).toEqual([false, false]);
    await stack.execute();
    expect(await lift.execute(101)).toBeUndefined();
    expect(w.counts()).toEqual(allDone());
    tool.set({ gap: 1 });
    expect([stack.canExecute(), lift.canExecute(5)]).toEqual([true, true]);
  });

  it("is held by a lock on the meshes that it changes, and by no other", async () => {
    const { stack, note } = tool.commands;
    lock(box);
    expect(stack.canExecute()).toBe(true);
    await stack.execute();
    await w.settle();
    expect(heights()).toEqual([0, 2]);

    tool.set({ movesBoth: true, gap: 3 });
    expect(stack.canExecute()).toBe(false);
    await stack.execute();
    await w.settle();
    expect(heights()).toEqual([0, 2]);
    expect(w.editor.view.getSnapshot().toast?.message).toBe('"Box" is locked: unlock it to change it.');

    lock(other);
    expect(note.canExecute()).toBe(true);
    expect(await note.execute()).toBe(3);
  });

  it("is given what it is asked with, and its step and its report are named after that", async () => {
    expect(await tool.commands.lift.execute(4)).toBe(true);
    await w.settle();
    expect(heights()).toEqual([4, 0]);
    expect(w.editor.view.getSnapshot().historyStack.steps[0]).toMatchObject({ label: "Raise", detail: "Box" });
    expect(report()).toEqual({ label: "Raise", text: "Now at 4", error: false, mesh: box.mesh });
    await tool.commands.lift.execute(-1);
    await w.settle();
    expect(w.counts()).toEqual(allDone("Raise", "Lower"));
  });

  it("leaves no step when it finds that it did nothing, and can still say so", async () => {
    expect(await tool.commands.lift.execute(0)).toBe(false);
    await w.settle();
    expect(w.counts()).toEqual(allDone());
    expect(report()).toMatchObject({ text: "It is there", error: false });
  });

  it("leaves nothing to undo when it only looks, and a lock does not hold it", async () => {
    lock(box);
    expect(tool.commands.measure.canExecute()).toBe(true);
    expect(await tool.commands.measure.execute()).toBe(0);
    await w.settle();
    expect(w.counts()).toEqual(allDone());
    expect(report()).toMatchObject({ label: "Measure", text: "Box is at 0" });
  });

  it("puts what else it found in the tool's state, together with its report", async () => {
    const seen: unknown[] = [];
    const off = tool.subscribe(() => seen.push([tool.getSnapshot().measured, report()?.text]));
    await tool.commands.measure.execute();
    off();
    expect(seen).toEqual([[0, "Box is at 0"]]);
  });
});

describe("watch", () => {
  it("runs at a change of any of the stores, for as long as the tool is on", () => {
    const [a, b] = [makeStore(), makeStore()];
    const life = new AbortController();
    const run = vi.fn();
    watch(life.signal, [a, b], run);
    a.tell();
    b.tell();
    expect(run).toHaveBeenCalledTimes(2);
    life.abort();
    expect([a.listeners.size, b.listeners.size]).toEqual([0, 0]);
  });

  it("does not run for a tool that another listener of the same change has just closed", () => {
    const store = makeStore();
    const life = new AbortController();
    const run = vi.fn();
    store.subscribe(() => life.abort());
    watch(life.signal, [store], run);
    store.tell();
    expect(run).not.toHaveBeenCalled();
  });
});
