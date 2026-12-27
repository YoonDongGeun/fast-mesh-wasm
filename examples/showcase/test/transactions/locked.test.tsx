// @vitest-environment jsdom
// A locked mesh (#235): nothing moves, reshapes or removes it, whichever way
// that is tried, and the user is told why. It goes by the meshes that each transaction
// says it changes: `expectOneTransaction` checks those wherever it is used, and
// `expectOneTransactionPerClick` what a lock does to the button.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CollisionMode, MeshHandle } from "fast-mesh-wasm";
import type { EditorCommand, ToolClass } from "fast-mesh-wasm/editor";
import { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { init } from "../../../../packages/fast-mesh-wasm/dist/web.js";
import { featureChunks } from "../../src/app/ux/feature-chunks";
import type { SceneCommands } from "../../src/editor-core/commands/scene-commands";
import type { Item } from "../../src/editor-core/document/types";
import { allTools, type EditorTool } from "../../src/editor-core/editor-tool";
import type { PanelToolId } from "../../src/editor-core/tool-catalog";
import { ToolDrawer } from "../../src/editors/mesh/ToolDrawer";
import { BatchBooleanTool } from "../../src/features/mesh-edit/tools/batch-boolean-tool";
import { BooleanTool } from "../../src/features/mesh-edit/tools/boolean-tool";
import { SimplifyTool } from "../../src/features/mesh-edit/tools/simplify-tool";
import { RepairTool } from "../../src/features/mesh-repair/tools/repair-tool";
import { createSyntheticSphereCloud } from "../../src/features/points/ux/point-cloud";
import { makeCurve } from "../../src/features/polylines/ux/polyline";
import type { SymmetryPlaneShown } from "../../src/shared/domain/align-types";
import type { EditorContextProps } from "../../src/shell/editors/registry";
import { expectToWaitItsTurn, mountPanel, type Panel, stateOf } from "../helpers/one-transaction";
import { allDone, createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

// The page's own wasm, for the point clouds: under jsdom the web build initialised below.
vi.mock("../../src/engine/local-wasm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/engine/local-wasm")>();
  return { ...actual, localWasm: () => import("../../../../packages/fast-mesh-wasm/dist/web.js") };
});

beforeAll(() =>
  init(readFileSync(resolve(__dirname, "../../../../packages/fast-mesh-wasm/dist/wasm/fast_mesh_wasm_bg.wasm"))),
);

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

type AskOf = (commands: SceneCommands, mesh: MeshHandle, other: MeshHandle) => Asked;

const PLANE: Omit<SymmetryPlaneShown, "mesh"> = { point: [0, 0, 0], normal: [1, 0, 0], errorRms: 0, score: 1 };
const FACES = Uint32Array.of(0, 1);

