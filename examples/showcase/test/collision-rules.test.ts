// How meshes answer when one is moved into another: the document's rule for all
// of them, and the modes that a group or a pair has of its own. The scene has
// what follows from the three, with no panel there to set it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../src/editor-core/document/types";
import { type CollisionRules, collisionRulesOf } from "../src/features/collision/ux/collision-rules";
import { DEFAULT_COLLISION_RULE } from "../src/shared/domain/collision-rule";
import { allDone, createWorkerEditor, placementX, type WorkerEditor } from "./helpers/worker-editor";

let w: WorkerEditor;
let rules: CollisionRules;
let a: Item;
let b: Item;
let c: Item;

beforeEach(async () => {
  w = await createWorkerEditor();
  [a, b, c] = [w.addCube("A.stl"), w.addCube("B.stl", 1, [4, 0, 0]), w.addCube("C.stl", 1, [8, 0, 0])];
  rules = collisionRulesOf(w.editor);
  await w.settle();
});

afterEach(() => w.dispose());

const ruleOf = (x: Item, y: Item) => w.scene.collisionRule(x.mesh, y.mesh);
const modes = () => [ruleOf(a, b), ruleOf(a, c), ruleOf(b, c)].map((rule) => rule.mode);

function group(...members: Item[]): number {
  const { document } = w.editor;
  document.createGroup(
    "",
    members.map((i) => i.mesh),
  );
  return document.getSnapshot().meshGroups.at(-1)!.id;
}

describe("collision rules", () => {
  it("start as the engine's own, which is not told what it knows", () => {
    expect(w.scene.defaultCollisionRule()).toEqual(DEFAULT_COLLISION_RULE);
    const told = vi.spyOn(w.scene, "setDefaultCollisionRule");
    w.editor.document.setItemColor(a.mesh, 0x123456);
    expect(told).not.toHaveBeenCalled();
    w.editor.document.setCollisionRule({ mode: "rigid", contactMargin: 0.1 });
    expect(told).toHaveBeenCalledTimes(1);
    expect(w.scene.defaultCollisionRule()).toEqual({ ...DEFAULT_COLLISION_RULE, mode: "rigid", contactMargin: 0.1 });
    expect(modes()).toEqual(["rigid", "rigid", "rigid"]);
  });

  it("ask the pair first, then its group, then what goes for all", () => {
    const id = group(a, b, c);
    rules.setGroupMode(id, "rigid");
    rules.setPairMode(a, b, "cut");
    expect(modes()).toEqual(["cut", "rigid", "rigid"]);
    rules.setGroupMode(id, "softDeform");
    expect(modes()).toEqual(["cut", "softDeform", "softDeform"]);
    // The pair is not left without a rule: its group still has one.
    rules.setPairMode(b, a, null);
    expect(modes()).toEqual(["softDeform", "softDeform", "softDeform"]);
    rules.setGroupMode(id, null);
    expect(modes()).toEqual(["passThrough", "passThrough", "passThrough"]);
  });

  it("give a mode of its own the rest of the rule for all", () => {
    rules.setGroupMode(group(a, b), "rigid");
    rules.setPairMode(a, c, "softDeform");
    w.editor.document.setCollisionRule({ stiffness: 0.75, contactMargin: 0.25, rigidSlide: false });
    const rest = { stiffness: 0.75, contactMargin: 0.25, rigidSlide: false };
    expect(ruleOf(a, b)).toMatchObject({ mode: "rigid", ...rest });
    expect(ruleOf(a, c)).toMatchObject({ mode: "softDeform", ...rest });
    expect(ruleOf(b, c)).toMatchObject({ mode: "passThrough", ...rest });
  });

  it("leave with a mesh, and are back with it as they are by then", async () => {
    rules.setPairMode(a, b, "rigid");
    rules.setPairMode(a, c, "cut");
    w.editor.commands.scene.remove.execute([b.mesh]);
    await w.settle();
    w.editor.document.setCollisionRule({ rigidSlide: false });
    expect(ruleOf(a, c)).toMatchObject({ mode: "cut", rigidSlide: false });
    w.editor.undo();
    await w.settle();
    expect(ruleOf(a, b)).toMatchObject({ mode: "rigid", rigidSlide: false });
    expect(rules.pairMode(b, a)).toBe("rigid");
  });
});

describe("a nudge of B toward A", () => {
  it("is one edit, as far as the rules let it, and says what came of it", async () => {
    await rules.nudge(a, b);
    await w.settle();
    expect(w.counts()).toEqual(allDone("Nudge B toward A"));
    expect(placementX(w.store, b.mesh)).toBeCloseTo(-2, 6);
    expect(rules.getSnapshot().nudged).toEqual({ text: expect.stringContaining("active pair"), failed: false });

    w.editor.document.setCollisionRule({ mode: "rigid" });
    await rules.nudge(a, b);
    await w.settle();
    // One step more would be half way into A: it is held off.
    expect(placementX(w.store, b.mesh)).toBeGreaterThan(-2.1);
  });

  it("says why it could not", async () => {
    vi.spyOn(w.scene, "moveWithCollision").mockRejectedValue(new Error("no room"));
    await rules.nudge(a, b);
    await w.settle();
    expect(rules.getSnapshot().nudged).toEqual({ text: "no room", failed: true });
    expect(w.counts()).toEqual(allDone());
  });
});
