// How meshes answer when one is moved into another: the document's rule for all
// of them, and the modes that a group or a pair has of its own. The scene has
// what follows from the three, with no panel there to set it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../src/editor-core/document/types";
import { type CollisionRules, collisionRulesOf } from "../src/features/collision/ux/collision-rules";
import { DEFAULT_COLLISION_RULE } from "../src/shared/domain/collision-rule";
import { trianglesOf } from "./helpers/one-edit";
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

  it("do not come back with a mesh when they went out of use while it was gone", async () => {
    const id = group(a, b, c);
    rules.setGroupMode(id, "cut");
    w.editor.commands.scene.remove.execute([b.mesh]);
    await w.settle();
    rules.setGroupMode(id, null);
    expect(ruleOf(a, c).mode).toBe("passThrough");
    w.editor.undo();
    await w.settle();
    expect(modes()).toEqual(["passThrough", "passThrough", "passThrough"]);
  });
});

describe("with one of two meshes locked, the rule of the pair", () => {
  const lock = (item: Item, locked = true) => w.editor.document.setMeshLocked(item.mesh, locked);
  /** What the pairs a–b, a–c and b–c do. */
  const rulesNow = () => [ruleOf(a, b), ruleOf(a, c), ruleOf(b, c)].map(({ mode, role }) => [mode, role]);

  it("cuts and deforms only the other one, which is the one that moves", () => {
    const { document } = w.editor;
    lock(a);
    for (const [mode, role, held] of [
      ["cut", "symmetric", ["passThrough", "symmetric"]],
      ["cut", "movingIsCutter", ["passThrough", "movingIsCutter"]],
      ["cut", "movingIsTarget", ["cut", "movingIsTarget"]],
      ["softDeform", "symmetric", ["softDeform", "movingIsTarget"]],
      ["softDeform", "movingIsCutter", ["passThrough", "movingIsCutter"]],
      ["softDeform", "movingIsTarget", ["softDeform", "movingIsTarget"]],
      ["rigid", "symmetric", ["rigid", "symmetric"]],
    ] as const) {
      document.setCollisionRule({ mode, role });
      expect(rulesNow(), `${mode}, ${role}`).toEqual([held, held, [mode, role]]);
    }
  });

  it("goes for the modes of groups and pairs too, which stay the user's own", () => {
    const id = group(a, b, c);
    rules.setGroupMode(id, "cut");
    rules.setPairMode(a, b, "softDeform");
    lock(b);
    expect(rulesNow()).toEqual([
      ["softDeform", "movingIsTarget"],
      ["cut", "symmetric"],
      ["passThrough", "symmetric"],
    ]);
    expect([rules.pairMode(a, b), rules.getSnapshot().groups[id]]).toEqual(["softDeform", "cut"]);
    lock(b, false);
    expect(rulesNow()).toEqual([
      ["softDeform", "symmetric"],
      ["cut", "symmetric"],
      ["cut", "symmetric"],
    ]);
  });

  it("is that of all again once it is unlocked, or both are locked", () => {
    w.editor.document.setCollisionRule({ mode: "cut" });
    lock(a);
    expect(modes()).toEqual(["passThrough", "passThrough", "cut"]);
    lock(b);
    // Neither of the two moves.
    expect(modes()).toEqual(["cut", "passThrough", "passThrough"]);
    lock(a, false);
    lock(b, false);
    expect(modes()).toEqual(["cut", "cut", "cut"]);
    w.editor.document.setCollisionRule({ mode: "rigid" });
    expect(modes()).toEqual(["rigid", "rigid", "rigid"]);
  });

  it("is that of all for a locked mesh that comes back when that spares it", async () => {
    w.editor.document.setCollisionRule({ mode: "cut" });
    lock(a);
    expect(modes()).toEqual(["passThrough", "passThrough", "cut"]);
    w.editor.commands.scene.remove.execute([b.mesh]);
    await w.settle();
    w.editor.document.setCollisionRule({ mode: "rigid" });
    w.editor.undo();
    await w.settle();
    expect(modes()).toEqual(["rigid", "rigid", "rigid"]);
  });

  it("leaves the locked mesh whole when another is moved into it", async () => {
    w.editor.document.setCollisionRule({ mode: "cut" });
    lock(a);
    const [whole, moving] = [trianglesOf(w, a.mesh), trianglesOf(w, b.mesh)];
    await rules.nudge(a, b);
    await w.settle();
    // From x = 4 to -2, and once more to the middle of A.
    await rules.nudge(a, b);
    await w.settle();
    expect(trianglesOf(w, a.mesh)).toEqual(whole);
    expect(trianglesOf(w, b.mesh)).toEqual(moving);
    expect(rules.getSnapshot().nudged?.failed).toBe(false);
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
