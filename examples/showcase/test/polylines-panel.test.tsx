// @vitest-environment jsdom
// The polyline wiring (#268), on the real engine: the Inspect panels' three
// Keep buttons, the rows in the list, the polyline panel's tools with
// their units and reports, the palette entries, and what the viewport layer
// draws (and that rays pass through it).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SceneProvider } from "fast-mesh-wasm/react";
import { createSceneStore, type SceneStore } from "fast-mesh-wasm/store";
import { act, createElement, Fragment, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import * as THREE from "three";
import type { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { init, Scene } from "../../../packages/fast-mesh-wasm/dist/web.js";
import type { Engine } from "../src/app/App";
import { MeshTopTools, MeshToolStrip } from "../src/editors/mesh/MeshToolStrip";
import type { ToolId } from "../src/editor-core/tool-catalog";
import { InspectMetrologyTool } from "../src/features/inspect/tools/inspect-metrology-tool";
import { MetrologyPanel } from "../src/features/inspect/ui/MetrologyPanel";
import { SectionPanel } from "../src/features/inspect/ui/SectionPanel";
import { PolylineLines } from "../src/features/polylines/ui/PolylineLayer";
import { PolylineList } from "../src/features/polylines/ui/PolylineList";
import { PolylinePanel } from "../src/features/polylines/ui/PolylinePanel";
import { keepCurves } from "../src/features/polylines/ux/polyline-actions";
import { curveLength } from "../src/features/polylines/ux/polyline";
import { blobbySphere } from "../src/io/demo";
import type { Loader } from "../src/io/loader";
import { formatLength } from "../src/shared/ux/units";
import type { EditorFileActions } from "../src/shell/editors/registry";
import { buildCommandPaletteItems } from "../src/shell/ux/command-registry";
import { EditorProvider } from "../src/editor-core/react";
import { createTestEditor } from "./helpers/editor-harness";
import { tap } from "./helpers/pointer";
import { WhileOpen } from "./helpers/tools";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The rows' pictures draw on a canvas, which jsdom has not.
vi.mock("../src/features/home/ui/mesh-preview", () => ({ useMeshPreview: () => ({ url: null, empty: false }) }));

beforeAll(() =>
  init(readFileSync(resolve(__dirname, "../../../packages/fast-mesh-wasm/dist/wasm/fast_mesh_wasm_bg.wasm"))),
);

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) {
    await c();
  }
  vi.restoreAllMocks();
});

const SQUARE = { points: [0, 0, 0, 25.4, 0, 0, 25.4, 25.4, 0, 0, 25.4, 0], closed: true };
const LINE = { points: [0, 0, 0, 50.8, 0, 0], closed: false };

/** Every panel shows, or, as in the page, the one whose tool is open. */
async function mount(panels: "all" | "open" = "all") {
  const scene = new Scene();
  const store = createSceneStore(scene);
  const { editor } = createTestEditor({ store, followStore: false });
  editor.document.follow(store);
  const d = blobbySphere([0, 0, 0], 1, 48, 32, 0);
  const item = editor.document.addMesh(store, { name: "Ball", ...d, center: [0, 0, 0], radius: 1, volumeId: null, preset: null });
  store.select(item.mesh);
  store.commitFrame();
  scene.clearHistory();
  const focused: { center: readonly number[]; radius: number }[] = [];
  const container = document.createElement("div");
  document.body.appendChild(container);
  let root: Root;
  const panel = (tool: ToolId, node: ReactNode) =>
    panels === "all" ? createElement(Fragment, null, node) : createElement(WhileOpen, { tool }, node);
  const nothing = () => {};
  const engine: Engine = { mode: "local", scene, threads: () => 1, isolated: false };
  const loader = {} as Loader;
  const files: EditorFileActions = {
    loadFiles: nothing,
    cancelLoad: nothing,
    loadPhantom: nothing,
    loadSample: nothing,
    loadDemo: nothing,
  };
  await act(async () => {
    root = createRoot(container);
    root.render(
      createElement(
        SceneProvider,
        { store },
        createElement(
          EditorProvider,
          { editor },
          createElement(MeshTopTools, { editor, engine, loader, files, onOpenHelp: nothing }),
          createElement(MeshToolStrip, {}),
          createElement(PolylineList, { onFocusBox: (box) => void focused.push(box) }),
          panel("inspectSection", createElement(SectionPanel, { scene: scene as never })),
          panel("inspectMetrology", createElement(MetrologyPanel)),
          panel("polylines", createElement(PolylinePanel)),
        ),
      ),
    );
  });
  cleanups.push(async () => {
    await act(async () => root.unmount());
    container.remove();
    editor.dispose();
    store.dispose();
    scene.free();
  });
  return { editor, store, scene, container, item, focused };
}

