// @vitest-environment jsdom
// The info box at the foot of the left panel (#257), with the engine in a real
// Worker: the numbers of the selected mesh once it is unfolded, and until then
// nothing is read of any mesh.
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { featureChunks } from "../src/app/ux/feature-chunks";
import type { Item } from "../src/editor-core/document/types";
import { SceneTreePanel } from "../src/editors/mesh/SceneTreePanel";
import { objectInfoProbe } from "../src/features/inspect/ux/use-object-info";
import { SimplifyTool } from "../src/features/mesh-edit/tools/simplify-tool";
import { buildCommandPaletteItems } from "../src/shell/ux/command-registry";
import { mountPanel, type Panel, untilDrawn } from "./helpers/one-transaction";
import { createWorkerEditor, type WorkerEditor } from "./helpers/worker-editor";

vi.mock("../src/features/home/ui/mesh-preview", () => ({ useMeshPreview: () => ({ url: null, empty: false }) }));

let w: WorkerEditor;
let small: Item;
let panel: Panel;

beforeEach(async () => {
  w = await createWorkerEditor();
  const large = w.addCube("Large", 2);
  small = w.addCube("Small", 1, [9, 0, 0]);
  w.store.select(large.mesh);
  await w.settle();
  await featureChunks.inspect.load();
  const none = () => {};
  const on = { onLoad: none, onCancelLoad: none, onLoadPhantom: none, onLoadSample: none, onLoadDemo: none };
  panel = await mountPanel(w, <SceneTreePanel {...on} onFocus={none} />);
});

afterEach(async () => {
  await panel.close();
  w.dispose();
});

const TOGGLE = '[data-action="object-info-toggle"]';
const isOpen = () => panel.button(TOGGLE)!.getAttribute("aria-expanded") === "true";
const shown = (key: string) => panel.host.querySelector(`[data-info="${key}"]`)?.textContent ?? null;

it("is folded at first, below the list, and reads nothing of the selected mesh", async () => {
  const { topologyBuilds } = objectInfoProbe;
  await act(async () => w.store.select(small.mesh));
  await act(async () => w.settle());
  expect(isOpen()).toBe(false);
  expect(shown("triangles")).toBeNull();
  expect(objectInfoProbe.topologyBuilds).toBe(topologyBuilds);

  const box = panel.host.querySelector('[data-panel="object-info"]')!;
  expect(box.previousElementSibling?.matches(".scene-tree-scroll")).toBe(true);
  expect(box.nextElementSibling?.matches(".scene-tree-footer")).toBe(true);
});

it("unfolds to the numbers of the mesh that is selected, and folds again", async () => {
  await panel.click(TOGGLE);
  expect(isOpen()).toBe(true);
  await untilDrawn(() => expect([shown("triangles"), shown("area"), shown("volume")]).toEqual(["12", "96 mm²", "64 mm³"]));
  await act(async () => w.store.select(small.mesh));
  await untilDrawn(() => expect([shown("size"), shown("volume")]).toEqual(["2 × 2 × 2 mm", "8 mm³"]));
  await act(async () => w.store.select(null));
  expect(panel.host.textContent).toContain("Select a mesh to see its numbers.");
  await panel.click(TOGGLE);
  expect(isOpen()).toBe(false);
  expect(panel.host.textContent).not.toContain("Select a mesh to see its numbers.");
});

it("has as many triangles as the line under it, after an edit too", async () => {
  const line = () => panel.host.querySelector(".scene-footer-meta")!.textContent;
  await panel.click(TOGGLE);
  await act(async () => void (await w.editor.toolbox.get(SimplifyTool)!.commands.subdivide.execute()));
  await untilDrawn(() => expect(shown("triangles")).toBe("48"));
  expect(line()).toContain("48 tris");
  await act(async () => w.store.select(small.mesh));
  expect(line()).toContain("12 tris");
});

it("unfolds when the command search turns the bounding box on", async () => {
  const none = () => {};
  const { editor } = w;
  const commands = buildCommandPaletteItems({
    editor,
    items: editor.document.getSnapshot().items,
    selection: editor.selectedMesh,
    canUndo: false,
    canRedo: false,
    ortho: false,
    units: "mm",
    onSelectItem: none,
    onResetView: none,
    onUndo: none,
    onRedo: none,
    onOpenHelp: none,
  });
  await act(async () => commands.find((c) => c.id === "action:object-info-box")!.run());
  expect(isOpen()).toBe(true);
  expect(panel.host.querySelector("[data-object-info-box]")!.matches(":checked")).toBe(true);
});
