// @vitest-environment jsdom
// The sculpt panel (#177, #192, #212, #229): every control shows and sets what
// is the tool's, the brush's or the mask's. What the brushes do with it is in
// `toolbox/sculpt-tool.test.ts`; that Remesh ROI is one transaction, in
// `transactions/one-shot-select-sculpt.test.tsx`.
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Item } from "../src/editor-core/document/types";
import { SculptTool } from "../src/features/sculpt/tools/sculpt-tool";
import { SculptPanel } from "../src/features/sculpt/ui/SculptPanel";
import { DEFAULT_SCULPT } from "../src/features/sculpt/ux/sculpt-settings";
import { mountPanel, type Panel } from "./helpers/one-transaction";
import { createWorkerEditor, type WorkerEditor } from "./helpers/worker-editor";

let w: WorkerEditor;
let tool: SculptTool;
let box: Item;
let panel: Panel;

beforeEach(async () => {
  w = await createWorkerEditor();
  tool = w.editor.toolbox.get(SculptTool)!;
  box = w.addCube("Box", 2);
  w.editor.select(box.mesh);
  w.editor.openTool("sculpt", null);
  await w.settle();
  panel = await mountPanel(w, <SculptPanel />);
});

afterEach(async () => {
  await panel.close();
  w.dispose();
});

type Field = HTMLInputElement | HTMLSelectElement;
const all = (selector: string) => [...panel.host.querySelectorAll<HTMLButtonElement>(selector)];
const field = <T extends Field = HTMLInputElement>(action: string) =>
  panel.host.querySelector<T>(`[data-action="${action}"]`);
const press = (action: string) => panel.click(`[data-action="${action}"]`);
const isPressed = (action: string) =>
  panel.button(`[data-action="${action}"]`)!.getAttribute("aria-pressed") === "true";
const choices = (action: string) => [...field<HTMLSelectElement>(action)!.options].map(({ value }) => value);

/** Moves a slider, or picks from a list. */
async function set(action: string, value: string | number): Promise<void> {
  const control = field<Field>(action)!;
  const isList = control instanceof HTMLSelectElement;
  const { prototype } = isList ? HTMLSelectElement : HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(control, String(value));
    control.dispatchEvent(new Event(isList ? "change" : "input", { bubbles: true }));
  });
}

const settings = () => tool.getSnapshot();

describe("the brushes", () => {
  it("each have a button that puts them on, and down again", async () => {
    const buttons = all('[data-action^="sculpt-tool-"]');
    expect(buttons.map((button) => button.textContent)).toEqual([
      ...["Inflate", "Deflate", "Smooth", "Grab", "Flatten"],
      ...["Scrape", "Fill", "Crease", "Pinch", "Clay", "Strips", "Twist"],
    ]);
    const on = () => buttons.filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.textContent);
    expect(on()).toEqual([]);
    await press("sculpt-tool-clayStrips");
    expect(w.editor.toolbox.getSnapshot()).toEqual({ tool: "sculpt", subTool: "clayStrips" });
    expect(on()).toEqual(["Strips"]);
    await press("sculpt-tool-smooth");
    expect(on()).toEqual(["Smooth"]);
    await press("sculpt-tool-smooth");
    expect(w.editor.toolbox.getSnapshot()).toEqual({ tool: "sculpt", subTool: null });
    expect(on()).toEqual([]);
  });

  it("each keep their own strength, under the name it has there", async () => {
    const head = () => panel.host.querySelector(".sculpt-row-head span")!.textContent;
    const strength = () => [head(), field("sculpt-strength")!.value];
    expect(strength()).toEqual(["Strength", "0.1"]);
    await press("sculpt-tool-crease");
    expect(strength()).toEqual(["Strength", "0.15"]);
    await set("sculpt-strength", 0.4);
    await press("sculpt-tool-grab");
    expect(strength()).toEqual(["Follow", "1"]);
    await press("sculpt-tool-twist");
    expect(strength()).toEqual(["Twist angle", "0.5"]);
    // Put down, it is still the one that the panel shows.
    await press("sculpt-tool-twist");
    expect(strength()).toEqual(["Twist angle", "0.5"]);
    await press("sculpt-tool-crease");
    expect(strength()).toEqual(["Strength", "0.4"]);
  });

  it("share one size, shown as a length on the mesh in the unit of display", async () => {
    const presets = () => all('[data-action="sculpt-radius-preset"]');
    const sizes = () => presets().map((b) => Number(b.dataset.preset));
    const active = () => sizes().filter((_, i) => presets()[i].classList.contains("is-active"));
    expect(sizes()).toEqual([0.05, 0.12, 0.25, 0.5].map((size) => size * box.radius));
    expect(active()).toEqual([box.radius / 4]);
    await act(async () => presets()[3].click());
    expect(tool.radiusOn(box.mesh)).toBeCloseTo(box.radius / 2, 6);
    expect(active()).toEqual([box.radius / 2]);
    await set("sculpt-radius", box.radius / 10);
    expect(settings().size).toBeCloseTo(0.1, 6);
    expect(active()).toEqual([]);

    // The box is 3.46 mm around.
    expect(presets().map((b) => b.textContent)).toEqual(["0.173", "0.416", "0.866", "1.73"]);
    await act(async () => w.editor.view.setUnits("in"));
    expect(presets().map((b) => b.textContent)).toEqual(["0.00682", "0.0164", "0.0341", "0.0682"]);
  });
});

