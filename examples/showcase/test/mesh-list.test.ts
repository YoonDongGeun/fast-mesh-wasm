// The mesh list's pure parts: the triangle count of an index buffer, and the
// count as printed.
import { describe, expect, it } from "vitest";
import { countTriangles, formatCount } from "../src/features/home/ux/mesh-list";

describe("mesh list", () => {
  it("counts_triangles_skipping_removed_ones", () => {
    expect(countTriangles(new Uint32Array([0, 1, 2, 0, 0, 0, 2, 3, 0]))).toBe(2);
    expect(countTriangles(new Uint32Array([]))).toBe(0);
    expect(countTriangles(new Uint32Array([0, 0, 0]))).toBe(0);
  });

  it("formats_counts_in_millions_past_a_million", () => {
    expect(formatCount(12_288)).toBe("12,288");
    expect(formatCount(999_999)).toBe("999,999");
    expect(formatCount(1_050_000)).toBe("1.05 M");
  });
});
