// Point cloud import, sampling, filtering, normal estimation, surface
// reconstruction (#234) and convex hull panel.
import {
  useCommandRunner,
  useDocument,
  useEditor,
  useTool,
  useToolPanel,
  useView,
} from "../../../editor-core/react";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { ReportLine } from "../../../shared/ui/ReportLine";
import { formatPoint } from "../../../shared/ux/units";
import { PointsTool, type ReconstructMethod } from "../tools/points-tool";
import { computePointCloudBounds } from "../ux/point-cloud";

/** Point Cloud import, filtering, normal estimation & surface reconstruction panel. */
export function PointsPanel() {
  const { document } = useEditor();
  const tool = useTool(PointsTool);
  const { report, ...settings } = useToolPanel(tool);
  const { activeId, busy } = useCommandRunner();
  const unit = useView((s) => s.units);
  const cloud = useDocument((s) => s.metrology.pointCloud);
  const showOverlay = useDocument((s) => s.metrology.showPointCloudOverlay);
  const bounds = cloud === null ? null : computePointCloudBounds(cloud);
  const { load, sampleMesh, sampleSphere, filterSor, filterRor, downsample, estimateNormals, reconstruct, hull } =
    tool.commands;

  return (
    <section className="panel" aria-label="Points" data-points-panel>
      <div className="op">
        <div className="op-head">
          <strong>Point Cloud Source</strong>
          {cloud !== null ? (
            <button type="button" data-action="points-clear" disabled={busy} onClick={() => tool.clear()}>
              Clear
            </button>
          ) : null}
        </div>

        <label className="field">
          import (.xyz, .ply, .pts, .pcd)
          <input
            type="file"
            accept=".xyz,.ply,.pts,.pcd"
            aria-label="Load point cloud file"
            data-points-file-input
            disabled={busy}
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (file !== undefined) {
                void load.execute(file);
              }
            }}
          />
        </label>

        <div className="op-row">
          <button
            type="button"
            data-action="points-sample-mesh"
            disabled={!sampleMesh.canExecute()}
            onClick={() => void sampleMesh.execute()}
          >
            Sample Active Mesh
          </button>
          <button
            type="button"
            data-action="points-sample-synthetic"
            disabled={!sampleSphere.canExecute()}
            onClick={() => void sampleSphere.execute()}
          >
            Sample Synthetic Cloud
          </button>
        </div>

        <label className="check">
          <input
            type="checkbox"
            data-points-overlay
            checked={showOverlay}
            onChange={(e) => document.setMetrology({ showPointCloudOverlay: e.currentTarget.checked })}
          />
          Show point cloud overlay
        </label>

        {cloud !== null ? (
          <div className="readout" data-points-stats>
            <p>
              Points: <strong>{cloud.count.toLocaleString()}</strong>
            </p>
            <p>
              Normals: {cloud.hasNormals ? "Yes" : "No"} · Colors: {cloud.hasColors ? "Yes" : "No"}
            </p>
            {bounds !== null ? (
              <>
                <p>Min: {formatPoint(bounds.min, unit)}</p>
                <p>Max: {formatPoint(bounds.max, unit)}</p>
              </>
            ) : null}
          </div>
        ) : (
          <p className="muted small">Load a cloud file or sample a mesh / synthetic sphere.</p>
        )}

        <ReportLine report={report} of={[load, sampleMesh, sampleSphere]} />
      </div>

      <div className="op">
        <div className="op-head">
          <strong>Filter &amp; Normals</strong>
        </div>

        <div className="op-row">
          <label className="field">
            SOR k
            <input
              type="number"
              aria-label="SOR k neighbors"
              data-points-sor-k
              min={1}
              step={1}
              value={settings.sorK}
              onChange={(e) => tool.set({ sorK: Number(e.currentTarget.value) })}
            />
          </label>
          <label className="field">
            std ratio
            <input
              type="number"
              aria-label="SOR std ratio"
              data-points-sor-ratio
              min={0.1}
              step={0.1}
              value={settings.sorStdRatio}
              onChange={(e) => tool.set({ sorStdRatio: Number(e.currentTarget.value) })}
            />
          </label>
          <button
            type="button"
            data-action="points-filter-sor"
            disabled={!filterSor.canExecute()}
            onClick={() => void filterSor.execute()}
          >
            SOR
          </button>
        </div>

        <div className="op-row">
          <label className="field">
            ROR r ({unit})
            <LengthInput
              aria-label="ROR radius"
              data-points-ror-radius
              min={0.001}
              mm={settings.rorRadius}
              unit={unit}
              onMm={(rorRadius) => tool.set({ rorRadius })}
            />
          </label>
          <label className="field">
            min nbrs
            <input
              type="number"
              aria-label="ROR min neighbors"
              data-points-ror-min
              min={0}
              step={1}
              value={settings.rorMinNeighbors}
              onChange={(e) => tool.set({ rorMinNeighbors: Number(e.currentTarget.value) })}
            />
          </label>
          <button
            type="button"
            data-action="points-filter-ror"
            disabled={!filterRor.canExecute()}
            onClick={() => void filterRor.execute()}
          >
            ROR
          </button>
        </div>

        <div className="op-row">
          <label className="field">
            voxel ({unit})
            <LengthInput
              aria-label="Voxel size"
              data-points-voxel-size
              min={0.001}
              mm={settings.voxelSize}
              unit={unit}
              onMm={(voxelSize) => tool.set({ voxelSize })}
            />
          </label>
          <button
            type="button"
            data-action="points-voxel-downsample"
            disabled={!downsample.canExecute()}
            onClick={() => void downsample.execute()}
          >
            Voxel Downsample
          </button>
        </div>

        <div className="op-row">
          <label className="field">
            normal k
            <input
              type="number"
              aria-label="Normals k neighbors"
              data-points-normals-k
              min={3}
              step={1}
              value={settings.normalsK}
              onChange={(e) => tool.set({ normalsK: Number(e.currentTarget.value) })}
            />
          </label>
          <button
            type="button"
            data-action="points-estimate-normals"
            disabled={!estimateNormals.canExecute()}
            onClick={() => void estimateNormals.execute()}
          >
            Estimate Normals
          </button>
        </div>
        <ReportLine report={report} of={[filterSor, filterRor, downsample, estimateNormals]} />
      </div>

      <div className="op">
        <div className="op-head">
          <strong>Reconstruct Surface</strong>
        </div>

        <div className="op-row">
          <label className="field">
            method
            <select
              aria-label="Reconstruction method"
              data-points-reconstruct-method
              value={settings.reconstructMethod}
              disabled={busy}
              onChange={(e) => tool.set({ reconstructMethod: e.currentTarget.value as ReconstructMethod })}
            >
              <option value="poisson">Poisson / Implicit MLS</option>
              <option value="bpa">Ball Pivoting (BPA)</option>
            </select>
          </label>
          <label className="field">
            name
            <input
              type="text"
              aria-label="Reconstructed mesh name"
              data-points-reconstruct-name
              value={settings.reconstructName}
              onChange={(e) => tool.set({ reconstructName: e.currentTarget.value })}
            />
          </label>
        </div>

        <div className="op-row">
          {settings.reconstructMethod === "poisson" ? (
            <label className="field">
              voxel ({unit})
              <LengthInput
                aria-label="Reconstruction voxel size"
                data-points-reconstruct-voxel
                min={0.001}
                mm={settings.reconstructVoxelSize}
                unit={unit}
                onMm={(reconstructVoxelSize) => tool.set({ reconstructVoxelSize })}
              />
            </label>
          ) : (
            <label className="field">
              ball radius ({unit})
              <LengthInput
                aria-label="BPA ball radius"
                data-points-reconstruct-radius
                min={0.001}
                mm={settings.reconstructBallRadius}
                unit={unit}
                onMm={(reconstructBallRadius) => tool.set({ reconstructBallRadius })}
              />
            </label>
          )}
          <label className="field">
            k
            <input
              type="number"
              aria-label="Reconstruction k neighbors"
              data-points-reconstruct-k
              min={3}
              step={1}
              value={settings.reconstructK}
              onChange={(e) => tool.set({ reconstructK: Number(e.currentTarget.value) })}
            />
          </label>
          <button
            type="button"
            data-action="points-reconstruct"
            disabled={!reconstruct.canExecute()}
            onClick={() => void reconstruct.execute()}
          >
            {activeId === reconstruct.id ? "Working..." : "Reconstruct"}
          </button>
        </div>
        <ReportLine report={report} of={[reconstruct]} />
      </div>

      <div className="op" data-points-hull-section>
        <div className="op-head">
          <strong>Convex Hull</strong>
        </div>
        <p className="muted small">The smallest convex mesh around every point, added as a new mesh.</p>
        <button
          type="button"
          data-action="points-convex-hull"
          disabled={!hull.canExecute()}
          onClick={() => void hull.execute()}
        >
          {activeId === hull.id ? "Working..." : "Convex Hull"}
        </button>
        <ReportLine report={report} of={[hull]} />
      </div>
    </section>
  );
}