describe("how they move the surface", () => {
  it.each([
    ["inflate", ["vertexNormal", "averageNormal", "strokeNormal"], "averageNormal"],
    ["deflate", ["vertexNormal", "averageNormal", "strokeNormal"], "averageNormal"],
    ["smooth", ["laplacian", "taubin", "hcLaplacian", "cotangent"], "laplacian"],
    ["grab", ["sphere", "geodesic", "kelvinlet"], "sphere"],
    ["twist", ["vortex", "kelvinlet"], "vortex"],
  ] as const)("%s has a choice of methods, each with a line about it", async (brush, methods, first) => {
    await press(`sculpt-tool-${brush}`);
    expect(choices("sculpt-method")).toEqual(methods);
    expect(field<HTMLSelectElement>("sculpt-method")!.value).toBe(first);
    const line = () => panel.host.querySelector('[data-role="sculpt-method-description"]')!.textContent;
    const said = new Set<string | null>();
    for (const method of methods) {
      await set("sculpt-method", method);
      expect(settings().methods[brush === "deflate" ? "inflate" : brush]).toBe(method);
      said.add(line());
    }
    expect(said.size).toBe(methods.length);
  });

  it.each(["flatten", "scrape", "fill", "crease", "pinch", "clay", "clayStrips"])("%s has none", async (brush) => {
    await press(`sculpt-tool-${brush}`);
    expect(field("sculpt-method")).toBeNull();
  });

  it("the elastic grab has a stiffness of its own", async () => {
    await press("sculpt-tool-grab");
    expect(field("sculpt-grab-poisson")).toBeNull();
    await set("sculpt-method", "kelvinlet");
    expect(field("sculpt-grab-poisson")!.value).toBe("0.4");
    await set("sculpt-grab-poisson", 0.2);
    expect(tool.grab.getSnapshot().poisson).toBe(0.2);
    await press("sculpt-tool-twist");
    await set("sculpt-method", "kelvinlet");
    expect(field("sculpt-grab-poisson")).toBeNull();
  });

  it("the falloff and the mirrors are for all of them", async () => {
    await set("sculpt-falloff", "linear");
    expect(settings().falloff).toBe("linear");
    await press("sculpt-sym-x");
    await press("sculpt-sym-z");
    expect(settings().symmetry).toEqual({ x: true, y: false, z: true });
    expect(["x", "y", "z"].map((axis) => isPressed(`sculpt-sym-${axis}`))).toEqual([true, false, true]);
    await press("sculpt-sym-x");
    expect(settings().symmetry).toEqual({ x: false, y: false, z: true });
  });
});

describe("the filter", () => {
  it("leaves out what is no peak or no valley, by its two numbers", async () => {
    expect(choices("sculpt-filter")).toEqual(["none", "peaksOnly", "valleysOnly", "normalAngle"]);
    expect(field("sculpt-filter-threshold")).toBeNull();
    for (const kind of ["peaksOnly", "valleysOnly"] as const) {
      await set("sculpt-filter", kind);
      await set("sculpt-filter-threshold", 0.2);
      await set("sculpt-filter-contrast", 0.8);
      expect(settings().filter).toMatchObject({ kind, threshold: 0.2, contrast: 0.8 });
      expect(field("sculpt-filter-angle")).toBeNull();
    }
  });

  it("keeps the brush to one side of the surface with one click", async () => {
    expect(field("sculpt-codirected")!.checked).toBe(false);
    await press("sculpt-codirected");
    expect(settings().filter).toMatchObject({ kind: "normalAngle", maxAngleDeg: 65 });
    expect(field("sculpt-codirected")!.checked).toBe(true);
    expect(field("sculpt-filter-angle")!.value).toBe("65");
    // Past a right angle it is no longer one side.
    await set("sculpt-filter-angle", 120);
    expect(field("sculpt-codirected")!.checked).toBe(false);
    await press("sculpt-codirected");
    expect(settings().filter).toMatchObject({ kind: "normalAngle", maxAngleDeg: 65 });
    await press("sculpt-codirected");
    expect(settings().filter.kind).toBe("none");
  });
});

