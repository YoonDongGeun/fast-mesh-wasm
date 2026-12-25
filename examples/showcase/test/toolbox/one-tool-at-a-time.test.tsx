// @vitest-environment jsdom
// One open tool, one way to open it. Whatever was on, what is opened next is on
// alone; and wherever a tool is asked for, its tab and its panel come with it.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useKeyboardShortcuts } from "../../src/app/ux/use-keyboard-shortcuts";
import { type Editor, type ToolViewport, toolViewport } from "../../src/editor-core";
import { EditorProvider } from "../../src/editor-core/react";
import { allTools } from "../../src/editor-core/showcase-tool";
import { TOOL_CATALOG, type ToolId, type ToolTab, toolEntry, toolsOf } from "../../src/editor-core/tool-catalog";
import { keepCurves } from "../../src/features/polylines/ux/polyline-actions";
import { buildCommandPaletteItems } from "../../src/shell/ux/command-registry";
import { createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let w: WorkerEditor;
beforeEach(async () => {
  w = await createWorkerEditor();
  const a = w.addCube("A");
  w.addCube("B", 1, [4, 0, 0]);
  w.editor.select(a.mesh);
  await w.settle();
});
afterEach(() => {
  vi.restoreAllMocks();
  w.dispose();
});

/** Every tool, with none of its sub-tools and with each of them: "sculpt", "sculpt/inflate". */
const PLACES = Object.entries(TOOL_CATALOG).flatMap(([tool, { subTools }]) => [
  tool,
  ...subTools.map((subTool) => `${tool}/${subTool}`),
]);

function open(editor: Editor, place: string): void {
  const [tool, subTool = null] = place.split("/");
  editor.openTool(tool as ToolId, subTool as never);
}

function placeOf({ toolbox }: Editor): string {
  const { tool, subTool } = toolbox.getSnapshot();
  return subTool === null ? String(tool) : `${tool}/${subTool}`;
}

type Flag = keyof ToolViewport;
const PICKS: readonly Flag[] = ["takesClicks", "hidesGizmo", "crosshair"];
/** What is different in the viewport while each is on. A place that is not here leaves it as usual. */
const DIFFERENT: readonly (readonly [readonly Flag[], readonly string[]])[] = [
  [
    [...PICKS, "blocksHandles"],
    TOOL_CATALOG.sculpt.subTools.filter((id) => id !== "mask").map((brush) => `sculpt/${brush}`),
  ],
  [["takesClicks", "hidesGizmo"], ["sculpt/mask"]],
  [
    [...PICKS, "gizmoKeysLeave"],
    [...TOOL_CATALOG.faceSelect.subTools.map((id) => `faceSelect/${id}`), "drain/drainHole", "stamp/placeStamp"],
  ],
  [["takesClicks", "hidesGizmo", "gizmoKeysLeave"], TOOL_CATALOG.deform.subTools.map((id) => `deform/${id}`)],
  [
    PICKS,
    [
      ...["segmentCut/line", "segmentCut/seeds", "align/landmarks", "inspectMetrology/sources", "inspectMetrology/path"],
      ...TOOL_CATALOG.placement.subTools.map((id) => `placement/${id}`),
    ],
  ],
  [
    ["keepsSelection"],
    ["inspect/ruler", "inspect/angle", "inspect/query", "inspectSection/section", "inspectSection/clip"],
  ],
];
const differentAt = (place: string): readonly Flag[] =>
  DIFFERENT.find(([, places]) => places.includes(place))?.[0] ?? [];

describe("whatever was on", () => {
  it("leaves nothing behind when another tool is opened", () => {
    const { editor } = w;
    const attached = new Set<string>();
    const register = editor.pointer.register.bind(editor.pointer);
    vi.spyOn(editor.pointer, "register").mockImplementation((handler, signal) => {
      attached.add(handler.id);
      const off = register(handler, signal);
      return () => {
        attached.delete(handler.id);
        off();
      };
    });
    const now = () => ({
      place: placeOf(editor),
      on: allTools(editor.toolbox).filter((tool) => tool.isOn).map((tool) => tool.id),
      flags: Object.entries(toolViewport(editor.toolbox)).flatMap(([flag, is]) => (is ? [flag] : [])),
      input: [...attached].sort(),
    });
    const alone = new Map(
      PLACES.map((place) => {
        editor.closeTool();
        expect(now()).toEqual({ place: "null", on: [], flags: [], input: [] });
        open(editor, place);
        return [place, now()];
      }),
    );
    for (const [place, is] of alone) {
      expect(is.place).toBe(place);
      expect(new Set(is.flags), place).toEqual(new Set(differentAt(place)));
      // Its own input, and the tool's that all its sub-tools share.
      expect([[], [place], [place.split("/")[0], place], [place.split("/")[0]]], place).toContainEqual(is.input);
    }
    expect([...alone.values()].filter((is) => is.flags.includes("takesClicks") && is.input.length === 0)).toEqual([]);

    const wrong: unknown[] = [];
    for (const before of PLACES) {
      for (const [place, is] of alone) {
        open(editor, before);
        open(editor, place);
        if (JSON.stringify(now()) !== JSON.stringify(is)) {
          wrong.push({ before, place, now: now() });
        }
      }
    }
    expect(wrong).toEqual([]);
  });
});

/** The palette as it is now. */
function palette() {
  const { editor } = w;
  const none = () => {};
  return buildCommandPaletteItems({
    editor,
    items: editor.document.getSnapshot().items,
    selection: editor.selectedMesh,
    canUndo: true,
    canRedo: true,
    ortho: false,
    units: "mm",
    onSelectItem: none,
    onResetView: none,
    onUndo: none,
    onRedo: none,
    onOpenHelp: none,
  });
}

/** Runs an entry with no tool open, the panel hidden and the other editor showing. Returns what is open then. */
function pick(id: string): string {
  const { editor } = w;
  while (editor.toolbox.back());
  editor.view.setActiveEditor("voxel");
  editor.view.setRightVisible(false);
  const entry = palette().find((c) => c.id === id)!;
  expect(entry.disabled ?? false, id).toBe(false);
  entry.run();
  return placeOf(editor);
}

const BRUSHES = ["inflate", "smooth", "flatten", "crease", "grab", "clay", "twist"];
const SHAPES = ["box", "cylinder", "cone", "uvSphere", "icosphere", "torus", "arrow", "prism", "plane"];

/** The entries of tools and actions, by what each opens. */
const ENTRIES: Readonly<Record<string, readonly string[]>> = {
  null: [
    ...["tool:sculpt-disarm", "tool:gizmo-translate", "tool:gizmo-rotate", "tool:gizmo-scale"],
    ...["action:build-plate-toggle", "action:object-info-box", "action:object-info-normals", "action:reset-view"],
    ...["action:toggle-units", "action:undo", "action:redo", "action:help"],
  ],
  // Select
  "faceSelect/lasso": ["tool:select-lasso"],
  "faceSelect/box": ["tool:select-box"],
  "faceSelect/brush": ["tool:select-brush"],
  faceSelect: ["tool:select-criteria"],
  placement: ["placement:origin-center", "placement:origin-bottom", "placement:apply-transform"],
  "placement/layFlat": ["placement:lay-flat"],
  "placement/alignPoints": ["placement:align-points"],
  "placement/datum321": ["placement:datum-321"],
  // Repair
  repair: ["tool:repair-heal", "tool:repair-wrap", "repair:denoise", "repair:delaunayFlips"],
  // Edit
  "segmentCut/line": ["tool:segment-cut"],
  planeCut: ["tool:plane-cut"],
  boolean: ["tool:boolean-csg"],
  offset: ["tool:offset-shell"],
  simplify: ["tool:simplify-mesh"],
  remesh: ["tool:remesh-isotropic"],
  extrude: ["tool:extrude-faces", "tool:extrude-base"],
  polylines: ["panel", "simplify", "resample", "offset", "tube", "extrude", "export-svg", "export-dxf"].map(
    (id) => `polyline:${id}`,
  ),
  // Sculpt
  ...Object.fromEntries(BRUSHES.map((brush) => [`sculpt/${brush}`, [`sculpt:${brush}`]])),
  deform: ["ffd", "arap", "kelvinlet", "xpbd"].map((method) => `tool:deform-${method}`),
  // Align
  align: ["align:multistage-run", "align:symmetry-detect"],
  "align/landmarks": ["align:landmarks-pick"],
  collision: ["tool:collision-clearance", "tool:collision-rules"],
  points: ["tool:points-panel"],
  // Inspect
  inspect: ["tool:inspect-measure"],
  "inspect/ruler": ["tool:inspect-ruler"],
  "inspect/angle": ["tool:inspect-angle"],
  inspectSection: ["polyline:section-keep"],
  "inspectSection/section": ["tool:inspect-section"],
  inspectMaps: ["tool:inspect-maps"],
  inspectMetrology: [
    ...["polyline:inspect-keep-contours", "polyline:path-keep"],
    ...["tool:inspect-primitive-fit", "tool:inspect-contours", "tool:inspect-geodesic"],
  ],
  // Print
  hollow: ["tool:hollow-mesh"],
  lattice: ["tool:print-lattice"],
  "drain/drainHole": ["tool:print-drain-hole"],
  "stamp/placeStamp": ["tool:print-place-stamp", "tool:text-emboss", "tool:text-engrave"],
  buildPlate: ["action:build-plate-arrange", "tool:multi-clone"],
  export: ["action:export-height-map"],
  // Dialogs
  create: ["action:create-primitive", ...SHAPES.map((shape) => `create:${shape}`)],
  text: ["action:create-text"],
  relief: ["action:image-to-relief"],
};
/** In whatever order. */
const sorted = (entries: Readonly<Record<string, readonly string[]>>) =>
  Object.fromEntries(Object.entries(entries).map(([place, ids]) => [place, [...ids].sort()]));

describe("the command palette", () => {
  it("opens the tool of an entry, with its tab and its panel", async () => {
    const { document, runner } = w.editor;
    const curve = { points: [0, 0, 0, 1, 0, 0, 1, 1, 0], closed: true };
    runner.runSync({ label: "Keep" }, () => void keepCurves(document, w.store, [curve], "Cut"));
    const opened: Record<string, string[]> = {};
    for (const { id } of palette().filter((c) => c.category === "Tool" || c.category === "Action")) {
      const place = pick(id);
      (opened[place] ??= []).push(id);
      if (place !== "null") {
        const { activeEditor, activeTab, rightVisible } = w.editor.view.getSnapshot();
        const { tab } = toolEntry(place.split("/")[0] as ToolId);
        const shows = [activeEditor, ...(tab === undefined ? [] : [activeTab, rightVisible])];
        expect(shows, id).toEqual(["mesh", ...(tab === undefined ? [] : [tab, true])]);
      }
      await w.settle();
    }
    expect(sorted(opened)).toEqual(sorted(ENTRIES));
  });
});

describe("a tab", () => {
  const at = () => [w.editor.view.getSnapshot().activeTab, placeOf(w.editor)];

  it("shows its tools, and opens one only in place of another tab's or if it has no other", () => {
    const { editor } = w;
    editor.openTab("edit");
    expect(at()).toEqual(["edit", "null"]);
    editor.openTool("offset");
    editor.openTab("edit");
    expect(at()).toEqual(["edit", "offset"]);
    editor.openTab("print");
    expect(at()).toEqual(["print", toolsOf("print")[0]]);
    editor.closeTool();
    expect(toolsOf("repair")).toHaveLength(1);
    editor.openTab("repair");
    expect(at()).toEqual(["repair", "repair"]);
  });

  it("leaves a dialog open, and brings the mesh editor", () => {
    const { editor } = w;
    editor.openTool("create");
    editor.view.setActiveEditor("voxel");
    editor.openTab("align");
    expect(at()).toEqual(["align", "create"]);
    expect(editor.view.getSnapshot().activeEditor).toBe("mesh");
  });

  it("is the same from the palette", () => {
    for (const tab of ["select", "repair", "edit", "sculpt", "align", "inspect", "print"] satisfies ToolTab[]) {
      w.editor.openTool(tab === "edit" ? "drain" : "planeCut");
      w.editor.openTab(tab);
      const byHand = at();
      w.editor.openTool(tab === "edit" ? "drain" : "planeCut");
      palette().find((c) => c.id === `tab:${tab}`)!.run();
      expect(at()).toEqual(byHand);
    }
  });
});

describe("the gizmo's modes", () => {
  const gizmo = () => w.editor.view.getSnapshot().gizmoMode;

  it("take the gizmo back from a sub-tool that hides it", () => {
    const { editor } = w;
    for (const place of PLACES) {
      open(editor, place);
      editor.showGizmo("rotate");
      expect(placeOf(editor)).toBe(differentAt(place).includes("hidesGizmo") ? place.split("/")[0] : place);
      expect(gizmo()).toBe("rotate");
      editor.view.setGizmoMode("translate");
    }
  });

  it("do so by a key only where that is said", () => {
    const { editor } = w;
    for (const place of PLACES) {
      open(editor, place);
      editor.showGizmo("scale", "key");
      expect(placeOf(editor)).toBe(differentAt(place).includes("gizmoKeysLeave") ? place.split("/")[0] : place);
      expect(gizmo()).toBe("scale");
      editor.view.setGizmoMode("translate");
    }
  });
});

describe("Escape", () => {
  function Keys() {
    const none = () => {};
    useKeyboardShortcuts({
      selection: null,
      undo: none,
      redo: none,
      focusOn: none,
      helpOpen: false,
      setHelpOpen: none,
      tourStep: null,
      endTour: none,
    });
    return null;
  }

  it("turns the sub-tool off, then closes the tool, then lets go of the selection", async () => {
    const { editor } = w;
    const root = createRoot(document.createElement("div"));
    await act(async () =>
      root.render(
        <EditorProvider editor={editor}>
          <Keys />
        </EditorProvider>,
      ),
    );
    const escape = () => act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    await act(async () => editor.openTool("sculpt", "inflate"));
    await escape();
    expect(placeOf(editor)).toBe("sculpt");
    await escape();
    expect(placeOf(editor)).toBe("null");
    expect(editor.selectedMesh).not.toBeNull();
    await escape();
    expect(editor.selectedMesh).toBeNull();
    await act(async () => root.unmount());
  });
});
