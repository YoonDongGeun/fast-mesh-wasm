// @vitest-environment jsdom
// Create, Text and Image to Relief are tools: one thing is on at a time, so
// opening one turns the brush off and closes the panel, and there is no code
// that closes the others. Each adds a mesh, by a command of its own.
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openToolWith } from "../../src/editor-core";
import { isPanelTool, TOOL_CATALOG, type ToolId } from "../../src/editor-core/tool-catalog";
import { featureChunks } from "../../src/app/ux/feature-chunks";
import { addTool } from "../../src/app/ux/feature-tools";
import { CreatePrimitiveDialog } from "../../src/app/ui/feature-parts";
import { CreateTool } from "../../src/features/home/tools/create-tool";
import { ReliefTool } from "../../src/features/mesh-edit/tools/relief-tool";
import { StampTool } from "../../src/features/mesh-edit/tools/stamp-tool";
import { TextTool } from "../../src/features/mesh-edit/tools/text-tool";
import { useReliefDrop } from "../../src/features/mesh-edit/ux/use-relief-drop";
import { DEFAULT_TEXT_PARAMS } from "../../src/features/mesh-edit/ux/text-params";
import { createTestEditor, renderWithEditor, type TestEditorHarness } from "../helpers/editor-harness";
import { allDone, createWorkerEditor, cube, type WorkerEditor } from "../helpers/worker-editor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mesh = { positions: Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0), indices: Uint32Array.of(0, 1, 2) };
const at: [number, number, number] = [0, 0, 0];
const placed = { mesh: mesh as never, centre: at, rotationDeg: at };

const DIALOGS = (Object.keys(TOOL_CATALOG) as ToolId[]).filter((tool) => !isPanelTool(tool));

describe("the dialogs", () => {
  let h: TestEditorHarness;
  beforeEach(() => {
    h = createTestEditor();
  });
  afterEach(() => h.dispose());

  const open = () => h.editor.toolbox.getSnapshot();

  it("are three", () => expect(DIALOGS).toEqual(["create", "text", "relief"]));

  it.each(DIALOGS)("%s takes the place of the tool that is on, and Escape closes it", (dialog) => {
    h.editor.openTool("sculpt", "inflate");
    h.editor.openTool(dialog);
    expect(open()).toEqual({ tool: dialog, subTool: null });
    expect(h.editor.toolbox.back()).toBe(true);
    expect(open()).toEqual({ tool: null, subTool: null });
  });

  it("take their preview out of the viewport when another tool is opened", () => {
    const { editor } = h;
    editor.openTool("create");
    editor.toolbox.get(CreateTool)!.setPreview(placed);
    editor.openTool("text");
    editor.toolbox.get(TextTool)!.setPreview(placed);
    expect(editor.toolbox.get(CreateTool)!.getSnapshot().preview).toBeNull();
    openToolWith<ReliefTool>(editor, "relief", (tool) => tool.take({ image: {} as File, json: null }));
    editor.toolbox.get(ReliefTool)!.setPreview(placed);
    expect(editor.toolbox.get(TextTool)!.getSnapshot().preview).toBeNull();
    editor.openTool("offset");
    expect(editor.toolbox.get(ReliefTool)!.getSnapshot()).toEqual({ files: null, preview: null, report: null });
  });

  it("keep the text of the Surface Stamp through opening and closing", () => {
    const { editor } = h;
    const stamp = editor.toolbox.get(StampTool)!;
    editor.openTool("stamp");
    stamp.setText({ text: "No. 7" });
    editor.openTool("text");
    editor.closeTool();
    editor.openTool("stamp");
    expect(stamp.getSnapshot().text.text).toBe("No. 7");
  });
});

describe("opening a tool with something to start with", () => {
  const kind = (h: TestEditorHarness) => h.editor.toolbox.get(CreateTool)!.getSnapshot().kind;
  const torus = (h: TestEditorHarness) =>
    openToolWith<CreateTool>(h.editor, "create", (tool) => tool.startWith("torus"));

  it("starts afresh on it, also while the dialog is open", () => {
    const h = createTestEditor();
    h.editor.openTool("create");
    const { session } = h.editor.toolbox.get(CreateTool)!.getSnapshot();
    torus(h);
    expect(h.editor.toolbox.get(CreateTool)!.getSnapshot()).toMatchObject({ kind: "torus", session: session + 1 });
    h.dispose();
  });

  it("waits for the tool's code", () => {
    const h = createTestEditor({ tools: [] });
    torus(h);
    expect(h.editor.toolbox.getSnapshot().tool).toBe("create");
    addTool(h.editor, CreateTool);
    expect(kind(h)).toBe("torus");
    h.dispose();
  });

  it("forgets it when the dialog was closed before its code came", () => {
    const h = createTestEditor({ tools: [] });
    torus(h);
    h.editor.closeTool();
    h.editor.openTool("offset");
    addTool(h.editor, CreateTool);
    expect(kind(h)).toBe("box");
    h.editor.openTool("create");
    expect(kind(h)).toBe("box");
    h.dispose();
  });

  it("hands a dropped image to the relief dialog that is open, and the rest to the loader", async () => {
    const load = vi.fn();
    let drop: (files: Iterable<File>) => void = () => {};
    const h = createTestEditor();
    function Page() {
      drop = useReliefDrop(h.editor, load);
      return null;
    }
    const page = await renderWithEditor(<Page />, { store: h.store, view: h.view });
    const [first, second, stl] = ["a.png", "b.png", "c.stl"].map((name) => new File(["x"], name));
    await act(async () => drop([first, stl]));
    expect(h.editor.toolbox.get(ReliefTool)!.getSnapshot().files?.image).toBe(first);
    await act(async () => drop([second]));
    expect(h.editor.toolbox.get(ReliefTool)!.getSnapshot().files?.image).toBe(second);
    expect(load.mock.calls).toEqual([[[stl]]]);
    await page.unmount();
    h.dispose();
  });
});

