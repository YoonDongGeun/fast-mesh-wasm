// The step that tries the collision rules: the second of the two picked meshes
// goes toward the first, as far as the rules let it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../../src/editor-core/document/types";
import { CollisionTool } from "../../src/features/collision/tools/collision-tool";
import { collisionRulesOf } from "../../src/features/collision/ux/collision-rules";
import { trianglesOf } from "../helpers/one-transaction";
import { allDone, createWorkerEditor, placementX, type WorkerEditor } from "../helpers/worker-editor";

let w: WorkerEditor;
let tool: CollisionTool;
let a: Item;
let b: Item;

beforeEach(async () => {
  w = await createWorkerEditor([CollisionTool]);
  tool = w.editor.toolbox.get(CollisionTool)!;
  [a, b] = [w.addCube("A"), w.addCube("B", 1, [4, 0, 0])];
  pick(a, b);
  await w.settle();
});

afterEach(() => {
  vi.restoreAllMocks();
  w.dispose();
});

function pick(first: Item, second: Item | null): void {
  w.editor.document.pick("a", first.mesh);
  w.editor.document.pick("b", second?.mesh ?? null);
}

const nudge = async () => {
  await tool.commands.nudge.execute();
  await w.settle();
};
const report = () => tool.getSnapshot().report;

describe("a nudge of B toward A", () => {
  it("is one transaction, as far as the rules let it, and says what came of it", async () => {
    await nudge();
    expect(w.counts()).toEqual(allDone("Nudge B toward A"));
    expect(w.editor.view.getSnapshot().historyStack.steps[0].detail).toBe("B");
    expect(placementX(w.store, b.mesh)).toBeCloseTo(-2, 6);
    expect(report()).toMatchObject({ text: expect.stringContaining("active pair"), error: false, mesh: b.mesh });

    w.editor.document.setCollisionRule({ mode: "rigid" });
    await nudge();
    // One step more would be half way into A: it is held off.
    expect(placementX(w.store, b.mesh)).toBeGreaterThan(-2.1);
  });

  it("needs two meshes, of which only the one that moves may not be locked", () => {
    const { nudge: command } = tool.commands;
    expect(command.canExecute()).toBe(true);
    pick(a, a);
    expect(command.canExecute()).toBe(false);
    pick(a, null);
    expect(command.canExecute()).toBe(false);
    w.editor.document.setMeshLocked(a.mesh, true);
    pick(a, b);
    expect(command.canExecute()).toBe(true);
    pick(b, a);
    expect(command.canExecute()).toBe(false);
  });

  it("leaves a locked mesh whole that it moves the other into", async () => {
    w.editor.document.setCollisionRule({ mode: "cut" });
    w.editor.document.setMeshLocked(a.mesh, true);
    const [whole, moving] = [trianglesOf(w, a.mesh), trianglesOf(w, b.mesh)];
    // From x = 4 to 2, and once more to the middle of A.
    await nudge();
    await nudge();
    expect(trianglesOf(w, a.mesh)).toEqual(whole);
    expect(trianglesOf(w, b.mesh)).toEqual(moving);
    expect(report()?.error).toBe(false);
  });

  it("says why it could not", async () => {
    vi.spyOn(w.scene, "moveWithCollision").mockRejectedValue(new Error("no room"));
    await nudge();
    expect(report()).toMatchObject({ label: "Nudge B toward A", text: "no room", error: true });
    expect(w.counts()).toEqual(allDone());
  });

  it("goes by the rules that hold whichever tool is open", () => {
    expect(tool.rules).toBe(collisionRulesOf(w.editor));
  });
});
