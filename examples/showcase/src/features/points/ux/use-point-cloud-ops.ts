// The points panel's op sequences (#234): load a cloud from a file, the
// active mesh or a synthetic sphere; filter it (statistical and radius
// outlier removal, voxel downsampling); estimate normals; reconstruct
// a surface mesh that joins the scene; and add the cloud's convex hull as a
// new mesh (one edit each). Every result replaces the cloud in the app's
// metrology state with a one-line report.
import type { MeshHandle, PackedPointCloud, SurfaceReconstructMethod } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import { useState } from "react";
import type { Item } from "../../../editor-core/document/types";
import { useCommandRunner, useEditor } from "../../../editor-core/react";
import { ensureWave6Wasm } from "../../../engine/wave6-wasm-lazy";
import { runConvexHull } from "../../../engine/workbench-ops";
import { describeHull } from "../../../editor-core/commands";
import { selectMesh } from "../../../shared/domain/selection";
import { createSyntheticSphereCloud, parsePointCloudFileContent, sampleMeshToPointCloud } from "./point-cloud";

const RECONSTRUCT = "Reconstruct Surface";
const HULL = "Point Cloud Hull";

export type ReconstructUiMethod = "poisson" | "bpa";

const RECONSTRUCT_METHOD_MAP: Record<ReconstructUiMethod, SurfaceReconstructMethod> = {
  poisson: "implicitMlsMarchingCubes",
  bpa: "ballPivoting",
};

/**
 * The points panel's parameters, busy and error state, and op handlers.
 * The parameter setters clamp what was typed (counts round to integers,
 * lengths stay positive) the way the inputs always have.
 */
