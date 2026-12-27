// @vitest-environment jsdom
// The Metrology panel (#252, #274) and what the viewport draws of it: what the
// distance map and the path read, which buttons work when, Cancel while the
// engine is at it, and how the map and the Color Maps panel take the mesh from
// each other. The engine is in a real Worker.
import type { Vec3 } from "fast-mesh-wasm";
import { act } from "react";
import type * as THREE from "three";
import type { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../src/editor-core/document/types";
import { InspectMapsTool } from "../src/features/inspect/tools/inspect-maps-tool";
import { InspectMetrologyTool } from "../src/features/inspect/tools/inspect-metrology-tool";
import { ColorMapsPanel } from "../src/features/inspect/ui/ColorMapsPanel";
import { MetrologyPanel } from "../src/features/inspect/ui/MetrologyPanel";
import { SurfacePathLayer } from "../src/features/inspect/ui/SurfacePathLayer";
import { pathLength, pathSegments } from "../src/features/inspect/ux/surface-paths";
import { blobbySphere } from "../src/io/demo";
import { formatLength, type LengthUnit } from "../src/shared/ux/units";
import { hold, type Question } from "./helpers/hold";
import { mountPanel, type Panel, untilDrawn } from "./helpers/one-transaction";
import { tap } from "./helpers/pointer";
import { openViewport } from "./helpers/viewport-rig";
import { createWorkerEditor, type WorkerEditor } from "./helpers/worker-editor";

const UP: Vec3 = [0, 1, 0];
const DOWN: Vec3 = [0, -1, 0];
const SIDE: Vec3 = [1, 0, 0];
/** Four directions around the +Y pole. */
const CAP: readonly Vec3[] = [0, 1, 2, 3].map((k) => {
  const phi = (k * Math.PI) / 2 + 0.2;
  return [Math.sin(0.7) * Math.cos(phi), Math.cos(0.7), Math.sin(0.7) * Math.sin(phi)];
});

let w: WorkerEditor;
let tool: InspectMetrologyTool;
let ball: Item;

beforeEach(async () => {
  w = await createWorkerEditor();
  tool = w.editor.toolbox.get(InspectMetrologyTool)!;
  ball = w.editor.document.addMesh(w.store, {
    name: "Ball",
    ...blobbySphere([0, 0, 0], 1, 32, 16, 0),
    center: [0, 0, 0],
    radius: 1,
    volumeId: null,
    preset: null,
  });
  w.editor.select(ball.mesh);
  await w.settle();
  w.editor.openTool("inspectMetrology");
});

afterEach(() => w.dispose());

const path = () => tool.path.getSnapshot().path;
/** Which of the inspect maps shows. */
const inspectMap = () => w.editor.toolbox.get(InspectMapsTool)!.shownMap?.kind ?? null;

/** Clicks on the ball from outside, toward its middle. */
const click = (...dirs: readonly Vec3[]) =>
  act(async () => {
    for (const [x, y, z] of dirs) {
      expect(tap(w.editor, [3 * x, 3 * y, 3 * z], [0, 0, 0])).toBe(true);
    }
  });

describe("the panel", () => {
  let panel: Panel;
  beforeEach(async () => {
    panel = await mountPanel(
      w,
      <>
        <ColorMapsPanel />
        <MetrologyPanel />
      </>,
    );
  });
  afterEach(() => panel.close());

  const press = (action: string) => panel.click(`[data-action="${action}"]`);
  const button = (action: string) => panel.button(`[data-action="${action}"]`) as HTMLButtonElement | null;
  const text = (selector: string) => panel.host.querySelector(selector)?.textContent ?? null;
  const mapReads = () => text("[data-geodesic-readout]");
  const pathReads = () => text("[data-path-readout]");

  async function type(field: HTMLInputElement, value: string): Promise<void> {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("turns the clicks on and off, one kind at a time, for a selected mesh", async () => {
    const buttons = ["geodesic-pick", "path-pick"];
    const pressed = () => buttons.map((name) => button(name)!.getAttribute("aria-pressed") === "true");
    const on = () => w.editor.toolbox.getSnapshot().subTool;
    await press("geodesic-pick");
    expect([pressed(), on()]).toEqual([[true, false], "sources"]);
    await press("path-pick");
    expect([pressed(), on()]).toEqual([[false, true], "path"]);
    await press("path-pick");
    expect([pressed(), on()]).toEqual([[false, false], null]);
    await act(async () => w.editor.select(null));
    expect(buttons.map((name) => button(name)!.disabled)).toEqual([true, true]);
    expect(panel.host.textContent).toContain("Select a mesh to measure on.");
  });

  it("reads how far the farthest point is, in the way and the unit chosen", async () => {
    const farthest = (unit: LengthUnit) => `farthest ${formatLength(tool.sources.shown!.max, unit)}`;
    await press("geodesic-pick");
    await click(UP);
    await untilDrawn(() => expect(mapReads()).toContain(`1 source · ${farthest("mm")}`));
    expect(mapReads()).toContain("edge graph");
    expect(text("[data-inspect-geodesic] .legend-bar")).not.toBeNull();
    await click(DOWN);
    await untilDrawn(() => expect(mapReads()).toContain(`2 sources · ${farthest("mm")}`));
    await panel.click('[data-geodesic-method="heatMethod"]');
    await untilDrawn(() => expect(mapReads()).toContain("heat method"));
    await act(async () => w.editor.view.setUnits("in"));
    expect(mapReads()).toContain(farthest("in"));
    await press("geodesic-undo");
    await untilDrawn(() => expect(mapReads()).toContain("1 source · "));
    await press("geodesic-clear");
    expect(mapReads()).toBeNull();
    expect(["geodesic-undo", "geodesic-clear"].map((name) => button(name)!.disabled)).toEqual([true, true]);
  });

  it("says that the map is being computed, with a way to stop it, and why there is none", async () => {
    const asks = hold(w, "geodesicDistances");
    const computing = () => panel.host.textContent!.includes("Computing surface distances...");
    const why = () => text("[data-inspect-geodesic] .report.error");
    await press("geodesic-pick");
    await click(UP);
    await untilDrawn(() => expect(asks).toHaveLength(1));
    expect([computing(), button("geodesic-show")]).toEqual([true, null]);
    await press("geodesic-cancel");
    await untilDrawn(() => expect(computing()).toBe(false));
    expect([button("geodesic-cancel"), why()]).toEqual([null, null]);

    // Asked for again, it shows, and there is nothing left to ask for.
    await press("geodesic-show");
    asks[1].answer();
    await untilDrawn(() => expect(mapReads()).not.toBeNull());
    expect(button("geodesic-show")).toBeNull();

    vi.mocked(w.scene.inspect.geodesicDistances).mockRejectedValue(new Error("out of memory"));
    await click(SIDE);
    await untilDrawn(() => expect(why()).toBe("out of memory"));
    expect(mapReads()).toContain("1 source · ");
    expect(button("geodesic-show")).not.toBeNull();
  });

  it("takes the spacing of the iso-lines in the display unit", async () => {
    const field = () => panel.host.querySelector<HTMLInputElement>("[data-geodesic-iso-spacing]")!;
    await press("geodesic-pick");
    await click(UP);
    await untilDrawn(() => expect(mapReads()).not.toBeNull());
    expect(field().disabled).toBe(true);
    await panel.click("[data-geodesic-iso]");
    expect([field().disabled, field().value]).toEqual([false, "0.2"]);
    await type(field(), "0.1");
    expect(tool.sources.isoSpacing).toBe(0.1);
    await act(async () => w.editor.view.setUnits("in"));
    expect(Number(field().value)).toBeCloseTo(0.1 / 25.4, 5);
    await type(field(), "0.01");
    expect(tool.sources.isoSpacing).toBeCloseTo(0.254, 9);
    await type(field(), "0");
    expect(tool.sources.isoSpacing).toBe(0.2);
  });

  it("gives the mesh to the last colouring asked for", async () => {
    const mapped = () => tool.sources.shown?.request.sources.length ?? 0;
    await press("geodesic-pick");
    await click(UP);
    await untilDrawn(() => expect(mapped()).toBe(1));

    await panel.click('[data-inspect-map-kind="quality"]');
    await press("inspect-map-show");
    await untilDrawn(() => expect(inspectMap()).toBe("quality"));
    expect([mapped(), mapReads()]).toEqual([0, null]);
    await press("geodesic-show");
    expect(mapped()).toBe(1);
    expect(inspectMap()).toBeNull();

    await panel.click('[data-inspect-field-mode="meanCurvature"]');
    await untilDrawn(() => expect(w.editor.document.getSnapshot().surfaceField.mode).toBe("meanCurvature"));
    expect(mapped()).toBe(0);
    await click(SIDE);
    await untilDrawn(() => expect(mapped()).toBe(2));
    expect(w.editor.document.getSnapshot().surfaceField.mode).toBe("none");
  });

  describe("with two maps on their way", () => {
    const shown = () => inspectMap() ?? (tool.sources.shown === null ? null : "geodesic");

    /** What the engine is asked by `ask`, to be answered later. */
    async function questionOf(asked: readonly Question[], ask: () => Promise<unknown>): Promise<Question> {
      const n = asked.length;
      await ask();
      await untilDrawn(() => expect(asked).toHaveLength(n + 1));
      return asked[n];
    }

    const answer = (question: Question) =>
      act(async () => {
        question.answer();
        await w.settle();
      });

    async function clickOne(): Promise<void> {
      await act(async () => {
        tool.sources.clear();
        w.editor.openTool("inspectMetrology", "sources");
      });
      await click(UP);
    }

    it("gives the mesh to the one asked for later, whichever is found first", async () => {
      const [distances, qualities] = [hold(w, "geodesicDistances"), hold(w, "triangleQuality")];
      await panel.click('[data-inspect-map-kind="quality"]');
      const geodesic = () => questionOf(distances, clickOne);
      const quality = () => questionOf(qualities, () => press("inspect-map-show"));

      const [first, second] = [await quality(), await geodesic()];
      await answer(second);
      expect(shown()).toBe("geodesic");
      await answer(first);
      expect(shown()).toBe("geodesic");
      for (const before of ["geodesic", "quality"]) {
        expect(shown()).toBe(before);
        const [third, fourth] = [await geodesic(), await quality()];
        await answer(third);
        expect(shown()).toBe("geodesic");
        await answer(fourth);
        expect(shown()).toBe("quality");
      }
    });

    it("shows the one asked for since, and not the former that is looked for again after an edit", async () => {
      const cube = await act(async () => w.addCube("Cube", 1.2));
      const [distances, deviations] = [hold(w, "geodesicDistances"), hold(w, "meshDeviation")];
      const move = (x: number) =>
        act(async () => {
          w.editor.runner.runSync({ label: "Move" }, () =>
            w.store.setPlacement(cube.mesh, { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [x, 0, 0] }),
          );
          await w.settle();
        });
      for (const order of ["again, geodesic", "geodesic, again", "geodesic, clear, again"]) {
        await act(async () => w.editor.openTool("inspectMaps"));
        await answer(await questionOf(deviations, () => press("inspect-map-show")));
        expect(shown(), order).toBe("deviation");
        const again = await questionOf(deviations, () => move((distances.length + 1) / 10));
        const geodesic = await questionOf(distances, clickOne);
        for (const step of order.split(", ")) {
          await (step === "clear" ? press("geodesic-clear") : answer(step === "again" ? again : geodesic));
        }
        expect(shown(), order).toBe(order.includes("clear") ? null : "geodesic");
      }
    });
  });

  it("notes that the accurate way is slow on a large mesh", async () => {
    const note = () => text("[data-geodesic-slow]");
    await panel.click('[data-geodesic-method="heatMethod"]');
    expect(note()).toBeNull();
    // The list's triangle count is the one it was loaded with.
    (ball as { triangles: number }).triangles = 1_046_528;
    await act(async () => w.editor.view.setUnits("in"));
    expect(note()).toContain("1046528");
    await panel.click('[data-geodesic-method="dijkstra"]');
    expect(note()).toBeNull();
  });

  it("reads the path's length, and cuts along a closed loop of a mesh that is not locked", async () => {
    const CUTS = ["path-trim-inside", "path-trim-outside", "path-split"];
    const works = (...actions: readonly string[]) => actions.map((name) => !button(name)!.disabled);
    const length = (unit: LengthUnit) => formatLength(pathLength(path()), unit);
    expect(works("path-undo", "path-close", "path-clear", "path-keep")).toEqual([false, false, false, false]);
    await press("path-pick");
    await click(CAP[0]);
    await untilDrawn(() => expect(pathReads()).toBe("1 point · click the next point"));
    await click(CAP[1], CAP[2]);
    await untilDrawn(() => expect(pathReads()).toBe(`3 points · ${length("mm")}`));
    expect(path()!.legs).toHaveLength(2);
    expect(works("path-close", "path-keep", ...CUTS)).toEqual([true, true, false, false, false]);
    await press("path-undo");
    expect(pathReads()).toBe(`2 points · ${length("mm")}`);
    expect(works("path-close")).toEqual([false]);

    await click(CAP[2], CAP[3]);
    await untilDrawn(() => expect(path()?.points).toHaveLength(4));
    await press("path-close");
    await untilDrawn(() => expect(pathReads()).toBe(`4 points · ${length("mm")} · closed loop`));
    await act(async () => w.editor.view.setUnits("in"));
    expect(pathReads()).toBe(`4 points · ${length("in")} · closed loop`);
    expect(works("path-close", ...CUTS)).toEqual([false, true, true, true]);
    await act(async () => w.editor.document.setMeshLocked(ball.mesh, true));
    expect(works(...CUTS)).toEqual([false, false, false]);
    expect(panel.host.querySelector("[data-locked-note]")).not.toBeNull();
    await act(async () => w.editor.document.setMeshLocked(ball.mesh, false));

    await press("path-trim-inside");
    await untilDrawn(() => expect(text('[data-tool-report="Trim Along Path"]')).toContain("Kept the inside"));
    expect(pathReads()).toBeNull();
    expect(works(...CUTS)).toEqual([false, false, false]);
  });

  it("says that the path is being traced, with a way to stop it, and why it did not go on", async () => {
    const asks = hold(w, "shortestSurfacePath");
    const tracing = () => panel.host.textContent!.includes("Tracing the path...");
    const why = () => text("[data-path-error]");
    await press("path-pick");
    await click(UP);
    await untilDrawn(() => expect(path()?.points).toHaveLength(1));
    expect([tracing(), button("path-cancel")]).toEqual([false, null]);
    await click(SIDE);
    await untilDrawn(() => expect(tracing()).toBe(true));
    await press("path-cancel");
    await untilDrawn(() => expect(tracing()).toBe(false));
    expect([asks[0].signal.aborted, path()?.points.length, why()]).toEqual([true, 1, null]);

    vi.mocked(w.scene.inspect.shortestSurfacePath).mockRejectedValue(new Error("target is not reachable"));
    await click(SIDE);
    await untilDrawn(() => expect(why()).toContain("These points are on separate parts of the mesh"));
  });
});

it("draws the points, the path over the surface and through it, its length, and the iso-lines", async () => {
  const viewport = await openViewport(w, [ball], <SurfacePathLayer />);
  const layer = viewport.scene.children.find((o) => o.children.length === 6)!;
  const [iso, edge, line, through, markers, label] = layer.children as [
    THREE.LineSegments,
    LineSegments2,
    LineSegments2,
    LineSegments2,
    THREE.Group,
    THREE.Sprite,
  ];
  // A line's segments, and none while it is hidden.
  const count = (l: LineSegments2) => (l.visible ? l.geometry.instanceCount : 0);
  const isoLines = () => (iso.visible ? iso.geometry.getAttribute("position").count / 2 : 0);
  const drawn = () => [isoLines(), count(edge), count(line), count(through), markers.children.length, label.visible];
  const nothing = [0, 0, 0, 0, 0, false];
  expect(drawn()).toEqual(nothing);

  await act(async () => w.editor.openTool("inspectMetrology", "path"));
  await click(...CAP.slice(0, 3));
  await untilDrawn(() => expect(path()?.points).toHaveLength(3));
  const segments = path()!.legs.reduce((n, l) => n + l.positions.length / 3 - 1, 0);
  // Just off the surface on both sides, with a wider dark edge under it, and once, faintly, through the mesh.
  // Two balls per point: the dark edge behind, and the point.
  expect(drawn()).toEqual([0, 2 * segments, 2 * segments, segments, 2 * 3, true]);
  expect([line.material.depthTest, through.material.depthTest]).toEqual([true, false]);
  expect(edge.material.linewidth).toBeGreaterThan(line.material.linewidth);
  expect(edge.renderOrder).toBeLessThan(line.renderOrder);
  const { array } = (line.geometry.getAttribute("instanceStart") as THREE.InterleavedBufferAttribute).data;
  expect(Array.from(array.slice(0, 6 * segments))).toEqual(Array.from(pathSegments(path(), 0.002)));
  expect(markers.children[0].position.toArray()).toEqual(path()!.points[0].point);

  await act(async () => {
    tool.sources.setIso({ on: true });
    w.editor.openTool("inspectMetrology", "sources");
  });
  await click(UP);
  await untilDrawn(() => expect(isoLines()).toBeGreaterThan(0));
  expect(isoLines()).toBe(tool.sources.getSnapshot().isoLines!.segments.length / 6);
  expect(markers.children).toHaveLength(2 * 4);
  // They belong to the map: another colouring takes them away, and Show map brings them back.
  const { colours } = tool.sources.getSnapshot().map!;
  await act(async () => w.editor.document.setSurfaceFieldValues({ ...colours, min: 1 }));
  expect(isoLines()).toBe(0);
  await act(async () => tool.sources.show());
  expect(isoLines()).toBeGreaterThan(0);

  // What is replaced is freed, not left to the GPU.
  const freed = vi.fn();
  for (const { geometry } of [iso, line]) {
    geometry.addEventListener("dispose", freed);
  }
  await act(async () => {
    tool.path.clear();
    tool.sources.clear();
  });
  expect(drawn()).toEqual(nothing);
  expect(freed.mock.calls.length).toBeGreaterThanOrEqual(2);
  await viewport.close();
});