const q = <T extends Element = HTMLElement>(root: ParentNode, sel: string): T => {
  const el = root.querySelector<T>(sel);
  if (el === null) {
    throw new Error(`missing ${sel}`);
  }
  return el;
};

async function click(el: Element, shiftKey = false): Promise<void> {
  await act(async () => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey }));
    await new Promise((r) => setTimeout(r, 0));
  });
}

/** Types `value` into a controlled input or select, as a user would. */
async function type(el: HTMLInputElement | HTMLSelectElement, value: string): Promise<void> {
  await act(async () => {
    const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
  });
}

const polylineAction = (root: ParentNode, name: string) => q<HTMLButtonElement>(root, `[data-polyline-action="${name}"]`);
/** What the polyline tool said last. */
const report = (root: ParentNode) =>
  (root.querySelector("[data-panel=polylines]") ?? root).querySelector("[data-tool-report]")?.textContent ?? null;
const undo = (store: SceneStore) => act(async () => store.undo());

describe("keeping from the Inspect panels", () => {
  it("keeps section contours, the section plane's contours and a surface path", async () => {
    const { editor, store, container } = await mount();
    expect(container.querySelector("[data-polyline-list]")).toBeNull();
    expect(container.querySelector("[data-panel=polylines]")!.textContent).toContain("Keep section contours");

    // Section contours: a stack of two.
    await type(q<HTMLInputElement>(container, "[data-inspect-contour-count]"), "2");
    await type(q<HTMLInputElement>(container, "[data-inspect-contour-step]"), "0.3");
    await click(q(container, '[data-action="inspect-slice-contours"]'));
    await click(q(container, '[data-action="inspect-keep-contours"]'));
    expect(editor.document.getSnapshot().polylines.map((p) => p.name)).toEqual(["Ball contour 1", "Ball contour 2"]);
    const said = (label: string) => q(container, `[data-tool-report="${label}"]`).textContent;
    expect(said("Keep Contours")).toContain("Kept 2 polylines");
    expect(container.querySelectorAll("[data-polyline]")).toHaveLength(2);
    // Clearing the tool's slices leaves what was kept.
    await click(q(container, '[data-action="inspect-contours-clear"]'));
    expect(editor.document.getSnapshot().polylines).toHaveLength(2);

    // The section plane.
    await act(async () => editor.openTool("inspectSection", "section"));
    await click(q(container, '[data-action="section-enable"]'));
    await act(async () => void store.commitFrame());
    await click(q(container, '[data-action="section-keep"]'));
    expect(said("Keep Section")).toBe('Keep Section: Kept as "Section".');
    await click(q(container, '[data-action="section-disable"]'));
    expect(editor.document.getSnapshot().polylines.map((p) => p.name)).toContain("Section");

    // A surface path, once it has a leg.
    const keep = () => q<HTMLButtonElement>(container, '[data-action="path-keep"]');
    expect(keep().disabled).toBe(true);
    await click(q(container, '[data-action="path-pick"]'));
    const drawn = () => editor.toolbox.get(InspectMetrologyTool)!.path.getSnapshot().path;
    await act(async () => {
      for (const eye of [[1, 2, 0.5], [-1, 1.4, 0.8], [0.25, 1.5, -2]] as const) {
        expect(tap(editor, eye, [0, 0, 0])).toBe(true);
      }
      await vi.waitFor(() => expect(drawn()?.points).toHaveLength(3));
    });
    expect(keep().disabled).toBe(false);
    await click(keep());
    expect(said("Keep Path")).toBe('Keep Path: Kept as "Ball path".');
    const path = editor.document.getSnapshot().polylines.find((p) => p.name === "Ball path")!;
    expect(path.closed).toBe(false);
    await click(q(container, '[data-action="path-close"]'));
    await act(() => vi.waitFor(() => expect(drawn()?.closed).toBe(true)));
    await click(keep());
    expect(editor.document.getSnapshot().polylines.find((p) => p.name === "Ball path 2")!.closed).toBe(true);
    // The path itself is still there, and each Keep is an undo step.
    expect(drawn()).not.toBeNull();
    await undo(store);
    await undo(store);
    expect(editor.document.getSnapshot().polylines.map((p) => p.name)).toEqual(["Ball contour 1", "Ball contour 2", "Section"]);
    await undo(store);
    await undo(store);
    expect(container.querySelector("[data-polyline-list]")).toBeNull();
  });
});