export function usePointCloudOps(store: SceneStore, activeItem: Item | null, cloud: PackedPointCloud | null) {
  const { document, runner } = useEditor();
  const command = useCommandRunner();
  const [sorK, setSorK] = useState(12);
  const [sorStdRatio, setSorStdRatio] = useState(2.0);
  const [rorRadius, setRorRadius] = useState(0.5);
  const [rorMinNeighbors, setRorMinNeighbors] = useState(4);
  const [voxelSize, setVoxelSize] = useState(0.15);
  const [normalsK, setNormalsK] = useState(12);
  const [reconstructMethod, setReconstructMethod] = useState<ReconstructUiMethod>("poisson");
  const [reconstructVoxelSize, setReconstructVoxelSize] = useState(0.25);
  const [reconstructBallRadius, setReconstructBallRadius] = useState(0.35);
  const [reconstructK, setReconstructK] = useState(12);
  const [reconstructName, setReconstructName] = useState("Reconstructed Surface");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canReconstruct = typeof store?.scene?.inspect?.reconstructPointCloud === "function";
  const canHull = typeof (store?.scene as { convexHullOfPoints?: unknown } | undefined)?.convexHullOfPoints === "function";

  const commitCloud = (nextCloud: PackedPointCloud | null, report: string | null) => {
    document.setMetrology((prev) => ({
      ...prev,
      pointCloud: nextCloud,
      showPointCloudOverlay: nextCloud !== null ? true : prev.showPointCloudOverlay,
      pointCloudReport: report,
    }));
  };

  const onFileSelected = async (file: File | undefined) => {
    if (file === undefined) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const parsed = await parsePointCloudFileContent(file.name, bytes);
      commitCloud(parsed, `Loaded ${parsed.count.toLocaleString()} points from ${file.name}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onSampleActiveMesh = async () => {
    if (activeItem === null) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const maybeAsyncCustom = (
        store.scene.inspect as { meshToPointCloud?: (m: MeshHandle) => PackedPointCloud | Promise<PackedPointCloud> } | undefined
      )?.meshToPointCloud;
      const sampled =
        typeof maybeAsyncCustom === "function"
          ? await Promise.resolve(maybeAsyncCustom(activeItem.mesh))
          : sampleMeshToPointCloud(store.scene, activeItem.mesh);
      commitCloud(sampled, `Sampled ${sampled.count.toLocaleString()} points from ${activeItem.name}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onSampleSynthetic = () => {
    setError(null);
    const synthetic = createSyntheticSphereCloud(256, 1);
    commitCloud(synthetic, `Generated synthetic sphere cloud (${synthetic.count} points)`);
  };

  const onFilterSor = async () => {
    if (cloud === null || cloud.count === 0) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { pointCloudSor } = await ensureWave6Wasm();
      const k = Math.max(1, Math.min(cloud.count - 1, Math.round(sorK)));
      const res = pointCloudSor(cloud, k, Math.max(0.01, sorStdRatio));
      commitCloud(
        res.cloud,
        `SOR kept ${res.report.keptCount} / ${cloud.count} (removed ${res.report.removedCount})`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onFilterRor = async () => {
    if (cloud === null || cloud.count === 0) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { pointCloudRor } = await ensureWave6Wasm();
      const res = pointCloudRor(cloud, Math.max(1e-4, rorRadius), Math.max(0, Math.round(rorMinNeighbors)));
      commitCloud(
        res.cloud,
        `ROR kept ${res.report.keptCount} / ${cloud.count} (removed ${res.report.removedCount})`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onVoxelDownsample = async () => {
    if (cloud === null || cloud.count === 0) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { pointCloudVoxelDownsample } = await ensureWave6Wasm();
      const next = pointCloudVoxelDownsample(cloud, Math.max(1e-4, voxelSize));
      commitCloud(next, `Voxel downsampled ${cloud.count} -> ${next.count} points`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onEstimateNormals = async () => {
    if (cloud === null || cloud.count < 3) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { pointCloudEstimateNormals } = await ensureWave6Wasm();
      const k = Math.max(3, Math.min(cloud.count - 1, Math.round(normalsK)));
      const next = pointCloudEstimateNormals(cloud, k);
      commitCloud(next, `Estimated normals (k=${k}) on ${next.count} points`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onError = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  /** Adds the surface through the cloud as a new mesh, and selects it. */
  const onReconstruct = async () => {
    const inspect = store.scene.inspect;
    if (cloud === null || cloud.count === 0 || !inspect?.reconstructPointCloud) {
      return;
    }
    setError(null);
    const name = reconstructName.trim() || `Reconstructed (${reconstructMethod})`;
    await runner.run({ label: RECONSTRUCT, detail: name, onError }, async () => {
      const k = Math.max(3, Math.min(Math.max(3, cloud.count - 1), Math.round(reconstructK)));
      const workingCloud = cloud.hasNormals ? cloud : (await ensureWave6Wasm()).pointCloudEstimateNormals(cloud, k);
      const mesh = await inspect.reconstructPointCloud(workingCloud, {
        method: RECONSTRUCT_METHOD_MAP[reconstructMethod],
        voxelSize: Math.max(1e-4, reconstructVoxelSize),
        ballRadius: Math.max(1e-4, reconstructBallRadius),
        kNeighbors: k,
        normals: true,
      });
      const item = document.adoptSceneMesh(store, mesh, name);
      selectMesh(document, (m) => store.select(m), store.getSnapshot().selection, item.mesh, false);
      store.commitFrame();
      commitCloud(
        workingCloud,
        `Reconstructed ${item.name} (${item.triangles.toLocaleString()} tris via ${reconstructMethod})`,
      );
    });
  };

  /** Adds the cloud's convex hull (its positions, in world space) as a new mesh. */
  const onConvexHull = async () => {
    if (cloud === null || cloud.count < 4 || !canHull) {
      return;
    }
    setError(null);
    const name = "Point cloud hull";
    await runner.run({ label: HULL, detail: name, onError }, async () => {
      const r = await runConvexHull({ store, app: document, name, points: cloud });
      commitCloud(cloud, `Convex hull ${describeHull({ ...r, name: r.item.name })}`);
    });
  };

  /** Drops the cloud and its report. */
  const onClear = () => commitCloud(null, null);

  const setShowOverlay = (checked: boolean) => {
    document.setMetrology({ showPointCloudOverlay: checked });
  };

  return {
    sorK,
    setSorK: (n: number) => setSorK(Math.max(1, Math.round(n || 1))),
    sorStdRatio,
    setSorStdRatio: (n: number) => setSorStdRatio(Math.max(0.01, n || 1)),
    rorRadius,
    setRorRadius: (mm: number) => setRorRadius(Math.max(0.001, mm)),
    rorMinNeighbors,
    setRorMinNeighbors: (n: number) => setRorMinNeighbors(Math.max(0, Math.round(n || 0))),
    voxelSize,
    setVoxelSize: (mm: number) => setVoxelSize(Math.max(0.001, mm)),
    normalsK,
    setNormalsK: (n: number) => setNormalsK(Math.max(3, Math.round(n || 3))),
    reconstructMethod,
    setReconstructMethod,
    reconstructVoxelSize,
    setReconstructVoxelSize: (mm: number) => setReconstructVoxelSize(Math.max(0.001, mm)),
    reconstructBallRadius,
    setReconstructBallRadius: (mm: number) => setReconstructBallRadius(Math.max(0.001, mm)),
    reconstructK,
    setReconstructK: (n: number) => setReconstructK(Math.max(3, Math.round(n || 3))),
    reconstructName,
    setReconstructName,
    busy: busy || command.busy,
    reconstructing: command.activeLabel === RECONSTRUCT,
    hulling: command.activeLabel === HULL,
    error,
    canReconstruct,
    canHull,
    onFileSelected,
    onSampleActiveMesh,
    onSampleSynthetic,
    onFilterSor,
    onFilterRor,
    onVoxelDownsample,
    onEstimateNormals,
    onReconstruct,
    onConvexHull,
    onClear,
    setShowOverlay,
  };
}