describe("what a dialog adds", () => {
  let w: WorkerEditor;
  beforeEach(async () => {
    w = await createWorkerEditor();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    w.dispose();
  });

  const place = { name: "Part", centre: at, rotationDeg: at };
  /** A font whose one letter is a bar. */
  const bars = {
    glyphs: { I: { ha: 400, o: "m 100 0 l 100 700 l 300 700 l 300 0" } },
    resolution: 1000,
    ascender: 700,
    descender: -200,
  };
  const field = { heights: new Float32Array(9).fill(1), width: 3, height: 3, pixelSize: 1, base: 1 };
  const placement = { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0] } as never;
  const write = (text: string) =>
    w.editor.toolbox
      .get(TextTool)!
      .commands.create.execute({ font: bars, text: { ...DEFAULT_TEXT_PARAMS, text }, place });
  const add = {
    create: () => w.editor.toolbox.get(CreateTool)!.commands.create.execute({ shape: { kind: "box" }, place }),
    text: () => write("II"),
    relief: () =>
      w.editor.toolbox
        .get(ReliefTool)!
        .commands.create.execute({ name: "Part", field: Promise.resolve(field), placement }),
  };
  const names = () => w.editor.document.getSnapshot().items.map((i) => i.name);

  it.each(DIALOGS)("%s adds a mesh of that name, as one step, whatever is locked", async (dialog) => {
    w.editor.document.setMeshLocked(w.addCube("Box").mesh, true);
    await w.settle();
    expect(await add[dialog as keyof typeof add]()).toBeDefined();
    await w.settle();
    expect(names()).toEqual(["Box", "Part"]);
    expect(w.counts()).toEqual(allDone("Add Mesh"));
    expect(w.editor.view.getSnapshot().historyStack.steps[0].detail).toBe("Part");
  });

  it.each(DIALOGS)("%s says why it could not, until the dialog opens again", async (dialog) => {
    const fail = () => {
      throw new Error("no room");
    };
    vi.spyOn(w.store, "addMesh").mockImplementation(fail);
    vi.spyOn(w.scene, "addHeightfield").mockImplementation(fail);
    expect(await add[dialog as keyof typeof add]()).toBeUndefined();
    await w.settle();
    expect([names(), w.counts()]).toEqual([[], allDone()]);
    const report = () => w.editor.toolbox.list().find((tool) => tool.id === dialog)!.getSnapshot().report;
    expect(report()).toMatchObject({ text: "no room", error: true });
    w.editor.openTool(dialog);
    expect(report()).toBeNull();
  });

  it("takes the shape as the preview has it, if that is up to date", async () => {
    const { positions, indices } = cube(3);
    const built = { positions: Float32Array.from(positions), indices } as never;
    const item = await w.editor.toolbox
      .get(CreateTool)!
      .commands.create.execute({ shape: { kind: "torus" }, place, built });
    expect(item?.triangles).toBe(12);
  });

  it("has nothing to add for a text that has none of the font's letters", async () => {
    expect(await write("x")).toBeUndefined();
    await w.settle();
    expect(w.counts()).toEqual(allDone());
    expect(w.editor.toolbox.get(TextTool)!.getSnapshot().report?.text).toBe("The text has no letters to build.");
  });
});

describe("a dialog of the page", () => {
  it("is on the page only while its tool is open, its code arriving meanwhile", async () => {
    const { container, editor, unmount } = await renderWithEditor(<CreatePrimitiveDialog />);
    const load = vi.spyOn(featureChunks.home, "load").mockResolvedValue(undefined as never);
    expect(container.innerHTML).toBe("");
    await act(async () => editor.openTool("create"));
    const dialog = container.querySelector<HTMLElement>('[data-lazy-dialog="home"]')!;
    expect(dialog.textContent).toContain("Loading");
    expect(load).toHaveBeenCalled();
    await act(async () => dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(container.innerHTML).toBe("");
    expect(editor.toolbox.getSnapshot().tool).toBeNull();
    load.mockRestore();
    await unmount();
  });
});