const CHANGES: Record<string, AskOf> = {
  "Mirror Mesh": (commands, mesh) => ask(commands.mirror, "x", mesh),
  "Remove Mesh": (commands, mesh) => ask(commands.remove, [mesh]),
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

/** Does what leaves Box as it is while that is locked: one step, and nothing to say. */
async function expectToLeaveBox({ can, run }: Asked): Promise<void> {
  lock(box);
  const shape = () => stateOf(w).meshes.filter((m) => m.mesh === box.mesh).map((m) => [m.placement, m.triangles]);
  const before = shape();
  expect(can()).toBe(true);
  await act(async () => void (await run()));
  await settle();
  expect(w.counts().rows).toHaveLength(1);
  expect(shape()).toEqual(before);
  expect(toast()).toBeNull();
}

const tool = <T extends EditorTool>(type: ToolClass<T>): T => w.editor.toolbox.get(type)!;

/** The commands of all tools, by their ids. */
const toolCommands = () =>
  new Map<string, EditorCommand<readonly never[], unknown>>(
    allTools(w.editor.toolbox).flatMap(({ id, commands }) =>
      Object.values(commands).map((command) => [`${id}:${command.label}`, command] as const),
    ),
  );

describe("a command of a tool", () => {
  /** Those that add something, change only what is no mesh, or leave a locked mesh out. */
  const ADD = [
    ...["buildPlate:Arrange on Plate", "buildPlate:Clone Mesh"],
    ...["convexHull:Convex hull", "repair:Wrap"],
    ...["points:Reconstruct Surface", "points:Point Cloud Hull"],
    ...["polylines:Simplify Polylines", "polylines:Resample Polylines", "polylines:Offset Polylines"],
    ...["polylines:Tube", "polylines:Extrude"],
    "faceSelect:Extract Selected Faces",
  ];
  /** Those that only look. */
  const LOOK = [
    ...["align:Detect Symmetry Plane", "deform:Build FFD Lattice"],
    "inspectMaps:Apply Surface Field",
    "inspectMetrology:Fit Primitive",
    "inspectMetrology:Slice Contours",
    ...["points:Sample Active Mesh", "points:Sample Synthetic Cloud", "points:SOR", "points:ROR"],
    ...["points:Voxel Downsample", "points:Estimate Normals"],
    ...["faceSelect:Invert", "faceSelect:Grow", "faceSelect:Shrink", "faceSelect:Fill selection holes"],
    ...["faceSelect:Smooth boundary", "faceSelect:Expand to components", "faceSelect:Small islands"],
    ...["faceSelect:Select by criterion", "faceSelect:Selection to mask", "faceSelect:Mask to selection"],
  ];
  /**
   * Those that go by a click, by marks on the mesh, by its holes, by what was found on it
   * before, by a brush, by a file, or by a dialog: they are asked for in the tests of their tools.
   */
  const NEED_MORE = [
    ...["line:2-Point Cut", "seeds:Segment Split", "stamp:Surface Stamp"],
    ...["placement:Place by Clicks", "landmarks:Landmark Align"],
    ...["repair:Bridge loops", "repair:Bridge partial arcs", "repair:Join"],
    ...["create:Add Mesh", "text:Add Mesh", "relief:Add Mesh"],
    ...["inspectMetrology:Align to Fitted Primitive", "inspectMetrology:Keep Contours", "inspectSection:Keep Section"],
    ...["path:Trim Along Path", "path:Split Along Path", "path:Keep Path"],
    ...["sculpt:Remesh ROI", "points:Load Point Cloud", "polylines:Export Polylines"],
    ...["export:Export Mesh", "export:Export Section", "export:Export Collision Summary"],
  ];

  beforeEach(() => {
    // Something to change of Box for each of the others.
    tool(BooleanTool).set({ keepOriginals: false });
    tool(BatchBooleanTool).set({ keepInputs: false });
    tool(RepairTool).setWrap({ detail: 16 });
    w.editor.document.setMulti([box.mesh, other.mesh]);
    w.editor.document.pick("a", other.mesh);
    w.editor.document.pick("b", box.mesh);
    w.editor.document.setSelectedFaces(box.id, FACES);
    w.editor.document.setSculptMask({ mesh: box.mesh, vertices: Uint32Array.of(0), slots: 8 });
    w.editor.document.setSymmetry({ mesh: box.mesh, ...PLANE });
    w.editor.document.setSurfaceField({ mode: "thickness" });
    w.editor.document.setMetrology({ pointCloud: createSyntheticSphereCloud(256, 1) });
    // A square with a point more than it needs.
    const rim = makeCurve([0, 0, 0, 5, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0], true)!;
    w.editor.document.resetPolylines([{ ...rim, id: 1, name: "Rim", color: 0xffffff, visible: true }]);
  });

  it("leaves a locked mesh alone, and says why", async () => {
    const left = new Set([...ADD, ...LOOK, ...NEED_MORE]);
    for (const [id, command] of toolCommands()) {
      expect(command.id).toBe(id);
      if (left.delete(id)) {
        continue;
      }
      expect(command.canExecute(), id).toBe(true);
      lock(box);
      expect(command.canExecute(), id).toBe(false);
      await expectHeld(() => command.execute());
      lock(box, false);
    }
    expect([...left]).toEqual([]);
  });

  it.each<[id: string, prepare: () => void]>([
    ["boolean:Boolean", () => tool(BooleanTool).set({ keepOriginals: true })],
    ["batchBoolean:Multi-mesh boolean", () => tool(BatchBooleanTool).set({ keepInputs: true })],
    ...ADD.map((id): [string, () => void] => [id, () => {}]),
  ])("adds something also of a locked mesh: %s", async (id, prepare) => {
    prepare();
    await expectToLeaveBox(ask(toolCommands().get(id)!));
  });

  it.each(LOOK)("looks also at a locked mesh: %s", async (id) => {
    lock(box);
    const { can, run } = ask(toolCommands().get(id)!);
    expect(can()).toBe(true);
    const before = stateOf(w);
    await act(async () => void (await run()));
    await settle();
    expect(stateOf(w)).toEqual(before);
    expect(w.counts()).toEqual(allDone());
    expect(toast()).toBeNull();
  });
});

const LEAVES: Record<string, AskOf> = {
  "Duplicate Mesh": (commands, mesh) => ask(commands.duplicate, mesh),
  "Rename Mesh": (commands, mesh) => ask(commands.rename, "Case", mesh),
  "Change Mesh Color": (commands, mesh) => ask(commands.setColor, 0x123456, mesh),
  "Create Group": (commands, mesh, second) => ask(commands.createGroup, "Pair", [mesh, second]),
  "Unlock Mesh": (commands, mesh) => ask(commands.setLocked, false, [mesh]),
};

describe("a command that leaves a mesh as it is works on a locked one", () => {
  it.each(Object.entries(LEAVES))("%s", (_name, askOf) =>
    expectToLeaveBox(askOf(w.editor.commands, box.mesh, other.mesh)),
  );
});

describe("Remove", () => {
  const remove = (...items: Item[]) => w.editor.commands.remove.execute(items.map((i) => i.mesh));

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

describe("Join", () => {
  it("goes neither into a locked mesh nor out of one", async () => {
    const { join } = tool(RepairTool).commands;
    const run = () => join.execute(other.mesh, 0 as never, 0 as never);
    lock(box);
    await expectHeld(run);
    lock(box, false);
    lock(other);
    await expectHeld(run, '"Other" is locked: unlock it to change it.');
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

  it.each(SAY_SO)("has every button off that the lock would refuse: %s", async (id) => {
    act(() => w.editor.document.setSelectedFaces(box.id, FACES));
    act(() => tool(RepairTool).setWrap({ detail: 16 }));
    lock(box);
    await open(id);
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
    act(() => tool(BooleanTool).set({ keepOriginals: false }));
    expect(note()).toBe("Other");
    expect(isOff("[data-modeling-boolean-run]")).toBe(true);

    act(() => {
      w.editor.document.setMulti([box.mesh, other.mesh]);
      tool(BatchBooleanTool).set({ keepInputs: false });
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

it("a mesh that is locked while a transaction waits for its turn is held by then", async () => {
  let land!: () => void;
  void w.editor.transactions.begin({ label: "Before" })!.commit(new Promise<void>((resolve) => (land = resolve)));
  const waiting = tool(SimplifyTool).commands.subdivide.execute();
  lock(box);
  const before = stateOf(w);
  land();
  expect(await waiting).toBeUndefined();
  await settle();
  expect(stateOf(w)).toEqual(before);
  expect(w.counts()).toEqual(allDone());
  expect(toast()).toBe(BOX_IS_LOCKED);
});
