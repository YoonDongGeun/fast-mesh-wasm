// What the points tool does without its panel: it brings in a cloud, thins it
// out, finds its normals, and makes meshes of it. The engine that keeps the
// meshes is in a real Worker, the one for clouds in this thread.
import type { PackedPointCloud } from "fast-mesh-wasm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { unpackPointCloudLocal } from "../../src/engine/packed-point-cloud";
import { PointsTool } from "../../src/features/points/tools/points-tool";
import { computePointCloudBounds, createSyntheticSphereCloud } from "../../src/features/points/ux/point-cloud";
import { allDone, createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

let w: WorkerEditor;
let tool: PointsTool;

beforeEach(async () => {
  w = await createWorkerEditor([PointsTool]);
  tool = w.editor.toolbox.get(PointsTool)!;
});

afterEach(() => {
  vi.restoreAllMocks();
  w.dispose();
});

const cloud = () => w.editor.document.getSnapshot().metrology.pointCloud;
const report = () => tool.getSnapshot().report;
const items = () => w.editor.document.getSnapshot().items;

function putCloud(pointCloud: PackedPointCloud | null): void {
  w.editor.document.setMetrology({ pointCloud });
}

/** A file with a point in each line. */
const file = (name: string, lines: readonly string[]) => ({
  name,
  arrayBuffer: async () => new TextEncoder().encode(lines.join("\n")).buffer as ArrayBuffer,
});
/** So many points along x, 1 mm apart. */
const inLine = (points: number) => Array.from({ length: points }, (_, k) => `${k} 0 0`);

describe("a cloud", () => {
  beforeEach(() => w.editor.document.setMetrology({ showPointCloudOverlay: false }));

  /** Runs what leaves a cloud: it is drawn, and there is nothing to undo. */
  async function expectCloud(run: () => Promise<unknown>, label: string, text: string): Promise<PackedPointCloud> {
    await run();
    await w.settle();
    expect(report()).toMatchObject({ label, text, error: false });
    expect(w.editor.document.getSnapshot().metrology.showPointCloudOverlay).toBe(true);
    expect(w.counts()).toEqual(allDone());
    return cloud()!;
  }

  it("comes from a file", async () => {
    const run = () => tool.commands.load.execute(file("scan.xyz", inLine(7)));
    expect((await expectCloud(run, "Load Point Cloud", "7 points from scan.xyz")).count).toBe(7);
  });

  it("comes from a mesh, a locked one too, with normals", async () => {
    const box = w.addCube("Box", 2, [9, 0, 0]);
    await w.settle();
    w.editor.document.setMeshLocked(box.mesh, true);
    await tool.commands.sampleMesh.execute();
    const found = cloud()!;
    expect(found.hasNormals).toBe(true);
    // Where the mesh is in the world, and not at its corners only.
    expect(found.count).toBeGreaterThan(100);
    expect(computePointCloudBounds(found)).toEqual({ min: [7, -2, -2], max: [11, 2, 2] });
    expect(report()).toMatchObject({ label: "Sample Active Mesh", text: `${found.count} points from Box` });
  });

  it("is a sphere made up for a try", async () => {
    expect(tool.commands.sampleMesh.canExecute()).toBe(false);
    const run = () => tool.commands.sampleSphere.execute();
    expect((await expectCloud(run, "Sample Synthetic Cloud", "256 points on a sphere")).count).toBe(256);
  });

  it("loses the points that are away from the others", async () => {
    const lines = Array.from({ length: 60 }, (_, k) => `${Math.cos(k)} ${Math.sin(k)} ${k / 60}`);
    const load = () => tool.commands.load.execute(file("scan.xyz", [...lines, "50 50 50"]));
    await load();
    const kept = await expectCloud(() => tool.commands.filterSor.execute(), "SOR", "kept 60 of 61 points");
    expect(kept.count).toBe(60);
    await load();
    tool.set({ rorRadius: 1, rorMinNeighbors: 2 });
    await expectCloud(() => tool.commands.filterRor.execute(), "ROR", "kept 60 of 61 points");
  });

  it("keeps one point in each voxel", async () => {
    await tool.commands.load.execute(file("line.xyz", inLine(10)));
    tool.set({ voxelSize: 5 });
    await tool.commands.downsample.execute();
    const { count } = cloud()!;
    expect(count).toBeLessThan(5);
    expect(report()).toMatchObject({ label: "Voxel Downsample", text: `10 → ${count} points` });
  });

  it("gets normals, each by as many of its neighbours as there are", async () => {
    await tool.commands.load.execute(file("line.xyz", inLine(6)));
    expect(cloud()!.hasNormals).toBe(false);
    const run = () => tool.commands.estimateNormals.execute();
    expect((await expectCloud(run, "Estimate Normals", "for 6 points, each by 5 neighbours")).hasNormals).toBe(true);
  });

  it("stays as it was when something fails, and says why", async () => {
    putCloud(createSyntheticSphereCloud(64, 1));
    const before = cloud();
    const broken = { name: "scan.xyz", arrayBuffer: () => Promise.reject(new Error("the disk is gone")) };
    await tool.commands.load.execute(broken);
    expect(report()).toMatchObject({ label: "Load Point Cloud", text: "the disk is gone", error: true });
    expect(cloud()).toBe(before);
  });

  it("is taken away with what was said of it, but not from a command that runs", async () => {
    await tool.commands.sampleSphere.execute();
    let finish = () => {};
    const arrayBuffer = () => new Promise<ArrayBuffer>((resolve) => (finish = () => resolve(new ArrayBuffer(0))));
    const loading = tool.commands.load.execute({ name: "scan.xyz", arrayBuffer });
    tool.clear();
    expect(cloud()!.count).toBe(256);
    finish();
    await loading;
    await tool.commands.sampleSphere.execute();
    tool.clear();
    expect([cloud(), report()]).toEqual([null, null]);
  });
});

it("asks for as many points as each of them needs", () => {
  const { filterSor, filterRor, downsample, estimateNormals, reconstruct, hull } = tool.commands;
  const commands = [filterRor, downsample, filterSor, estimateNormals, reconstruct, hull];
  const can = () => commands.map((command) => command.canExecute());
  expect(can()).toEqual(commands.map(() => false));
  for (const [count, needs] of [1, 2, 3, 4].map((n) => [n, [1, 1, 2, 3, 4, 4]] as const)) {
    putCloud({ ...createSyntheticSphereCloud(12, 1), count } as PackedPointCloud);
    expect(can(), `${count} points`).toEqual(needs.map((least) => count >= least));
  }
});

it("keeps to numbers that the engine takes, whatever is typed", () => {
  const set = (change: Parameters<PointsTool["set"]>[0]) => {
    tool.set(change);
    const now = tool.getSnapshot();
    return Object.keys(change).map((key) => now[key as keyof typeof change]);
  };
  expect(set({ sorK: 3.6, normalsK: 8.2, reconstructK: 9.5, rorMinNeighbors: 2.4 })).toEqual([4, 8, 10, 2]);
  expect(set({ sorK: 0, normalsK: 1, reconstructK: Number.NaN, rorMinNeighbors: -3 })).toEqual([1, 3, 3, 0]);
  expect(set({ sorStdRatio: -1, rorRadius: 0, voxelSize: -2 })).toEqual([0.01, 0.001, 0.001]);
  expect(set({ reconstructVoxelSize: 0, reconstructBallRadius: 0.5 })).toEqual([0.001, 0.5]);
});

describe("a mesh made of the cloud", () => {
  const rows = () => w.editor.view.getSnapshot().historyStack.steps.map(({ label, detail }) => [label, detail]);

  it("is the surface through its points, under the name that is typed", async () => {
    putCloud(createSyntheticSphereCloud(256, 1));
    const asked = vi.spyOn(w.scene.inspect, "reconstructPointCloud");
    tool.set({ reconstructName: " Ball ", reconstructVoxelSize: 0.3, reconstructK: 9 });
    await tool.commands.reconstruct.execute();
    await w.settle();
    expect(asked.mock.lastCall![1]).toMatchObject({ method: "implicitMlsMarchingCubes", voxelSize: 0.3, kNeighbors: 9 });
    const [ball] = items();
    expect(ball.name).toBe("Ball");
    expect(w.editor.selectedMesh).toBe(ball.mesh);
    expect(rows()).toEqual([["Reconstruct Surface", "Ball"]]);
    const text = `Added Ball, ${ball.triangles.toLocaleString("en")} triangles`;
    expect(report()).toMatchObject({ label: "Reconstruct Surface", text, error: false });
    w.editor.undo();
    await w.settle();
    expect(items()).toEqual([]);
    expect(cloud()!.count).toBe(256);
  });

  it("gets normals first where the cloud has none, and a name where none is typed", async () => {
    tool.set({ reconstructMethod: "bpa", reconstructBallRadius: 0.4, reconstructName: " " });
    const { positions } = unpackPointCloudLocal(createSyntheticSphereCloud(200, 1));
    const lines = Array.from({ length: 200 }, (_, k) => positions.slice(3 * k, 3 * k + 3).join(" "));
    await tool.commands.load.execute(file("ball.xyz", lines));
    expect(cloud()!.hasNormals).toBe(false);
    const asked = vi.spyOn(w.scene.inspect, "reconstructPointCloud");
    await tool.commands.reconstruct.execute();
    await w.settle();
    expect(asked.mock.lastCall![1]).toMatchObject({ method: "ballPivoting", ballRadius: 0.4 });
    expect(items().map((i) => i.name)).toEqual(["Reconstructed (bpa)"]);
    expect(cloud()!.hasNormals).toBe(true);
  });

  it("is the hull around its points", async () => {
    putCloud(createSyntheticSphereCloud(256, 1));
    const before = cloud();
    await tool.commands.hull.execute();
    await w.settle();
    expect(rows()).toEqual([["Point Cloud Hull", "Point cloud hull"]]);
    expect(report()?.text).toMatch(/^Point cloud hull: 256 vertices, \d+ triangles from 256 points$/);
    expect(cloud()).toBe(before);
  });
});
