// @vitest-environment jsdom
// Create, Text and Image to Relief are tools: one thing is on at a time, so
// opening one turns the brush off and closes the panel, and there is no code
// that closes the others.
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openToolWith } from "../../src/editor-core";
import { isPanelTool, TOOL_CATALOG, type ToolId } from "../../src/editor-core/tool-catalog";
import { featureChunks } from "../../src/app/ux/feature-chunks";
import { addTool } from "../../src/app/ux/feature-tools";
import { CreatePrimitiveDialog } from "../../src/app/ui/feature-parts";
import { CreateTool } from "../../src/features/home/tools/create-tool";
import { ReliefTool } from "../../src/features/mesh-edit/tools/relief-tool";
import { TextTool } from "../../src/features/mesh-edit/tools/text-tool";
import { useReliefDrop } from "../../src/features/mesh-edit/ux/use-relief-drop";
import { createTestEditor, renderWithEditor, type TestEditorHarness } from "../helpers/editor-harness";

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
    expect(editor.toolbox.get(ReliefTool)!.getSnapshot()).toEqual({ files: null, preview: null });
  });

  it("keep the text of the Surface Stamp through opening and closing", () => {
    const { editor } = h;
    const text = () => editor.toolState.getSnapshot().wave6.printPrep.placeParams.text.text;
    editor.openTool("stamp");
    editor.toolState.updateWave6(({ printPrep: p, ...rest }) => ({
      ...rest,
      printPrep: { ...p, placeParams: { ...p.placeParams, text: { ...p.placeParams.text, text: "No. 7" } } },
    }));
    editor.openTool("text");
    editor.closeTool();
    editor.openTool("stamp");
    expect(text()).toBe("No. 7");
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
