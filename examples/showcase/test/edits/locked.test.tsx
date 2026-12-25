// @vitest-environment jsdom
// A locked mesh (#235): nothing moves, reshapes or removes it, whichever way
// that is tried, and the user is told why. It goes by the meshes that each edit
// says it changes: `expectOneEdit` checks those wherever it is used, and
// `expectOneEditPerClick` what a lock does to the button.
import type { CollisionMode, MeshHandle } from "fast-mesh-wasm";
import type { EditorCommand } from "fast-mesh-wasm/editor";
import { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { featureChunks } from "../../src/app/ux/feature-chunks";
import type { ShowcaseCommands } from "../../src/editor-core/commands";
import type { Item } from "../../src/editor-core/document/types";
import type { PanelToolId } from "../../src/editor-core/tool-catalog";
import { ToolDrawer } from "../../src/editors/mesh/ToolDrawer";
import { type RepairRunner, useRepairRunner } from "../../src/features/mesh-repair/ux/use-repair-runner";
import type { SymmetryPlaneShown } from "../../src/shared/domain/align-types";
import type { EditorContextProps } from "../../src/shell/editors/registry";
import { expectToWaitItsTurn, mountPanel, type Panel, stateOf } from "../helpers/one-edit";
import { allDone, createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

let w: WorkerEditor;
let box: Item;
let other: Item;

beforeEach(async () => {
  w = await createWorkerEditor();
  [box, other] = [w.addCube("Box", 2), w.addCube("Other", 1, [2, 0.5, 0.5])];
  w.store.select(box.mesh);
  await w.settle();
});

afterEach(() => w.dispose());

const settle = () => act(async () => w.settle());
const lock = (item: Item, locked = true) => act(() => w.editor.document.setMeshLocked(item.mesh, locked));
const toast = () => w.editor.view.getSnapshot().toast?.message ?? null;
const names = () => w.editor.document.getSnapshot().items.map((i) => i.name);

const BOX_IS_LOCKED = '"Box" is locked: unlock it to change it.';

/** Does `run`, which must change nothing, and say why. */
async function expectHeld(run: () => unknown, why = BOX_IS_LOCKED): Promise<void> {
  const start = { state: stateOf(w), counts: w.counts() };
  act(() => w.editor.view.clearToast());
  await act(async () => void (await run()));
  await settle();
  expect({ state: stateOf(w), counts: w.counts() }).toEqual(start);
  expect(toast()).toBe(why);
}

interface Asked {
  can(): boolean;
  run(): unknown;
}

const ask = <A extends readonly unknown[], R>(command: EditorCommand<A, R>, ...args: A): Asked => ({
  can: () => command.canExecute(...args),
  run: () => command.execute(...args),
});

type AskOf = (commands: ShowcaseCommands, mesh: MeshHandle, other: MeshHandle) => Asked;

const CORNERS = [[0, 0, 0], [1, 0, 0], [0, 1, 0]] as [number, number, number][];
const PLANE: Omit<SymmetryPlaneShown, "mesh"> = { point: [0, 0, 0], normal: [1, 0, 0], errorRms: 0, score: 1 };
const FACES = Uint32Array.of(0, 1);

const CHANGES: Record<string, AskOf> = {
  "Plane cut": ({ modeling }, mesh) => ask(modeling.planeCut, { mesh }),
  Offset: ({ modeling }, mesh) => ask(modeling.offset, { mesh, distance: 0.1 }),
  Shell: ({ modeling }, mesh) => ask(modeling.shell, { mesh, thickness: 0.2 }),
  Simplify: ({ modeling }, mesh) => ask(modeling.simplify, { mesh }),
  Subdivide: ({ modeling }, mesh) => ask(modeling.subdivide, { mesh }),
  "Isotropic remesh": ({ modeling }, mesh) => ask(modeling.remesh, { mesh, targetEdge: 1 }),
  "Extrude base": ({ modeling }, mesh) => ask(modeling.extrudeBase, { mesh }),
  "Extrude faces": ({ modeling }, mesh) => ask(modeling.extrudeFaces, { mesh, triangles: FACES, distance: 1 }),
  "Boolean, to its target": ({ modeling }, target, source) =>
    ask(modeling.boolean, { target, source, keepOriginals: false }),
  "Boolean, to its source": ({ modeling }, source, target) =>
    ask(modeling.boolean, { target, source, keepOriginals: false }),
  "Multi-mesh boolean": ({ modeling }, mesh, second) =>
    ask(modeling.batchBoolean, { inputs: [second, mesh], keepInputs: false }),
  "Auto repair": ({ repair }, mesh) => ask(repair.autoRepair, { mesh }),
  "one repair": ({ repair }, mesh) => ask(repair.runOp, { op: "orient" }, mesh),
  "Fill all holes": ({ repair }, mesh) => ask(repair.fillAllHoles, { mesh }),
  "Fill hole": ({ repair }, mesh) => ask(repair.fillHole, { mesh, loopIndex: 0 }),
  "Bridge partial arcs": ({ repair }, mesh) =>
    ask(repair.bridgePartialArcs, { mesh, loopAVertices: [0, 1], loopBVertices: [2, 3] }),
  Denoise: ({ repair }, mesh) => ask(repair.denoise, { mesh }),
  "Delaunay flips": ({ repair }, mesh) => ask(repair.delaunayFlips, { mesh }),
  "Move to Origin (Center)": ({ transform }, mesh) => ask(transform.moveToOriginCenter, mesh),
  "Move to Origin (Bottom)": ({ transform }, mesh) => ask(transform.moveToOriginBottom, mesh),
  "Apply Transform": ({ transform }, mesh) => ask(transform.applyTransform, mesh),
  "ICP Align": ({ transform }, moving, fixed) => ask(transform.icpAlign, { moving, fixed }),
  "Coarse + ICP Align": ({ transform }, moving, fixed) => ask(transform.multistageAlign, { moving, fixed }),
  "Landmark Align": ({ transform }, moving, fixed) =>
    ask(transform.landmarkAlign, { moving, fixed, pairs: CORNERS.map((at) => ({ source: at, target: at })) }),
  "Mirror Across Symmetry": ({ transform }, mesh) =>
    ask(transform.mirrorAcrossSymmetry, { mesh, plane: { mesh, ...PLANE } }),
  "Align to Fitted Primitive": ({ inspect }, mesh) => {
    const primitive = { kind: "plane", point: [0, 0, 0], normal: [1, 0, 0] } as never;
    return ask(inspect.alignToFittedPrimitive, { mesh, primitive });
  },
  "Mirror Mesh": ({ scene }, mesh) => ask(scene.mirror, "x", mesh),
  "Remove Mesh": ({ scene }, mesh) => ask(scene.remove, [mesh]),
};

describe("a command that changes a mesh leaves a locked one alone, and says why", () => {
  it.each(Object.entries(CHANGES))("%s", async (_name, askOf) => {
    const { can, run } = askOf(w.editor.commands, box.mesh, other.mesh);
    expect(can()).toBe(true);
    lock(box);
    expect(can()).toBe(false);
    await expectHeld(run);
  });
});

const LEAVES: Record<string, AskOf> = {
  "Boolean that keeps the originals": ({ modeling }, target, source) =>
    ask(modeling.boolean, { target, source, keepOriginals: true }),
  "Multi-mesh boolean that keeps them": ({ modeling }, mesh, second) =>
    ask(modeling.batchBoolean, { inputs: [mesh, second], keepInputs: true }),
  "Convex hull": ({ modeling }, mesh) => ask(modeling.convexHull, { sources: [mesh] }),
  Wrap: ({ repair }, mesh) => ask(repair.wrap, { sources: [mesh], detail: 16 }),
  "Duplicate Mesh": ({ scene }, mesh) => ask(scene.duplicate, mesh),
  "Rename Mesh": ({ scene }, mesh) => ask(scene.rename, "Case", mesh),
  "Change Mesh Color": ({ scene }, mesh) => ask(scene.setColor, 0x123456, mesh),
  "Create Group": ({ scene }, mesh, second) => ask(scene.createGroup, "Pair", [mesh, second]),
  "Unlock Mesh": ({ scene }, mesh) => ask(scene.setLocked, false, [mesh]),
};

describe("a command that leaves a mesh as it is works on a locked one", () => {
  it.each(Object.entries(LEAVES))("%s", async (_name, askOf) => {
    lock(box);
    const shape = () => stateOf(w).meshes.filter((m) => m.mesh === box.mesh).map((m) => [m.placement, m.triangles]);
    const before = shape();
    const { can, run } = askOf(w.editor.commands, box.mesh, other.mesh);
    expect(can()).toBe(true);
    await act(async () => void (await run()));
    await settle();
    expect(w.counts().rows).toHaveLength(1);
    expect(shape()).toEqual(before);
    expect(toast()).toBeNull();
  });
});

describe("Remove", () => {
  const remove = (...items: Item[]) => w.editor.commands.scene.remove.execute(items.map((i) => i.mesh));

  it("takes those that are not locked, and says which went", async () => {
    const third = w.addCube("Third", 1, [9, 0, 0]);
    await settle();
    lock(box);
    let gone: readonly Item[] | undefined;
    act(() => void (gone = remove(box, other, third)));
    await settle();
    expect(gone?.map((i) => i.name)).toEqual(["Other", "Third"]);
    expect(names()).toEqual(["Box"]);
    expect(w.counts()).toEqual(allDone("Remove 2 Meshes"));
  });

  it("says that they are locked when all of them are", async () => {
    lock(box);
    lock(other);
    const why = "2 meshes are locked: unlock them to change them.";
    await expectHeld(() => expect(remove(box, other)).toBeUndefined(), why);
  });
});

describe("the repair panel's own edits", () => {
  let runner: RepairRunner;
  const Probe = () => {
    runner = useRepairRunner(box.mesh);
    return null;
  };
  const hole = { id: 0, edges: 4 };
  const args = {
    scene: undefined as never,
    store: undefined as never,
    units: "mm",
    live: { checkSelfIntersections: false } as never,
    cats: { orient: true } as never,
    items: [] as Item[],
    summary: { holes: [hole] } as never,
    picks: { joinLoopA: "0", joinLoopB: "0", sourceSummary: { holes: [hole] }, setJoinSource: () => {} } as never,
  } as const;
  const join = () => {
    const picks = { ...(args.picks as object), joinSource: other.id } as never;
    return runner.join({ ...args, store: w.store, items: [box, other], picks });
  };

  it("Selective heal, and Join into it or out of it", async () => {
    const probe = await mountPanel(w, <Probe />);
    lock(box);
    await expectHeld(() => runner.selectiveHeal({ ...args, scene: w.scene, store: w.store }));
    await expectHeld(join);
    lock(box, false);
    lock(other);
    await expectHeld(join, '"Other" is locked: unlock it to change it.');
    await probe.close();
  });
});

describe("the drawer of a tool that changes the mesh", () => {
  /** The tools that change the mesh their panel is about. */
  const SAY_SO: readonly PanelToolId[] = [
    ...(["transform", "faceSelect", "placement", "repair", "segmentCut", "planeCut", "offset", "simplify"] as const),
    ...(["remesh", "extrude", "sculpt", "deform", "align", "hollow", "lattice", "drain", "stamp"] as const),
  ];
  /** Those that make new meshes of it, only look at it, or name the locked ones as they leave them. */
  const DO_NOT: readonly PanelToolId[] = [
    ...(["boolean", "batchBoolean", "convexHull", "polylines", "collision", "points", "inspect"] as const),
    ...(["inspectSection", "inspectMaps", "inspectMetrology", "buildPlate", "export"] as const),
  ];

  let panel: Panel;
  // The panels' code is there from the start.
  beforeAll(async () => void (await Promise.all(Object.values(featureChunks).map((chunk) => chunk.load()))));
  beforeEach(async () => {
    const props = { editor: w.editor, engine: { scene: w.scene } } as unknown as EditorContextProps;
    panel = await mountPanel(w, <ToolDrawer {...props} />);
  });
  afterEach(() => panel.close());

  /** The mesh of which the panel says that it is locked. */
  const note = () => panel.host.querySelector("[data-locked-note]")?.getAttribute("data-locked-note") ?? null;
  const open = (tool: PanelToolId) => act(async () => void w.editor.openTool(tool));
  const isOff = (button: string) => panel.button(button)!.matches(":disabled");

  it("says that it is locked, and unlocks it", async () => {
    lock(box);
    for (const tool of [...SAY_SO, ...DO_NOT]) {
      await open(tool);
      expect(note(), tool).toBe(SAY_SO.includes(tool) ? "Box" : null);
    }
    await open("hollow");
    expect(panel.host.textContent).toContain('"Box" is locked');
    await panel.click("Unlock");
    await settle();
    expect(note()).toBeNull();
    expect(w.counts()).toEqual(allDone("Unlock Mesh"));
    expect(w.editor.document.itemOf(box.mesh)?.locked).toBe(false);
  });

  it("does not offer to unlock it while a command runs, for nothing would come of that", async () => {
    lock(box);
    await open("hollow");
    await expectToWaitItsTurn(w, panel, "Unlock");
    await panel.click("Unlock");
    expect(note()).toBeNull();
  });

  it("is about the mesh its panel is about, also when none is selected", async () => {
    lock(box);
    await open("hollow");
    act(() => w.store.select(other.mesh));
    expect(note()).toBeNull();
    // The panels of modeling take the first mesh then; the transform and the repair panel none.
    act(() => w.store.select(null));
    expect(note()).toBe("Box");
    await open("transform");
    expect(note()).toBeNull();
    await open("repair");
    expect(note()).toBeNull();
  });

  it.each(SAY_SO)("has every button off that the lock would refuse: %s", async (tool) => {
    act(() => w.editor.document.setSelectedFaces(box.id, FACES));
    act(() => w.editor.commands.repair.patch({ wrapDetail: 16 }));
    lock(box);
    await open(tool);
    for (const button of panel.host.querySelectorAll<HTMLButtonElement>(".tool-drawer-body button")) {
      if (button.isConnected && !button.matches(":disabled") && button.textContent !== "Unlock") {
        await act(async () => button.click());
        await settle();
        expect(toast() ?? "", button.textContent).not.toContain("locked");
        // What it made is selected.
        act(() => w.store.select(box.mesh));
      }
    }
    const numbers = panel.host.querySelectorAll("[data-transform-pos], [data-transform-rot], [data-transform-scale]");
    expect([...numbers].filter((input) => !input.matches(":disabled"))).toEqual([]);
  });

  it("speaks up for a boolean that is not to keep what it takes, and for the mesh that is nudged", async () => {
    lock(other);
    await open("boolean");
    expect(note()).toBeNull();
    act(() => w.editor.commands.modeling.patch({ keepOriginals: false }));
    expect(note()).toBe("Other");
    expect(isOff("[data-modeling-boolean-run]")).toBe(true);

    act(() => {
      w.editor.document.setMulti([box.mesh, other.mesh]);
      w.editor.commands.modeling.patch({ batchKeepInputs: false });
    });
    await open("batchBoolean");
    expect(note()).toBe("Other");
    expect(isOff("[data-batch-boolean-run]")).toBe(true);

    await open("collision");
    const pair = (a: Item, b: Item) =>
      act(() => {
        w.editor.document.pick("a", a.mesh);
        w.editor.document.pick("b", b.mesh);
      });
    pair(box, other);
    expect(note()).toBe("Other");
    expect(isOff("[data-collision-nudge]")).toBe(true);
    pair(other, box);
    expect(note()).toBeNull();
    expect(isOff("[data-collision-nudge]")).toBe(false);
  });

  it("speaks up once for the mesh of the symmetry plane, which is the one that is mirrored", async () => {
    const MIRROR = '[data-align-action="symmetry-mirror"]';
    const notes = () =>
      [...panel.host.querySelectorAll("[data-locked-note]")].map((n) => n.getAttribute("data-locked-note"));
    await open("align");
    expect(isOff(MIRROR)).toBe(true);
    act(() => w.editor.document.setSymmetry({ mesh: other.mesh, ...PLANE }));
    expect(isOff(MIRROR)).toBe(false);
    lock(other);
    expect([notes(), isOff(MIRROR)]).toEqual([["Other"], true]);
    // Box is the one to move here.
    lock(box);
    expect(notes()).toEqual(["Box", "Other"]);
    act(() => w.store.select(other.mesh));
    expect(notes()).toEqual(["Other"]);
    // One mesh is enough for a plane, not to align.
    act(() => w.editor.document.removeMesh(w.store, box));
    expect([notes(), isOff(MIRROR)]).toEqual([["Other"], true]);
    await panel.click("Unlock");
    expect([notes(), isOff(MIRROR)]).toEqual([[], false]);
  });

  it("says that the rules of a collision leave locked meshes whole, where they would not others", async () => {
    await open("collision");
    const said = () => panel.host.querySelector("[data-collision-locked]") !== null;
    const setMode = (mode: CollisionMode) => act(() => w.editor.document.setCollisionRule({ mode }));
    setMode("cut");
    expect(said()).toBe(false);
    lock(box);
    expect(said()).toBe(true);
    setMode("softDeform");
    expect(said()).toBe(true);
    for (const mode of ["rigid", "passThrough"] as const) {
      setMode(mode);
      expect(said()).toBe(false);
    }
  });
});

it("a mesh that is locked while an edit waits for its turn is held by then", async () => {
  let land!: () => void;
  void w.editor.edits.begin({ label: "Before" })!.commit(new Promise<void>((resolve) => (land = resolve)));
  const waiting = w.editor.commands.modeling.subdivide.execute({ mesh: box.mesh });
  lock(box);
  const before = stateOf(w);
  land();
  expect(await waiting).toBeUndefined();
  await settle();
  expect(stateOf(w)).toEqual(before);
  expect(w.counts()).toEqual(allDone());
  expect(toast()).toBe(BOX_IS_LOCKED);
});
