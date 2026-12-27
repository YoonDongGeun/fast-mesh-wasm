// The Modeling panel's pure behaviour: the cut slider range, the hollow
// request and the print-prep report lines.
import { describe, expect, it } from "vitest";
import { describeDrainResult } from "../src/features/mesh-edit/ux/drain-hole";
import { describeHollowResult, hollowOptionsFrom } from "../src/features/mesh-edit/ux/hollow";
import { cutRangeAlong } from "../src/features/mesh-edit/tools/plane-cut-tool";

describe("Plane Cut", () => {
  it("pads the cut slider range a quarter of the extent (at least 1) along the axis", () => {
    const ext = { min: [0, -2, 10], max: [8, 2, 10.5], extents: [8, 4, 0.5] } as never;
    expect(cutRangeAlong(ext, "x")).toEqual([-2, 10]);
    expect(cutRangeAlong(ext, "y")).toEqual([-3, 3]);
    expect(cutRangeAlong(ext, "z")).toEqual([9, 11.5]);
    // A custom normal uses the z range.
    expect(cutRangeAlong(ext, "custom")).toEqual([9, 11.5]);
  });
});

describe("print prep", () => {
  it("builds the hollow request from the panel's fields", () => {
    const fields = { wallMm: 1.5, backend: "bvhSdf" as const, voxelSizeText: "", maxVoxels: 524288, capInnerShell: false };
    expect(hollowOptionsFrom(fields)).toEqual({ wallThickness: 1.5, backend: "bvhSdf", maxVoxels: 524288 });
    expect(hollowOptionsFrom({ ...fields, wallMm: 0, voxelSizeText: " 0.8 ", capInnerShell: true })).toEqual({
      wallThickness: 0.1,
      backend: "bvhSdf",
      voxelSize: 0.8,
      maxVoxels: 524288,
      maxCavityTriangles: 12000,
    });
    expect(hollowOptionsFrom({ ...fields, voxelSizeText: "-1" })).not.toHaveProperty("voxelSize");
    expect(hollowOptionsFrom({ ...fields, voxelSizeText: "auto" })).not.toHaveProperty("voxelSize");
  });

  it("reports hollow and drain hole runs on one line", () => {
    expect(
      describeHollowResult({
        beforeTriangles: 12,
        afterTriangles: 40,
        report: { cavitiesCreated: 1, cavityTriangles: 28, cavityVolume: 12.345 },
      } as never),
    ).toBe("12 -> 40 tris · 1 cavity (28 cavity tris, 12.3 mm3)");
    const drain = { beforeTriangles: 40, afterTriangles: 72, report: { holesPunched: 1 } };
    expect(describeDrainResult({ ...drain, plugs: [] } as never)).toBe("40 -> 72 tris (1 hole)");
    expect(describeDrainResult({ ...drain, plugs: [{ __mesh: 5 }] } as never)).toBe("40 -> 72 tris (1 hole · 1 plug adopted)");
  });
});
