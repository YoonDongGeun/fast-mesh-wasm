// The free-form solvers' inputs and outputs (#193): the options from the tool's
// settings, the Kelvinlet loads from the panel and from a pull in the viewport,
// the vertices that the panel holds and pulls, what a deformation leaves where it
// is, and the report line.
import type { FreeformReport } from "fast-mesh-wasm";
import { describe, expect, it } from "vitest";
import { liveVertices } from "../src/engine/ops/live-triangles";
import { type PinBox, protectionOf } from "../src/features/sculpt/ux/deform-protection";
import { NO_RIG, withAnchors, withHandle } from "../src/features/sculpt/ux/deform-rig";
import { DEFAULT_DEFORM } from "../src/features/sculpt/ux/deform-settings";
import {
  anchorPins,
  arapOptions,
  bottomBandAnchors,
  buildKelvinletLoad,
  buildKelvinletLoadFromDrag,
  formatError,
  formatFreeformReport,
  handleTargetFromDelta,
  kelvinletOptions,
} from "../src/features/sculpt/ux/deform-solve";

/** A 5 x 5 grid in the XY plane over [-1, 1], row by row from y = -1. */
function grid(): Float32Array {
  const out = new Float32Array(25 * 3);
  for (let iy = 0; iy < 5; iy++) {
    for (let ix = 0; ix < 5; ix++) {
      const v = iy * 5 + ix;
      out[v * 3] = -1 + ix * 0.5;
      out[v * 3 + 1] = -1 + iy * 0.5;
    }
  }
  return out;
}

const report = (contacts: number): FreeformReport => ({
  verticesEvaluated: 25,
  verticesMoved: 7,
  maxDisplacement: 0.123456,
  iterations: 3,
  converged: true,
  selfCollisionContactsResolved: contacts,
});

describe("deform solver plumbing", () => {
  it("formats_the_report_and_errors", () => {
    expect(formatFreeformReport("FFD", report(0))).toBe("FFD: moved 7/25 verts, max disp 0.1235");
    expect(formatFreeformReport("XPBD", report(4))).toBe(
      "XPBD: moved 7/25 verts, max disp 0.1235, 4 self-collisions resolved",
    );
    expect(formatError(new Error("boom"))).toBe("boom");
    expect(formatError("plain")).toBe("plain");
  });

  it("builds_arap_and_kelvinlet_options_from_the_settings", () => {
    const { arap, kelvinlet } = DEFAULT_DEFORM;
    const handles = [{ vertex: 7, target: [1, 2, 3] as [number, number, number] }];
    const protect = { vertices: Uint32Array.from([2]) };
    expect(arapOptions(arap, { anchors: [0, 3], handles }, protect)).toEqual({
      anchors: [{ vertex: 0 }, { vertex: 3 }],
      handles,
      weights: "cotangent",
      iterations: 15,
      protect,
    });
    const load = { kind: "grab" as const, force: [0, 1, 0] as [number, number, number] };
    const mirrored = { ...kelvinlet, symmetry: { x: false, y: true, z: false } };
    expect(kelvinletOptions(mirrored, [1, 0, 0], load, undefined)).toEqual({
      center: [1, 0, 0],
      load,
      epsilon: 0.4,
      nu: 0.35,
      scale: "bi",
      symmetry: { x: false, y: true, z: false },
      protect: undefined,
    });
  });
});

describe("kelvinlet loads", () => {
  it("maps_the_panel_inputs_per_kind", () => {
    const force: [number, number, number] = [0.1, 0.2, 0.3];
    expect(buildKelvinletLoad("grab", force, 0.5)).toEqual({ kind: "grab", force });
    expect(buildKelvinletLoad("twist", force, 0.5)).toEqual({ kind: "twist", torque: force });
    expect(buildKelvinletLoad("scale", force, 0.5)).toEqual({ kind: "scale", magnitude: 0.5 });
    expect(buildKelvinletLoad("pinch", force, 0.5)).toEqual({
      kind: "pinch",
      forceDipole: [
        [0.1, 0, 0],
        [0, 0.2, 0],
        [0, 0, 0.3],
      ],
    });
  });

  it("maps_a_pull_per_kind", () => {
    expect(buildKelvinletLoadFromDrag("grab", [0.3, 0.4, 0])).toEqual({ kind: "grab", force: [0.3, 0.4, 0] });
    expect(buildKelvinletLoadFromDrag("twist", [0.3, 0.4, 0])).toEqual({ kind: "twist", torque: [0.6, 0.8, 0] });
    expect(buildKelvinletLoadFromDrag("pinch", [1, 2, 3])).toEqual({
      kind: "pinch",
      forceDipole: [
        [1, 0, 0],
        [0, 2, 0],
        [0, 0, 3],
      ],
    });
  });

  it("signs_a_scale_pull_by_its_x_plus_y", () => {
    const magnitude = (delta: [number, number, number]) => {
      const load = buildKelvinletLoadFromDrag("scale", delta);
      return load.kind === "scale" ? load.magnitude : NaN;
    };
    expect(magnitude([0.3, 0.4, 0])).toBeCloseTo(0.5, 9);
    expect(magnitude([-0.3, -0.4, 0])).toBeCloseTo(-0.5, 9);
    expect(magnitude([-0.3, 0.3, 0])).toBeCloseTo(Math.hypot(0.3, 0.3), 9);
  });
});

