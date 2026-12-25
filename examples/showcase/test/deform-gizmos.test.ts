// Where the deform tool's markers go and how big they are (#193).
import type { FfdFrameData } from "fast-mesh-wasm";
import { describe, expect, it } from "vitest";
import {
  anchorPoints,
  controlPointRadius,
  handlePairs,
  isDisplaced,
  markerRadius,
} from "../src/features/sculpt/ux/deform-gizmos";

const frame = (...halfExtents: [number, number, number]): FfdFrameData => ({
  center: [0, 0, 0],
  axes: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  halfExtents,
});

describe("the balls of a cage", () => {
  it("are_sized_to_the_cage_with_a_floor", () => {
    expect(controlPointRadius({ frame: frame(1, 2, 0.5) })).toBeCloseTo(0.09, 9);
    expect(controlPointRadius({ frame: frame(0.1, 0.1, 0.1) })).toBe(0.015);
  });

  it("know_which_one_was_moved", () => {
    const offsets = Float64Array.of(0, 0, 0, 0, -0.2, 0, 1e-9, 0, 0);
    expect([0, 1, 2].map((k) => isDisplaced({ offsets }, k))).toEqual([false, true, false]);
  });
});

describe("the balls on vertices", () => {
  const positions = Float32Array.from([-1, 0, 0, 1, 0, 0, 0, 1, 0]);

  it("are_where_the_vertices_are_and_leave_out_numbers_that_are_none", () => {
    expect(anchorPoints(positions, [0, 9, -1])).toEqual([[-1, 0, 0]]);
    const handles = [
      { vertex: 2, target: [0, 2, 0] as [number, number, number] },
      { vertex: 4, target: [5, 5, 5] as [number, number, number] },
    ];
    expect(handlePairs(positions, handles)).toEqual([{ from: [0, 1, 0], to: [0, 2, 0] }]);
  });

  it("are_sized_to_the_mesh_with_a_floor", () => {
    expect(markerRadius(2)).toBeCloseTo(0.05, 9);
    expect(markerRadius(0.1)).toBe(0.015);
  });
});