describe("the rows in the mesh list", () => {
  it("show, hide, select, focus and remove, with lengths in the display unit", async () => {
    const { editor, store, container, focused } = await mount();
    await act(async () => void keepCurves(editor.document, store, [SQUARE, LINE], "Cut"));
    const row = (name: string) => q(container, `[data-polyline="${name}"]`);
    expect(q(row("Cut 1"), "[data-polyline-length]").textContent).toBe(formatLength(4 * 25.4, "mm"));
    await act(async () => editor.view.setUnits("in"));
    expect(q(row("Cut 1"), "[data-polyline-length]").textContent).toBe("4 in");
    expect(q(row("Cut 2"), "[data-polyline-length]").textContent).toBe("2 in");
    expect(row("Cut 1").textContent).toContain("Closed");
    expect(row("Cut 2").textContent).toContain("Open");

    await click(q(row("Cut 2"), ".mesh-name"));
    expect(editor.document.getSnapshot().polylineSelection).toEqual([2]);
    expect(row("Cut 2").classList.contains("selected")).toBe(true);
    await click(q(row("Cut 1"), ".mesh-name"), true);
    expect(editor.document.getSnapshot().polylineSelection).toEqual([2, 1]);

    await click(q(row("Cut 1"), "[data-polyline-show]"));
    expect(editor.document.getSnapshot().polylines[0].visible).toBe(false);
    const all = q<HTMLInputElement>(container, "[data-polyline-show-all]");
    expect(all.checked).toBe(false);
    await click(all);
    expect(editor.document.getSnapshot().polylines.every((p) => p.visible)).toBe(true);

    await click(q(row("Cut 1"), "[data-polyline-focus]"));
    expect(focused).toHaveLength(1);
    expect(focused[0].center).toEqual([12.7, 12.7, 0]);
    expect(focused[0].radius).toBeCloseTo(12.7 * Math.SQRT2, 9);

    await click(q(row("Cut 1"), "[data-polyline-remove]"));
    expect(editor.document.getSnapshot().polylines.map((p) => p.name)).toEqual(["Cut 2"]);
    await undo(store);
    expect(editor.document.getSnapshot().polylines.map((p) => p.name)).toEqual(["Cut 1", "Cut 2"]);
  });
});

