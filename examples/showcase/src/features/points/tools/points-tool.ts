// Point clouds (#234): one comes from a file, off a mesh, or as a sphere to try
// things on. It is thinned out, gets normals, and meshes are made of it: the
// surface through its points, or their hull. The cloud is the document's.
import type { PackedPointCloud, SurfaceReconstructMethod } from "fast-mesh-wasm";
import type { Editor } from "../../../editor-core/editor";
import { EditorTool } from "../../../editor-core/editor-tool";
import { localWasm } from "../../../engine/local-wasm";
import { runConvexHull } from "../../../engine/workbench-ops";
import { describeHull } from "../../../shared/domain/repair-metrics";
import { createSyntheticSphereCloud, parsePointCloudFileContent, sampleMeshToPointCloud } from "../ux/point-cloud";

export type ReconstructMethod = "poisson" | "bpa";

const ENGINE_METHODS: Record<ReconstructMethod, SurfaceReconstructMethod> = {
  poisson: "implicitMlsMarchingCubes",
  bpa: "ballPivoting",
};

export interface PointsSettings {
  /** SOR: a point is held against so many neighbours, and may be so many deviations farther from them than most. */
  readonly sorK: number;
  readonly sorStdRatio: number;
  /** ROR: a point needs so many neighbours within the radius (mm). */
  readonly rorRadius: number;
  readonly rorMinNeighbors: number;
  readonly voxelSize: number;
  /** By how many neighbours the normal of a point is found. */
  readonly normalsK: number;
  readonly reconstructMethod: ReconstructMethod;
  /** How fine (mm) the surface is by "poisson", and how large the ball is by "bpa". */
  readonly reconstructVoxelSize: number;
  readonly reconstructBallRadius: number;
  readonly reconstructK: number;
  readonly reconstructName: string;
}

/** A whole number that is not below `least`, whatever was typed. */
const whole = (typed: number, least: number) => Math.max(least, Math.round(typed || least));
/** The shortest length (mm) that the engine takes. */
const SHORTEST = 0.001;

/** What the tool needs of a file. */
export type CloudFile = Pick<File, "name" | "arrayBuffer">;

const countOf = ({ count }: { readonly count: number }) => count.toLocaleString("en");
const kept = (after: PackedPointCloud, before: PackedPointCloud) => `kept ${countOf(after)} of ${countOf(before)} points`;

