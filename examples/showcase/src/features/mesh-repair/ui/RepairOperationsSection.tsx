// The repairs one by one, with what each goes by.
import type { FillContinuity, SelfIntersectionMode } from "fast-mesh-wasm";
import { useTool, useToolPanel } from "../../../editor-core/react";
import { LengthInput } from "../../../shared/ui/LengthInput";
import type { LengthUnit } from "../../../shared/ux/units";
import { RepairTool } from "../tools/repair-tool";
import { SELF_INTERSECTION_MODE_LABELS } from "../ux/auto-repair";
import { wholeAtLeast } from "../ux/repair-options";
import type { HoleTarget } from "../ux/repair-summary";
import type { RepairLoopPicks } from "../ux/use-repair-loop-picks";

export function RepairOperationsSection(props: {
  units: LengthUnit;
  picks: RepairLoopPicks;
  holeTargets: readonly HoleTarget[];
  /** Fill continuity is done, or did nothing. */
  onDone: () => void;
}) {
  const { units, picks, holeTargets, onDone } = props;
  const tool = useTool(RepairTool);
  const options = useToolPanel(tool);
  const { fillContinuity } = tool.commands;
  const hole = picks.continuityLoop === "all" ? undefined : Number(picks.continuityLoop);

  return (
    <div className="ops">
      <div className="op">
        <button
          type="button"
          data-repair-op="weld"
          disabled={!tool.commands.weld.canExecute()}
          onClick={() => void tool.commands.weld.execute()}
        >
          Weld
        </button>
        <label className="field" title="Vertices at most this far apart are merged">
          within ({units})
          <LengthInput
            min={0}
            mm={options.weldTolerance}
            unit={units}
            onMm={(mm) => tool.set({ weldTolerance: Math.max(0, mm) })}
          />
        </label>
      </div>
      <div className="op repair-quick-pair">
        <button
          type="button"
          data-repair-op="removeDegenerate"
          disabled={!tool.commands.removeDegenerate.canExecute()}
          onClick={() => void tool.commands.removeDegenerate.execute()}
        >
          Remove degenerate
        </button>
        <button
          type="button"
          data-repair-op="orient"
          disabled={!tool.commands.orient.canExecute()}
          onClick={() => void tool.commands.orient.execute()}
        >
          Orient
        </button>
      </div>
      <div className="op">
        <button
          type="button"
          data-repair-op="removeSmallComponents"
          disabled={!tool.commands.removeSmallComponents.canExecute()}
          onClick={() => void tool.commands.removeSmallComponents.execute()}
        >
          Remove small components
        </button>
        <label className="field" title="Components with fewer triangles are removed">
          below
          <input
            type="number"
            min={1}
            step={1}
            value={options.minTriangles}
            onChange={(e) => tool.set({ minTriangles: wholeAtLeast(e.currentTarget.value, 1) })}
          />
          tris
        </label>
      </div>
      <div className="op">
        <button
          type="button"
          data-repair-op="fillHoles"
          disabled={!tool.commands.fillHoles.canExecute()}
          onClick={() => void tool.commands.fillHoles.execute()}
        >
          Fill holes
        </button>
        <label
          className="field"
          title="Only holes with at most this many edges. Empty: any size, which also fills an open mesh's outer boundary"
        >
          max
          <input
            type="number"
            min={0}
            step={1}
            placeholder="any"
            value={options.maxEdges === 0 ? "" : options.maxEdges}
            onChange={(e) => tool.set({ maxEdges: wholeAtLeast(e.currentTarget.value, 0) })}
          />
          edges
        </label>
        <label className="check" title="Refine and fair the patch so it follows the surrounding curvature">
          <input
            type="checkbox"
            checked={options.fair}
            onChange={(e) => tool.set({ fair: e.currentTarget.checked })}
          />
          Fair (follow curvature)
        </label>
      </div>
      <div className="op" data-continuity-fill="true">
        <button
          type="button"
          data-repair-op="fillContinuity"
          disabled={!fillContinuity.canExecute(hole)}
          title="Fill holes using selectable G0/G1/G2 boundary continuity (#210)"
          onClick={() => void fillContinuity.execute(hole).then(onDone)}
        >
          Fill continuity
        </button>
        <label className="field" title="Boundary seam continuity across filled patch">
          continuity
          <select
            data-continuity-mode="true"
            value={options.continuity}
            onChange={(e) => tool.set({ continuity: e.currentTarget.value as FillContinuity })}
          >
            <option value="flat">Flat (G0)</option>
            <option value="tangent">Tangent (G1)</option>
            <option value="curvature">Curvature (G2)</option>
          </select>
        </label>
        <label className="field" title="Fill all eligible holes or one specific boundary loop">
          target
          <select
            data-continuity-target="true"
            value={picks.continuityLoop}
            onChange={(e) => picks.setContinuityLoop(e.currentTarget.value)}
          >
            <option value="all">All holes</option>
            {holeTargets.map((h) => (
              <option key={h.displayIndex} value={String(h.loopIndex)}>
                #{h.displayIndex + 1} · {h.edges} edges
              </option>
            ))}
          </select>
        </label>
        <label className="check" title="Subdivide and smooth interior patch triangles">
          <input
            type="checkbox"
            data-continuity-refine="true"
            checked={options.refinePatch}
            onChange={(e) => tool.set({ refinePatch: e.currentTarget.checked })}
          />
          Refine Patch
        </label>
        <label className="check" title="Detect and merge enclosed nested island loops inside holes">
          <input
            type="checkbox"
            data-continuity-islands="true"
            checked={options.detectIslands}
            onChange={(e) => tool.set({ detectIslands: e.currentTarget.checked })}
          />
          Detect Islands
        </label>
      </div>
      <p className="muted small">Fill holes: an empty max fills any size, including an open mesh's outer boundary.</p>
      <div className="op repair-quick-pair">
        <button
          type="button"
          data-repair-op="makeManifold"
          disabled={!tool.commands.makeManifold.canExecute()}
          onClick={() => void tool.commands.makeManifold.execute()}
        >
          Make manifold
        </button>
        <button
          type="button"
          data-repair-op="cleanupSlivers"
          disabled={!tool.commands.cleanupSlivers.canExecute()}
          onClick={() => void tool.commands.cleanupSlivers.execute()}
        >
          Cleanup slivers
        </button>
      </div>
      <div className="op">
        <button
          type="button"
          data-repair-op="resolveSelfIntersections"
          disabled={!tool.commands.resolveSelfIntersections.canExecute()}
          onClick={() => void tool.commands.resolveSelfIntersections.execute()}
        >
          Resolve self-intersections
        </button>
        <label className="field" title="Self-intersection resolution mode">
          mode
          <select
            data-si-mode
            value={options.healSiMode}
            onChange={(e) => tool.set({ healSiMode: e.currentTarget.value as SelfIntersectionMode })}
          >
            {(Object.keys(SELF_INTERSECTION_MODE_LABELS) as SelfIntersectionMode[]).map((mode) => (
              <option key={mode} value={mode}>
                {SELF_INTERSECTION_MODE_LABELS[mode]}
              </option>
            ))}
          </select>
        </label>
        {options.healSiMode === "voxelHeal" ? (
          <label className="field" title="Voxel spacing (empty = automatic)">
            voxel ({units})
            <input
              type="number"
              min={0}
              step="any"
              placeholder="auto"
              data-si-voxel
              value={options.siVoxelSize}
              onChange={(e) => tool.set({ siVoxelSize: e.currentTarget.value })}
            />
          </label>
        ) : null}
      </div>
    </div>
  );
}
