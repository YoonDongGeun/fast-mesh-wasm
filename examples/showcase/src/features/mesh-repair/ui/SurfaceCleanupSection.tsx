// The repair panel's surface cleanup section (#264): Denoise and Delaunay
// flips with their settings, limited to the selected faces when asked, and
// the surface's readouts before and after the last run.
import type { Item } from "../../../editor-core/document/types";
import { useTool, useToolPanel } from "../../../editor-core/react";
import { useSelectedFaces } from "../../select/ux/use-selected-faces";
import { RepairTool } from "../tools/repair-tool";
import {
  denoiseIterationsInput,
  denoiseStrengthInput,
  dihedralLimitInput,
  featureAngleInput,
} from "../ux/surface-cleanup";

export function SurfaceCleanupSection(props: {
  item: Item;
  /** Either is done, or did nothing. */
  onDone: () => void;
}) {
  const { item, onDone } = props;
  const tool = useTool(RepairTool);
  const settings = useToolPanel(tool);
  const { denoise, delaunayFlips } = tool.commands;
  const selectedCount = useSelectedFaces(item).length;
  const { report } = settings;
  const surface = report?.mesh === item.mesh ? settings.surface : null;

  return (
    <div className="ops" data-surface-cleanup>
      <div className="op">
        <button
          type="button"
          data-repair-op="denoise"
          disabled={!denoise.canExecute()}
          title="Smooth noise out of the surface and keep its sharp edges"
          onClick={() => void denoise.execute().then(onDone)}
        >
          Denoise
        </button>
        <label className="field" title="Rounds of smoothing, 1 to 100">
          rounds
          <input
            type="number"
            data-denoise="iterations"
            min={1}
            max={100}
            step={1}
            value={settings.denoiseIterations}
            onChange={(e) => tool.set({ denoiseIterations: denoiseIterationsInput(e.currentTarget.value) })}
          />
        </label>
        <label className="field" title="How much each round smooths">
          strength
          <input
            type="range"
            data-denoise="strength"
            min={0.05}
            max={1}
            step={0.05}
            value={settings.denoiseStrength}
            onChange={(e) => tool.set({ denoiseStrength: denoiseStrengthInput(e.currentTarget.value) })}
          />
          <span className="muted small">{settings.denoiseStrength.toFixed(2)}</span>
        </label>
        <label className="field" title="Edges sharper than this angle are kept, in degrees">
          keep edges over
          <input
            type="number"
            data-denoise="featureAngle"
            min={1}
            max={180}
            step={1}
            value={settings.denoiseFeatureAngle}
            onChange={(e) => tool.set({ denoiseFeatureAngle: featureAngleInput(e.currentTarget.value) })}
          />
          °
        </label>
      </div>
      <div className="op">
        <button
          type="button"
          data-repair-op="delaunayFlips"
          disabled={!delaunayFlips.canExecute()}
          title="Flip edges for better triangles without moving a vertex"
          onClick={() => void delaunayFlips.execute().then(onDone)}
        >
          Delaunay flips
        </button>
        <label className="field" title="The surface turns at most this far from what it was, in degrees">
          within
          <input
            type="number"
            data-delaunay="dihedralLimit"
            min={0}
            max={90}
            step={1}
            value={settings.delaunayDihedralLimit}
            onChange={(e) => tool.set({ delaunayDihedralLimit: dihedralLimitInput(e.currentTarget.value) })}
          />
          °
        </label>
      </div>
      <label className="check" title="Run on the faces selected with the Select tools; everything else stays as it is">
        <input
          type="checkbox"
          data-cleanup-selected
          checked={settings.selectedOnly}
          onChange={(e) => tool.set({ selectedOnly: e.currentTarget.checked })}
        />
        Selected faces only ({selectedCount.toLocaleString("en")})
      </label>
      {surface !== null ? (
        <dl className="analysis" data-surface-readout={surface.label}>
          {surface.rows.map((row) => (
            <div key={row.key} data-readout={row.key} style={{ display: "contents" }}>
              <dt>{row.label}</dt>
              <dd>
                {row.before} → {row.after}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}
