// @vitest-environment jsdom
// The viewport's own controls, with the engine in a real Worker: what is chosen
// from the context menu says what it did also when it had to wait for the edit
// before it, and the quick bar's Brush is always a brush.
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../../src/editor-core/document/editor-document";
import { MeshEditorWorkspace } from "../../src/editors/mesh/MeshEditor";
import type { EditorContextProps } from "../../src/shell/editors/registry";
import { mountPanel, type Panel, untilDrawn } from "../helpers/one-edit";
import { allDone, createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

vi.mock("../../src/viewport/ui/Viewport", () => ({ Viewport: () => null }));
vi.mock("../../src/features/home/ui/mesh-preview", () => ({ useMeshPreview: () => ({ url: null, empty: false }) }));

let w: WorkerEditor;
let a: Item;
let b: Item;
let workspace: Panel;

beforeEach(async () => {
  w = await createWorkerEditor();
  [a, b] = [w.addCube("A.stl"), w.addCube("B.stl", 1, [4, 0, 0])];
  await act(async () => w.settle());
  const nothing = () => {};
  const files = { loadFiles: nothing, cancelLoad: nothing, loadPhantom: nothing, loadSample: nothing, loadDemo: nothing };
  const context = { editor: w.editor, engine: { scene: w.scene }, loader: {}, files, onOpenHelp: nothing };
  workspace = await mountPanel(w, <MeshEditorWorkspace {...(context as unknown as EditorContextProps)} />);
});

afterEach(async () => {
  await workspace.close();
  w.dispose();
});

/** Right-clicks A: the row `action` of what opens. */
async function rowOf(action: string): Promise<HTMLButtonElement> {
  const ray = () => ({ origin: [0, 0, 5], direction: [0, 0, -1] }) as const;
  await act(async () => {
    w.editor.pointer.dispatchContextMenu({ clientX: 40, clientY: 40, shiftKey: false, ray: ray as never });
  });
  const row = () => document.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
  await untilDrawn(() => expect(row()).not.toBeNull());
  return row()!;
}
/** Right-clicks A, and chooses `action` in what opens. */
async function choose(action: string): Promise<void> {
  const row = await rowOf(action);
  await act(async () => row.click());
}

const toast = () => w.editor.view.getSnapshot().toast?.message ?? null;

describe("the viewport's context menu", () => {
  it.each([
    ["vp-ctx-duplicate", 'Duplicated "A.stl"', "Duplicate Mesh"],
    ["vp-ctx-analyze-group", 'Created analyze group "A ↔ B"', "Create Analyze Group"],
  ])("tells of %s once it is done", async (action, message, row) => {
    act(() => w.editor.document.setMulti(action === "vp-ctx-duplicate" ? [] : [a.mesh, b.mesh]));
    let land = () => {};
    const before = w.editor.edits.begin({ label: "Before" });
    before?.recordEntry({ undo: () => {}, redo: () => {} });
    void before?.commit(new Promise<void>((resolve) => (land = resolve)));
    await choose(action);
    expect(toast()).toBeNull();
    await act(async () => {
      land();
      await w.settle();
    });
    expect(toast()).toBe(message);
    expect(w.counts()).toEqual(allDone("Before", row));
  });

  it("removes a mesh also when another command is asked for while that waits its turn", async () => {
    let land = () => {};
    void w.editor.edits.begin({ label: "Before" })?.commit(new Promise<void>((resolve) => (land = resolve)));
    await choose("vp-ctx-remove");
    const next = w.editor.commands.modeling.subdivide.execute({ mesh: b.mesh });
    await act(async () => {
      land();
      await next;
      await w.settle();
    });
    expect(w.counts()).toEqual(allDone("Remove Mesh", "Subdivide"));
    expect(w.editor.document.getSnapshot().items.map((i) => i.name)).toEqual(["B.stl"]);
    expect(toast()).toBe('Removed "A.stl" (Ctrl+Z to undo)');
  });
});

describe("the viewport's context menu on a locked mesh", () => {
  it("removes those that are not locked, and tells of these only", async () => {
    act(() => {
      w.editor.document.setMulti([a.mesh, b.mesh]);
      w.editor.document.setMeshLocked(b.mesh, true);
    });
    expect((await rowOf("vp-ctx-remove")).textContent).toBe("Remove 1 Mesh");
    await choose("vp-ctx-remove");
    await act(async () => w.settle());
    expect(w.editor.document.getSnapshot().items.map((i) => i.name)).toEqual(["B.stl"]);
    expect(toast()).toBe('Removed "A.stl" (Ctrl+Z to undo)');
  });

  it("offers to unlock it, and nothing that would be refused", async () => {
    act(() => w.editor.document.setMeshLocked(a.mesh, true));
    expect((await rowOf("vp-ctx-mirror")).disabled).toBe(true);
    expect((await rowOf("vp-ctx-remove")).disabled).toBe(true);
    await choose("vp-ctx-lock");
    expect(w.editor.document.itemOf(a.mesh)?.locked).toBe(false);
    expect(toast()).toBe("Unlocked");
  });
});

describe("a right click", () => {
  it("is about the mesh that is seen there, not about hidden ones in front of it or on it", async () => {
    const hidden = [w.addCube("Lid.stl", 1, [0, 0, 2.5]), w.addCube("Twin.stl")];
    act(() => hidden.forEach(({ mesh }) => w.store.setDisplay(mesh, { visible: false })));
    act(() => w.store.setDisplay(a.mesh, { visible: false }));
    act(() => w.store.setDisplay(hidden[1].mesh, { visible: true }));
    await act(async () => w.settle());
    await choose("vp-ctx-duplicate");
    await act(async () => w.settle());
    expect(toast()).toBe('Duplicated "Twin.stl"');
  });
});

describe("the quick bar's Brush", () => {
  const press = () => workspace.click('[data-vqb-action="brush"]');
  const isOn = () => w.editor.toolbox.getSnapshot();

  it("is the brush that was on last, whatever came after it", async () => {
    await press();
    expect(isOn()).toEqual({ tool: "sculpt", subTool: "inflate" });
    act(() => w.editor.openTool("sculpt", "grab"));
    act(() => w.editor.openTool("sculpt", "mask"));
    await press();
    expect(isOn()).toEqual({ tool: "sculpt", subTool: "grab" });
    act(() => w.editor.openTool("sculpt", "mask"));
    act(() => w.editor.closeTool());
    await press();
    expect(isOn()).toEqual({ tool: "sculpt", subTool: "grab" });
    act(() => void w.editor.toolbox.back());
    act(() => w.editor.closeTool());
    await press();
    expect(isOn()).toEqual({ tool: "sculpt", subTool: "grab" });
  });
});