export class PointsTool extends EditorTool<PointsSettings> {
  readonly id = "points";
  override readonly commands = {
    load: this.command({
      label: "Load Point Cloud",
      on: (_settings, file: CloudFile) => file,
      undoable: false,
      run: async (file) => {
        const cloud = await parsePointCloudFileContent(file.name, new Uint8Array(await file.arrayBuffer()));
        this.#put(cloud);
        return { text: `${countOf(cloud)} points from ${file.name}` };
      },
    }),
    sampleMesh: this.command({
      label: "Sample Active Mesh",
      undoable: false,
      run: async ({ mesh, name }) => {
        const cloud = sampleMeshToPointCloud(this.scene, mesh);
        this.#put(cloud);
        return { text: `${countOf(cloud)} points from ${name}` };
      },
    }),
    sampleSphere: this.command({
      label: "Sample Synthetic Cloud",
      on: () => ({ count: 256, radius: 1 }),
      undoable: false,
      run: async ({ count, radius }) => {
        const cloud = createSyntheticSphereCloud(count, radius);
        this.#put(cloud);
        return { text: `${countOf(cloud)} points on a sphere` };
      },
    }),
    /** Statistical outlier removal: leaves out the points that are farther from their neighbours than most. */
    filterSor: this.command({
      label: "SOR",
      on: () => this.#cloud(2),
      undoable: false,
      run: async (cloud, { sorK, sorStdRatio }) => {
        const { pointCloudSor } = await localWasm();
        const { cloud: left } = pointCloudSor(cloud, Math.min(cloud.count - 1, sorK), sorStdRatio);
        this.#put(left);
        return { text: kept(left, cloud) };
      },
    }),
    /** Radius outlier removal: leaves out the points with too few others around them. */
    filterRor: this.command({
      label: "ROR",
      on: () => this.#cloud(1),
      undoable: false,
      run: async (cloud, { rorRadius, rorMinNeighbors }) => {
        const { pointCloudRor } = await localWasm();
        const { cloud: left } = pointCloudRor(cloud, rorRadius, rorMinNeighbors);
        this.#put(left);
        return { text: kept(left, cloud) };
      },
    }),
    downsample: this.command({
      label: "Voxel Downsample",
      on: () => this.#cloud(1),
      undoable: false,
      run: async (cloud, { voxelSize }) => {
        const { pointCloudVoxelDownsample } = await localWasm();
        const left = pointCloudVoxelDownsample(cloud, voxelSize);
        this.#put(left);
        return { text: `${countOf(cloud)} → ${countOf(left)} points` };
      },
    }),
    estimateNormals: this.command({
      label: "Estimate Normals",
      on: () => this.#cloud(3),
      undoable: false,
      run: async (cloud, { normalsK }) => {
        const { pointCloudEstimateNormals } = await localWasm();
        const k = Math.max(3, Math.min(cloud.count - 1, normalsK));
        const next = pointCloudEstimateNormals(cloud, k);
        this.#put(next);
        return { text: `for ${countOf(next)} points, each by ${k} neighbours` };
      },
    }),
    /** Adds the surface through the points as a new mesh. The cloud gets normals for that if it has none. */
    reconstruct: this.command({
      label: "Reconstruct Surface",
      on: ({ reconstructName, reconstructMethod }) => {
        const cloud = this.#cloud(4);
        const name = reconstructName.trim() || `Reconstructed (${reconstructMethod})`;
        return cloud === null ? null : { cloud, name };
      },
      detail: ({ name }) => name,
      changes: () => [],
      run: async ({ cloud, name }, settings, { signal }) => {
        const { document, store } = this.editor;
        const kNeighbors = Math.min(cloud.count - 1, settings.reconstructK);
        const withNormals = cloud.hasNormals
          ? cloud
          : (await localWasm()).pointCloudEstimateNormals(cloud, kNeighbors);
        const mesh = await this.scene.inspect.reconstructPointCloud(withNormals, {
          method: ENGINE_METHODS[settings.reconstructMethod],
          voxelSize: settings.reconstructVoxelSize,
          ballRadius: settings.reconstructBallRadius,
          kNeighbors,
          normals: true,
        });
        if (signal.aborted) {
          return;
        }
        const item = document.adoptSceneMesh(store, mesh, name);
        this.editor.select(item.mesh);
        store.commitFrame();
        this.#put(withNormals);
        return { value: item, text: `Added ${item.name}, ${item.triangles.toLocaleString("en")} triangles` };
      },
    }),
    /** Adds the smallest convex mesh around the points. */
    hull: this.command({
      label: "Point Cloud Hull",
      on: () => this.#cloud(4),
      detail: () => "Point cloud hull",
      changes: () => [],
      run: async (points) => {
        const { document, store } = this.editor;
        const done = await runConvexHull({ store, app: document, name: "Point cloud hull", points });
        return { value: done.item, text: describeHull({ ...done, name: done.item.name }) };
      },
    }),
  };

  constructor(editor: Editor) {
    super(editor, {
      sorK: 12,
      sorStdRatio: 2,
      rorRadius: 0.5,
      rorMinNeighbors: 4,
      voxelSize: 0.15,
      normalsK: 12,
      reconstructMethod: "poisson",
      reconstructVoxelSize: 0.25,
      reconstructBallRadius: 0.35,
      reconstructK: 12,
      reconstructName: "Reconstructed Surface",
    });
  }

  /** What is typed is held to what the engine takes. */
  set(change: Partial<PointsSettings>): void {
    const typed = { ...this.getSnapshot(), ...change };
    this.patch({
      ...change,
      sorK: whole(typed.sorK, 1),
      sorStdRatio: Math.max(0.01, typed.sorStdRatio || 1),
      rorRadius: Math.max(SHORTEST, typed.rorRadius),
      rorMinNeighbors: whole(typed.rorMinNeighbors, 0),
      voxelSize: Math.max(SHORTEST, typed.voxelSize),
      normalsK: whole(typed.normalsK, 3),
      reconstructVoxelSize: Math.max(SHORTEST, typed.reconstructVoxelSize),
      reconstructBallRadius: Math.max(SHORTEST, typed.reconstructBallRadius),
      reconstructK: whole(typed.reconstructK, 3),
    });
  }

  /** Takes the cloud away; not while a command runs, for one may yet come of that. */
  clear(): void {
    if (!this.editor.runner.busy) {
      this.clearReport();
      this.editor.document.setMetrology({ pointCloud: null });
    }
  }

  /** The cloud there is, if it has so many points. */
  #cloud(least: number): PackedPointCloud | null {
    const { pointCloud } = this.editor.document.getSnapshot().metrology;
    return pointCloud !== null && pointCloud.count >= least ? pointCloud : null;
  }

  #put(pointCloud: PackedPointCloud): void {
    this.editor.document.setMetrology({ pointCloud, showPointCloudOverlay: true });
  }
}
