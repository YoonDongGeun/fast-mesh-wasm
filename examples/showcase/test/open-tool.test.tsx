// @vitest-environment jsdom
// One way to open a tool: it brings its tab and its panel, wherever it is asked for.
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Editor, EditorTool, toolHint, type ToolViewport, toolViewport } from "../src/editor-core";
import {
  useEditor,
  useStoreSlice,
  useTool,
  useToolHint,
  useToolPanel,
  useToolViewport,
  useView,
} from "../src/editor-core/react";
import { createTestEditor, renderWithEditor } from "./helpers/editor-harness";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class Card extends EditorTool {
  constructor(
    editor: Editor,
    readonly id: string,
    override readonly viewport: Partial<ToolViewport>,
    readonly text: string | null,
  ) {
    super(editor, {});
  }
  override hint(coarse: boolean): string | null {
    return this.text === null ? null : `${coarse ? "Tap" : "Click"} ${this.text}`;
  }
}

class FaceSelect extends Card {
  override readonly subTools: readonly EditorTool[];
  constructor(editor: Editor) {
    super(editor, "faceSelect", { crosshair: true, keepsSelection: true }, null);
    this.subTools = [
      new Card(editor, "box", { takesClicks: true, hidesGizmo: true, gizmoKeysLeave: true }, "two corners"),
      new Card(editor, "crease", { takesClicks: true, crosshair: false }, null),
    ];
  }
}

const USUAL: ToolViewport = {
  takesClicks: false,
  hidesGizmo: false,
  crosshair: false,
  keepsSelection: false,
  blocksHandles: false,
  gizmoKeysLeave: false,
};

describe("Editor.openTool", () => {
  it("shows the mesh editor, the tool's tab and its panel", () => {
    const { editor, view, dispose } = createTestEditor();
    view.setActiveEditor("voxel");
    view.setRightVisible(false);
    const heard = vi.fn();
    view.subscribe(heard);

    editor.openTool("hollow");
    expect(view.getSnapshot()).toMatchObject({ activeEditor: "mesh", activeTab: "print", rightVisible: true });
    expect(editor.toolbox.getSnapshot()).toEqual({ tool: "hollow", subTool: null });
    expect(heard).toHaveBeenCalledTimes(1);

    editor.openTool("hollow");
    expect(heard).toHaveBeenCalledTimes(1);
    dispose();
  });

  it("leaves the tab and the panel alone for a dialog", () => {
    const { editor, view, dispose } = createTestEditor();
    view.setActiveTab("repair");
    view.setRightVisible(false);
    editor.openTool("create");
    expect(view.getSnapshot()).toMatchObject({ activeTab: "repair", rightVisible: false });
    expect(editor.toolbox.getSnapshot().tool).toBe("create");
    dispose();
  });

  it("closes a tool by its own button only while its panel can be seen", () => {
    const { editor, view, dispose } = createTestEditor();
    editor.toggleTool("boolean");
    expect(editor.toolbox.getSnapshot().tool).toBe("boolean");
    view.setRightVisible(false);
    editor.toggleTool("boolean");
    expect(editor.toolbox.getSnapshot().tool).toBe("boolean");
    expect(view.getSnapshot().rightVisible).toBe(true);
    editor.toggleTool("boolean");
    expect(editor.toolbox.getSnapshot().tool).toBeNull();

    view.setRightVisible(false);
    editor.toggleTool("create");
    editor.toggleTool("create");
    expect(editor.toolbox.getSnapshot().tool).toBeNull();
    dispose();
  });

  it("draws the page once, with the tool and its tab", async () => {
    const seen: string[] = [];
    let editor!: Editor;
    function Strip(props: { editor: Editor }) {
      const tab = useView((s) => s.activeTab);
      const tool = useStoreSlice(props.editor.toolbox, (s) => s.tool);
      seen.push(`${tab}/${tool}`);
      return null;
    }
    const harness = createTestEditor();
    editor = harness.editor;
    const page = await renderWithEditor(<Strip editor={editor} />, { store: harness.store, view: harness.view });
    seen.length = 0;
    await act(async () => editor.openTool("export"));
    expect(seen).toEqual(["print/export"]);
    await page.unmount();
    harness.dispose();
  });
});