describe("the triangles", () => {
  const modes = () => ["vertex", "split", "dyntopo"].filter((mode) => isPressed(`sculpt-topology-${mode}`));

  it("are left as they are, split, or made anew: one of the three", async () => {
    expect(modes()).toEqual(["vertex"]);
    await press("sculpt-topology-dyntopo");
    expect(settings()).toMatchObject({ dyntopo: true });
    expect(modes()).toEqual(["dyntopo"]);
    await press("sculpt-topology-split");
    expect(settings()).toMatchObject({ dyntopo: false, splitsLive: true, evensOut: false });
    expect(modes()).toEqual(["split"]);
    await press("sculpt-topology-vertex");
    expect(settings()).toMatchObject({ dyntopo: false, splitsLive: false, evensOut: false });
    expect(modes()).toEqual(["vertex"]);
  });

  it("are split as they stretch or evened out at the end, each by a tick", async () => {
    await press("sculpt-remesh");
    expect(settings()).toMatchObject({ splitsLive: false, evensOut: true });
    expect(modes()).toEqual(["split"]);
    await press("sculpt-live-remesh");
    expect(settings()).toMatchObject({ splitsLive: true, evensOut: true });
    await press("sculpt-topology-vertex");
    expect([field("sculpt-remesh")!.checked, field("sculpt-live-remesh")!.checked]).toEqual([false, false]);
  });

  it("are not evened out where there are very many", async () => {
    const isOffered = () => !field("sculpt-remesh")!.disabled;
    expect(isOffered()).toBe(true);
    const n = 224;
    const at = (i: number, j: number) => i * (n + 1) + j;
    const line = Array.from({ length: n + 1 }, (_, i) => i / n);
    const quads = line.slice(1).flatMap((_, i) => line.slice(1).map((__, j) => [i, j]));
    await act(async () => {
      const large = w.editor.document.addMesh(w.store, {
        name: "Large",
        positions: Float64Array.from(line.flatMap((x) => line.flatMap((y) => [x, y, 0]))),
        indices: Uint32Array.from(
          quads.flatMap(([i, j]) => [
            ...[at(i, j), at(i + 1, j), at(i + 1, j + 1)],
            ...[at(i, j), at(i + 1, j + 1), at(i, j + 1)],
          ]),
        ),
        center: [0.5, 0.5, 0],
        radius: 0.7,
        volumeId: null,
        preset: null,
      });
      w.editor.select(large.mesh);
      await w.settle();
    });
    expect(isOffered()).toBe(false);
    // Splitting goes by the triangles that are stretched, however many there are.
    expect(field("sculpt-live-remesh")!.disabled).toBe(false);
  });

  it("are as fine as Dyntopo's detail says: a share of the brush, or a length", async () => {
    expect(field("sculpt-dyntopo-mode")).toBeNull();
    await press("sculpt-dyntopo");
    expect(isPressed("sculpt-dyntopo")).toBe(true);
    expect([...field<HTMLSelectElement>("sculpt-dyntopo-mode")!.options].map((o) => o.textContent)).toEqual([
      "Brush Relative",
      "Constant Detail",
      "Split & Collapse",
      "Subdivide Only",
    ]);
    await set("sculpt-dyntopo-detail", 0.5);
    const detail = () => field("sculpt-dyntopo-detail")!.closest("label")!.querySelector("output")!.textContent;
    expect(detail()).toBe("50%");
    await set("sculpt-dyntopo-mode", "constant-detail");
    expect(settings()).toMatchObject({ dyntopo: true, dyntopoMode: "constant-detail", dyntopoDetail: 0.5 });
    expect(detail()).toBe("1.73 mm");
  });
});

describe("the mesh to work on", () => {
  it("the panel is about: with none there are no brushes, and it says so when that is for a lock", async () => {
    const hasBrushes = () => panel.button('[data-action="sculpt-tool-inflate"]') !== null;
    expect(hasBrushes()).toBe(true);
    await act(async () => w.store.setDisplay(box.mesh, { visible: false }));
    expect(panel.host.textContent).toBe("");
    await act(async () => w.store.setDisplay(box.mesh, { visible: true }));
    expect(hasBrushes()).toBe(true);
    await act(async () => w.editor.document.setMeshLocked(box.mesh, true));
    expect(hasBrushes()).toBe(false);
    expect(panel.host.textContent).toContain("is locked");
    await act(async () => w.editor.document.setMeshLocked(box.mesh, false));
    expect(hasBrushes()).toBe(true);
    expect(panel.host.textContent).not.toContain("is locked");
  });

  it("can be held to the selected one, and then there is a way back when that is none", async () => {
    await press("sculpt-pin-mesh");
    expect(settings().pinned).toBe(true);
    await act(async () => w.editor.select(null));
    expect(settings().target).toBeNull();
    expect(panel.button('[data-action="sculpt-tool-inflate"]')!.matches(":disabled")).toBe(true);
    expect(panel.button('[data-action="sculpt-mask-paint"]')!.matches(":disabled")).toBe(true);
    await press("sculpt-pin-mesh");
    expect(settings()).toMatchObject({ pinned: false, target: box.mesh });
    expect(panel.button('[data-action="sculpt-tool-inflate"]')!.matches(":disabled")).toBe(false);
  });
});