describe("the polyline panel", () => {
  it("works on the selection, in the display unit, with a report for each tool", async () => {
    const { editor, store, container } = await mount();
    await act(async () => void keepCurves(editor.document, store, [SQUARE, LINE], "Cut"));
    const panel = q(container, "[data-panel=polylines]");
    expect(q(panel, "[data-polyline-readout]").textContent).toContain("2 polylines");
    await click(q(container, '[data-polyline="Cut 1"] .mesh-name'));
    expect(q(panel, "[data-polyline-readout]").textContent).toContain("planar");
    await act(async () => editor.view.setUnits("in"));
    expect(q(panel, "[data-polyline-readout]").textContent).toContain("4 in · 4 points · closed");

    // A tube of a tenth of an inch.
    await type(q<HTMLInputElement>(panel, '[data-polyline-length-input="radius"]'), "0.1");
    await type(q<HTMLInputElement>(panel, "[data-polyline-sides]"), "8");
    await click(polylineAction(panel, "tube"));
    expect(report(panel)).toBe("Tube: 1 tube, 64 triangles");
    const tube = editor.document.getSnapshot().items.find((i) => i.name === "Cut 1 tube")!;
    const pos = store.scene.views(tube.mesh).positions();
    let z = 0;
    for (let i = 2; i < pos.length; i += 3) {
      z = Math.max(z, pos[i]);
    }
    expect(z).toBeCloseTo(2.54, 5);
    await undo(store);
    expect(editor.document.getSnapshot().items.map((i) => i.name)).toEqual(["Ball"]);

    // An extrusion, its depth typed.
    await type(q<HTMLInputElement>(panel, '[data-polyline-length-input="depth"]'), "-0.5");
    await click(polylineAction(panel, "extrude"));
    expect(report(panel)).toBe("Extrude: 1 solid, 12 triangles");
    expect(editor.document.getSnapshot().items.map((i) => i.name)).toEqual(["Ball", "Cut 1 extrusion"]);
    const solid = editor.document.getSnapshot().items[1];
    expect(solid.center[2]).toBeCloseTo(-6.35, 5);

    // An offset with sharp corners, then its points.
    await type(q<HTMLInputElement>(panel, '[data-polyline-length-input="offset"]'), "1");
    await type(q<HTMLSelectElement>(panel, "[data-polyline-corners]"), "sharp");
    await click(polylineAction(panel, "offset"));
    expect(report(panel)).toBe("Offset Polylines: 1 polyline at 1 in");
    const offset = editor.document.getSnapshot().polylines[2];
    expect(curveLength(offset)).toBeCloseTo(12 * 25.4, 6);
    expect(editor.document.getSnapshot().polylineSelection).toEqual([offset.id]);
    await type(q<HTMLInputElement>(panel, '[data-polyline-length-input="spacing"]'), "0.5");
    await click(polylineAction(panel, "resample"));
    expect(report(panel)).toContain("Resample Polylines: 4 points →");
    await type(q<HTMLInputElement>(panel, '[data-polyline-length-input="tolerance"]'), "0.2");
    await click(polylineAction(panel, "simplify"));
    expect(report(panel)).toContain("Simplify Polylines: ");

    // Its name and colour.
    await type(q<HTMLInputElement>(panel, "[data-polyline-name]"), "Rim");
    expect(editor.document.getSnapshot().polylines[2].name).toBe("Rim");
    await type(q<HTMLInputElement>(panel, "[data-polyline-color]"), "#00ff00");
    expect(editor.document.getSnapshot().polylines[2].color).toBe(0x00ff00);

    // What cannot be done is said.
    await click(q(container, '[data-polyline="Cut 2"] .mesh-name'));
    await click(polylineAction(panel, "extrude"));
    expect(report(panel)).toContain('"Cut 2" is open');
    expect(q(panel, '[data-tool-report="Extrude"]').classList.contains("error")).toBe(true);
    const before = editor.document.getSnapshot().polylines.map((p) => p.name);
    await click(polylineAction(panel, "remove"));
    expect(editor.document.getSnapshot().polylines.map((p) => p.name)).toEqual(before.filter((name) => name !== "Cut 2"));
    await click(polylineAction(panel, "select-all"));
    expect(editor.document.getSnapshot().polylineSelection).toHaveLength(2);
  });

  it("exports the selected polylines, or every visible one", async () => {
    const { editor, store, container } = await mount();
    const files: { name: string; text: string }[] = [];
    const blobs: Blob[] = [];
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: (b: Blob) => `blob:${blobs.push(b)}`, revokeObjectURL: () => {} }));
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      files.push({ name: this.download, text: "" });
    });
    await act(async () => void keepCurves(editor.document, store, [SQUARE, { points: [0, 0, 9, 5, 0, 9], closed: false }], "Cut"));
    const panel = q(container, "[data-panel=polylines]");
    await click(q(container, '[data-polyline="Cut 1"] .mesh-name'));
    await click(polylineAction(panel, "export-svg"));
    expect(files[0].name).toBe("Cut 1.svg");
    expect(report(panel)).toBe("Export Polylines: 1 polyline to Cut 1.svg (mm)");
    // None selected: both, flattened onto the plane asked for.
    await act(async () => editor.document.selectPolylines([]));
    await type(q<HTMLSelectElement>(panel, "[data-polyline-plane]"), "z");
    await click(polylineAction(panel, "export-dxf"));
    expect(files[1].name).toBe("polylines.dxf");
    expect(report(panel)).toBe(
      "Export Polylines: 2 polylines to polylines.dxf (mm), flattened: they span 9 mm across the plane",
    );
    await act(async () => editor.document.setPolylineDisplay([editor.document.getSnapshot().polylines[1].id], { visible: false }));
    await click(polylineAction(panel, "export-dxf"));
    expect(report(panel)).toBe("Export Polylines: 1 polyline to Cut 1.dxf (mm)");
    expect(blobs).toHaveLength(3);
    vi.unstubAllGlobals();
  });

  it("has a toolstrip button, and palette entries that open the panel their button is in", async () => {
    const { editor, store, container, item } = await mount("open");
    const shows = () => [editor.toolbox.getSnapshot().tool, editor.view.getSnapshot().activeTab];
    await act(async () => editor.view.setActiveTab("edit"));
    q(container, '[data-tool-btn="polylines"]');
    const commands = () =>
      buildCommandPaletteItems({
        editor,
        items: [item],
        selection: null,
        canUndo: false,
        canRedo: false,
        ortho: false,
        units: "mm",
        onSelectItem: () => {},
        onResetView: () => {},
        onUndo: () => {},
        onRedo: () => {},
        onOpenHelp: () => {},
      });
    const command = (id: string) => commands().find((c) => c.id === `polyline:${id}`)!;
    const names = () => editor.document.getSnapshot().polylines.map((p) => p.name);
    expect(command("tube").disabled).toBe(true);
    await act(async () => void keepCurves(editor.document, store, [SQUARE], "Cut"));
    expect(command("tube").disabled).toBe(false);
    await act(async () => editor.view.setActiveTab("repair"));
    await act(async () => command("offset").run());
    expect(shows()).toEqual(["polylines", "edit"]);
    expect(names()).toHaveLength(2);
    await act(async () => command("simplify").run());
    expect(report(container)).toContain("Simplify Polylines: ");

    // The Keep buttons are in the panels of the tools that make the curves.
    await act(async () => editor.openTool("inspectSection", "section"));
    await click(q(container, '[data-action="section-enable"]'));
    await act(async () => editor.closeTool());
    await act(async () => command("section-keep").run());
    expect(shows()).toEqual(["inspectSection", "inspect"]);
    expect(names()).toHaveLength(3);
    expect(names()).toContain("Section");
    for (const keep of ["inspect-keep-contours", "path-keep"]) {
      await act(async () => editor.closeTool());
      await act(async () => command(keep).run());
      expect(shows()).toEqual(["inspectMetrology", "inspect"]);
      expect(names()).toHaveLength(3); // There is nothing to keep.
    }
    const ids = commands().map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("the viewport lines", () => {
  it("draw each polyline in place and colour, and let rays through", () => {
    const { editor } = createTestEditor();
    const lines = new PolylineLines();
    const a = { id: 1, name: "A", color: 0xff0000, visible: true, closed: true, points: Float64Array.from(SQUARE.points) };
    const b = { id: 2, name: "B", color: 0x00ff00, visible: false, closed: false, points: Float64Array.from(LINE.points) };
    lines.sync([a, b], [2]);
    expect(lines.size).toBe(2);
    const groupOf = (id: number) => lines.group.getObjectByName(`polyline:${id}`) as THREE.Group;
    const lineOf = (id: number) => groupOf(id).children[0] as LineSegments2;
    expect(groupOf(1).visible).toBe(true);
    expect(groupOf(2).visible).toBe(false);
    expect(lineOf(1).material.color.getHex()).toBe(0xff0000);
    expect(lineOf(2).material.linewidth).toBeGreaterThan(lineOf(1).material.linewidth);
    expect(lineOf(1).geometry.instanceCount).toBe(4);
    expect(lineOf(2).geometry.instanceCount).toBe(1);
    lines.group.updateMatrixWorld(true);
    const box = new THREE.Box3().copy(lineOf(1).geometry.boundingBox!).applyMatrix4(lineOf(1).matrixWorld);
    expect(box.min.toArray().map((x) => Math.round(x * 1e4) / 1e4)).toEqual([0, 0, 0]);
    expect(box.max.toArray().map((x) => Math.round(x * 1e4) / 1e4)).toEqual([25.4, 25.4, 0]);

    const caster = new THREE.Raycaster(new THREE.Vector3(10, 0, 5), new THREE.Vector3(0, 0, -1));
    caster.camera = new THREE.PerspectiveCamera();
    (caster.params as { Line2?: { threshold: number } }).Line2 = { threshold: 5 };
    expect(caster.intersectObject(lines.group, true)).toEqual([]);

    // An edit remakes its line, a display change does not; a removed one goes.
    const before = lineOf(1);
    lines.sync([{ ...a, color: 0x0000ff }, b], []);
    expect(lineOf(1)).toBe(before);
    expect(before.material.color.getHex()).toBe(0x0000ff);
    lines.sync([{ ...a, points: Float64Array.from(LINE.points), closed: false }], []);
    expect(lines.size).toBe(1);
    expect(lineOf(1)).not.toBe(before);
    expect(lineOf(1).geometry.instanceCount).toBe(1);
    lines.dispose();
    expect(lines.size).toBe(0);
    void editor;
  });
});