describe("the tool that is on", () => {
  it("says how the viewport differs, its sub-tool having the last word", () => {
    const { editor, dispose } = createTestEditor({ tools: [FaceSelect] });
    expect(toolViewport(editor.toolbox)).toEqual(USUAL);
    editor.openTool("faceSelect", null);
    expect(toolViewport(editor.toolbox)).toEqual({ ...USUAL, crosshair: true, keepsSelection: true });
    editor.openTool("faceSelect", "crease");
    expect(toolViewport(editor.toolbox)).toEqual({ ...USUAL, takesClicks: true, keepsSelection: true });
    dispose();
  });

  it("says what the pointer does, or leaves it to the catalog", () => {
    const { editor, dispose } = createTestEditor({ tools: [FaceSelect] });
    expect(toolHint(editor.toolbox, false)).toBeNull();
    editor.openTool("faceSelect", "box");
    expect(toolHint(editor.toolbox, false)).toBe("Click two corners");
    expect(toolHint(editor.toolbox, true)).toBe("Tap two corners");
    editor.openTool("faceSelect", "crease");
    expect(toolHint(editor.toolbox, false)).toContain("Pick a selection card");
    editor.openTool("offset");
    expect(toolHint(editor.toolbox, false)).toBeNull();
    dispose();
  });

  it("loses its sub-tool to the gizmo only if that is in the gizmo's way", () => {
    const { editor, view, dispose } = createTestEditor({ tools: [FaceSelect] });
    editor.openTool("faceSelect", "crease");
    editor.showGizmo("rotate");
    expect(editor.toolbox.getSnapshot().subTool).toBe("crease");
    editor.openTool("faceSelect", "box");
    editor.showGizmo("scale", "key");
    expect(editor.toolbox.getSnapshot()).toEqual({ tool: "faceSelect", subTool: null });
    editor.showGizmo("scale");
    expect(editor.toolbox.getSnapshot().tool).toBe("faceSelect");
    expect(view.getSnapshot().gizmoMode).toBe("scale");
    dispose();
  });
});

/** Picks two points, and says how many are missing. */
class Pick extends EditorTool<{ readonly left: number }> {
  readonly id = "segmentCut";
  override readonly viewport = { takesClicks: true };
  constructor(editor: Editor) {
    super(editor, { left: 2 });
  }
  override hint(): string {
    return `${this.getSnapshot().left} to go`;
  }
  picked(): void {
    this.patch({ left: this.getSnapshot().left - 1 });
  }
}

describe("useToolViewport and useToolHint", () => {
  it("follow the tool that is on, and what it says as its state changes", async () => {
    let seen: { viewport: ToolViewport; hint: string | null } | null = null;
    function Page() {
      seen = { viewport: useToolViewport(), hint: useToolHint(false) };
      return null;
    }
    const page = await renderWithEditor(<Page />, { tools: [FaceSelect, Pick] });
    const { editor } = page;
    expect(seen).toEqual({ viewport: USUAL, hint: null });
    await act(async () => editor.openTool("segmentCut"));
    expect(seen).toEqual({ viewport: { ...USUAL, takesClicks: true }, hint: "2 to go" });
    const pick = editor.toolbox.get(Pick)!;
    await act(async () => pick.picked());
    expect(seen).toMatchObject({ hint: "1 to go" });
    await act(async () => editor.openTool("faceSelect", "box"));
    expect(seen).toMatchObject({ viewport: { hidesGizmo: true }, hint: "Click two corners" });
    await act(async () => pick.picked());
    expect(seen).toMatchObject({ hint: "Click two corners" });
    await act(async () => editor.closeTool());
    expect(seen).toEqual({ viewport: USUAL, hint: null });
    await page.unmount();
  });
});

describe("useToolPanel", () => {
  it("draws the panel again also when there is something else to work on, or a command runs", async () => {
    function Panel() {
      const { left } = useToolPanel(useTool(Pick));
      const { document, runner, selectedMesh } = useEditor();
      const { multi } = document.getSnapshot();
      return `${left} left, ${multi.length} picked, ${selectedMesh === null ? "none" : "one"} selected, ${runner.busy ? "busy" : "idle"}`;
    }
    const page = await renderWithEditor(<Panel />, { tools: [Pick] });
    const { editor, store, container } = page;
    const shown = async (change: () => unknown) => {
      await act(async () => void change());
      return container.textContent;
    };
    expect(await shown(() => editor.toolbox.get(Pick)!.picked())).toBe("1 left, 0 picked, none selected, idle");
    const box = editor.document.addMesh(store, {
      name: "Box",
      positions: new Float64Array(9),
      indices: Uint32Array.of(0, 1, 2),
      center: [0, 0, 0],
      radius: 1,
      volumeId: null,
      preset: null,
    });
    expect(await shown(() => editor.document.setMulti([box.mesh]))).toBe("1 left, 1 picked, none selected, idle");
    expect(await shown(() => store.select(box.mesh))).toBe("1 left, 1 picked, one selected, idle");
    let end!: () => void;
    const run = () => editor.runner.run({ label: "Wait", recordHistory: false }, () => new Promise<void>((done) => (end = done)));
    expect(await shown(run)).toBe("1 left, 1 picked, one selected, busy");
    expect(await shown(() => end())).toBe("1 left, 1 picked, one selected, idle");
    await page.unmount();
  });
});

describe("useTool", () => {
  afterEach(() => vi.restoreAllMocks());

  it("finds the tool of a panel", async () => {
    let found: EditorTool | null = null;
    function Panel() {
      found = useTool(FaceSelect);
      return null;
    }
    const page = await renderWithEditor(<Panel />, { tools: [FaceSelect] });
    expect(found).toBe(page.editor.toolbox.get(FaceSelect));
    await page.unmount();
  });

  it("says which tool is missing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    function Panel() {
      useTool(FaceSelect);
      return null;
    }
    await expect(renderWithEditor(<Panel />, { tools: [] })).rejects.toThrow("the tool of FaceSelect is not");
  });
});