describe("the mask", () => {
  const count = () => panel.host.querySelector('[aria-label="Mask tools"] span')!.textContent;
  const vertices = () => [...(w.editor.document.getSnapshot().sculptMask?.vertices ?? [])];
  const protect = (item: Item, ids: readonly number[]) =>
    act(async () => w.editor.document.setSculptMask({ mesh: item.mesh, vertices: Uint32Array.from(ids), slots: 8 }));

  it("is painted while its button is on, as large as its own slider says", async () => {
    await press("sculpt-mask-paint");
    expect(w.editor.toolbox.getSnapshot()).toEqual({ tool: "sculpt", subTool: "mask" });
    expect(isPressed("sculpt-mask-paint")).toBe(true);
    await set("sculpt-mask-radius", box.radius / 2);
    expect(tool.masking.radiusOn(box.mesh)).toBeCloseTo(box.radius / 2, 6);
    expect(settings().size).toBe(0.25);
    await press("sculpt-tool-inflate");
    expect(isPressed("sculpt-mask-paint")).toBe(false);
    await press("sculpt-mask-paint");
    await press("sculpt-mask-paint");
    expect(w.editor.toolbox.getSnapshot()).toEqual({ tool: "sculpt", subTool: null });
  });

  it("is counted, turned around, hidden and cleared", async () => {
    expect(count()).toBe("no mask");
    expect(panel.button('[data-action="sculpt-mask-invert"]')!.matches(":disabled")).toBe(true);
    expect(panel.button('[data-action="sculpt-mask-clear"]')!.matches(":disabled")).toBe(true);
    await protect(box, [0, 1, 2]);
    expect(count()).toBe("3 masked");
    await press("sculpt-mask-invert");
    expect(vertices()).toEqual([3, 4, 5, 6, 7]);
    expect(isPressed("sculpt-mask-show")).toBe(true);
    await press("sculpt-mask-show");
    expect(w.editor.document.getSnapshot().sculptMaskShown).toBe(false);
    await press("sculpt-mask-clear");
    expect(count()).toBe("no mask");
  });

  it("may be on another mesh than the panel is about", async () => {
    const other = w.addCube("Other", 1, [5, 0, 0]);
    await protect(other, [0, 1]);
    expect(count()).toBe("masked elsewhere");
    expect(panel.button('[data-action="sculpt-mask-invert"]')!.matches(":disabled")).toBe(true);
    await press("sculpt-mask-clear");
    expect(count()).toBe("no mask");
  });

  it("says so when the mesh has lost what it held, until there is a new one", async () => {
    const status = () => panel.host.querySelector('[role="status"]')?.textContent ?? null;
    // There is no vertex 9.
    await protect(box, [0, 9]);
    expect(status()).toBeNull();
    await press("sculpt-mask-invert");
    expect([count(), status()]).toEqual(["no mask", expect.stringContaining("went stale")]);
    await protect(box, [0]);
    expect(status()).toBeNull();
  });
});

it("goes back to how it all came, but for the methods that were chosen", async () => {
  await press("sculpt-tool-crease");
  await set("sculpt-strength", 0.9);
  await press("sculpt-tool-smooth");
  await set("sculpt-method", "taubin");
  await press("sculpt-tool-inflate");
  await set("sculpt-method", "strokeNormal");
  await set("sculpt-strength", 0.9);
  await set("sculpt-radius", box.radius);
  await set("sculpt-falloff", "linear");
  await press("sculpt-sym-y");
  await press("sculpt-codirected");
  await press("sculpt-topology-dyntopo");
  await press("sculpt-remesh");
  await press("sculpt-reset-defaults");

  const { methods, ...others } = DEFAULT_SCULPT;
  expect(settings()).toMatchObject({ ...others, size: 0.25, methods: { ...methods, smooth: "taubin" } });
  expect(tool.brushes.map((brush) => brush.getSnapshot().strength)).toEqual([
    ...[0.1, 0.1, 0.5, 1, 0.5, 0.5],
    ...[0.5, 0.15, 0.5, 0.5, 0.5, 0.5],
  ]);
  // The brush stays on.
  expect(w.editor.toolbox.getSnapshot().subTool).toBe("inflate");
});