describe("deform vertex picks", () => {
  it("pins_the_lowest_fifth_and_keeps_the_top_vertex", () => {
    const all = [...Array(25).keys()];
    expect(bottomBandAnchors(grid(), all)).toEqual({ pinned: [0, 1, 2, 3, 4], topVertex: 24 });
    // Only of the vertices that are there.
    expect(bottomBandAnchors(grid(), all.slice(7, 23))).toEqual({ pinned: [7, 8, 9], topVertex: 22 });
    expect(bottomBandAnchors(grid(), [])).toBeNull();
  });

  it("holds_a_vertex_or_pulls_it_whichever_was_last", () => {
    const pull = (vertex: number, x: number) => ({ vertex, target: [x, 0, 0] as [number, number, number] });
    const held = withAnchors(NO_RIG, [4, 5]);
    const pulled = withHandle(withHandle(held, pull(5, 1)), pull(6, 2));
    expect(pulled).toEqual({ lattice: null, anchors: [4], handles: [pull(5, 1), pull(6, 2)] });
    expect(withHandle(pulled, pull(5, 3)).handles).toEqual([pull(6, 2), pull(5, 3)]);
    expect(withAnchors(pulled, [6])).toEqual({ lattice: null, anchors: [6], handles: [pull(5, 1)] });
  });

  it("targets_a_handle_by_delta_and_rejects_out_of_range", () => {
    const positions = Float32Array.from([1, 2, 3, 4, 5, 6]);
    expect(handleTargetFromDelta(positions, 1, [0.5, 0, -1])).toEqual([4.5, 5, 5]);
    expect(() => handleTargetFromDelta(positions, 2, [0, 0, 0])).toThrow("Vertex 2 is out of range.");
    expect(() => handleTargetFromDelta(positions, -1, [0, 0, 0])).toThrow("Vertex -1 is out of range.");
  });

  it("pins_in_range_anchors_where_they_are", () => {
    const positions = Float32Array.from([1, 2, 3, 4, 5, 6]);
    expect(anchorPins(positions, [1, 5, 0])).toEqual([
      { vertex: 1, target: [4, 5, 6] },
      { vertex: 0, target: [1, 2, 3] },
    ]);
  });
});

describe("what is protected", () => {
  // Two triangles of the grid, and a slot from which one was removed.
  const mesh = { positions: grid, indices: () => [0, 1, 6, 0, 0, 0, 22, 23, 24] };
  const box = (min: PinBox["min"], max: PinBox["max"]): PinBox => ({ min, max });
  const held = (...args: [masked: number[], box: PinBox | null]) => {
    const protect = protectionOf(mesh, ...args);
    return protect === undefined ? null : [Array.from(protect.vertices), Array.from(protect.weights!)];
  };

  it("are_the_masked_vertices_and_those_in_the_box_each_once_with_weight_zero", () => {
    expect(held([], null)).toBeNull();
    expect(held([24, 6], null)).toEqual([[6, 24], [0, 0]]);
    expect(held([24], box([-9, 0.5, -1], [9, 9, 1]))).toEqual([[22, 23, 24], [0, 0, 0]]);
    // The corners in any order, and with nothing in it.
    expect(held([6], box([-0.5, -0.5, 1], [-1, -1, -1]))).toEqual([[0, 1, 6], [0, 0, 0]]);
    expect(held([], box([5, 5, 5], [6, 6, 6]))).toBeNull();
  });

  it("are_only_vertices_that_are_there", () => {
    expect(Array.from(liveVertices(mesh.indices()))).toEqual([0, 1, 6, 22, 23, 24]);
    expect(held([5, 6, 7], null)).toEqual([[6], [0]]);
    expect(held([], box([-9, -9, -9], [9, 9, 9]))?.[0]).toEqual([0, 1, 6, 22, 23, 24]);
  });
});
