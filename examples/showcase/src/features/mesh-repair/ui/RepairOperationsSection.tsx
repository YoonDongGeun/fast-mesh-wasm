// Individual repair operations bound directly to `editor.commands.repair`.
import type { FillContinuity, MeshHandle, SelfIntersectionMode } from "fast-mesh-wasm";
import { useEditor, useEditorStore } from "../../../editor-core/react";
import { AUTO_REPAIR_ANY_SIZE, voxelSizeField, wholeAtLeast } from "../../../shared/domain/repair-options";
import { LengthInput } from "../../../shared/ui/LengthInput";
import type { LengthUnit } from "../../../shared/ux/units";
import { SELF_INTERSECTION_MODE_LABELS } from "../ux/repair-summary";
import type { HoleTarget, RepairLoopPicks } from "../ux/use-repair-loop-picks";

export function RepairOperationsSection(props: {
  mesh: MeshHandle;
  units: LengthUnit;
  picks: RepairLoopPicks;
  holeTargets: readonly HoleTarget[];
  onAfterFillContinuity: () => void;
  disabled: boolean;
}) {
  const { mesh, units, picks, holeTargets, onAfterFillContinuity, disabled } = props;
  const editor = useEditor();
  const cmd = editor.commands.repair;
  const options = useEditorStore(cmd.state, (snap) => snap);

  const fillContinuity = async () => {
    if (picks.continuityLoop === "all") {
      await cmd.fillAllHoles.execute({ mesh });
    } else {
      await cmd.fillHole.execute({ mesh, loopIndex: Number(picks.continuityLoop) });
    }
    onAfterFillContinuity();
  };

  return (
    <div className="ops">
      <div className="op">
        <button
          type="button"
          data-repair-op="weld"
          disabled={disabled}
          onClick={() => void cmd.runOp.execute({ op: "weld", tolerance: options.weldTolerance }, mesh)}
        >
          Weld
        </button>
        <label className="field" title="Vertices at most this far apart are merged">
          within ({units})
          <LengthInput
            min={0}
            mm={options.weldTolerance}
            unit={units}
            onMm={(mm) => cmd.patch({ weldTolerance: Math.max(0, mm) })}
          />
        </label>
      </div>
      <div className="op repair-quick-pair">
        <button
          type="button"
          data-repair-op="removeDegenerate"
          disabled={disabled}
          onClick={() => void cmd.runOp.execute({ op: "removeDegenerate" }, mesh)}
        >
          Remove degenerate
        </button>
        <button
          type="button"
          data-repair-op="orient"
          disabled={disabled}
          onClick={() => void cmd.runOp.execute({ op: "orient" }, mesh)}
        >
          Orient
        </button>
      </div>
      <div className="op">
        <button
          type="button"
          data-repair-op="removeSmallComponents"
          disabled={disabled}
          onClick={() =>
            void cmd.runOp.execute({ op: "removeSmallComponents", minTriangles: options.minTriangles }, mesh)
          }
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
            onChange={(e) => cmd.patch({ minTriangles: wholeAtLeast(e.currentTarget.value, 1) })}
          />
          tris
        </label>
      </div>
      <div className="op">
        <button
          type="button"
          data-repair-op="fillHoles"
          disabled={disabled}
          onClick={() =>
            void cmd.runOp.execute(
              {
                op: "fillHoles",
                fair: options.fair,
                maxEdges: options.maxEdges > 0 ? options.maxEdges : AUTO_REPAIR_ANY_SIZE,
              },
              mesh,
            )
          }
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
            onChange={(e) => cmd.patch({ maxEdges: wholeAtLeast(e.currentTarget.value, 0) })}
          />
          edges
        </label>
        <label className="check" title="Refine and fair the patch so it follows the surrounding curvature">
          <input
            type="checkbox"
            checked={options.fair}
            onChange={(e) => cmd.patch({ fair: e.currentTarget.checked })}
          />
          Fair (follow curvature)
        </label>
      </div>
      <div className="op" data-continuity-fill="true">
        <button
          type="button"
          data-repair-op="fillContinuity"
          disabled={disabled}
          title="Fill holes using selectable G0/G1/G2 boundary continuity (#210)"
          onClick={() => void fillContinuity()}
        >
          Fill continuity
        </button>
        <label className="field" title="Boundary seam continuity across filled patch">
          continuity
          <select
            data-continuity-mode="true"
            value={options.continuity}
            onChange={(e) => cmd.patch({ continuity: e.currentTarget.value as FillContinuity })}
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
            onChange={(e) => cmd.patch({ refinePatch: e.currentTarget.checked })}
          />
          Refine Patch
        </label>
        <label className="check" title="Detect and merge enclosed nested island loops inside holes">
          <input
            type="checkbox"
            data-continuity-islands="true"
            checked={options.detectIslands}
            onChange={(e) => cmd.patch({ detectIslands: e.currentTarget.checked })}
          />
          Detect Islands
        </label>
      </div>
      <p className="muted small">Fill holes: an empty max fills any size, including an open mesh's outer boundary.</p>
      <div className="op repair-quick-pair">
        <button
          type="button"
          data-repair-op="makeManifold"
          disabled={disabled}
          onClick={() => void cmd.runOp.execute({ op: "makeManifold" }, mesh)}
        >
          Make manifold
        </button>
        <button
          type="button"
          data-repair-op="cleanupSlivers"
          disabled={disabled}
          onClick={() => void cmd.runOp.execute({ op: "cleanupSlivers" }, mesh)}
        >
          Cleanup slivers
        </button>
      </div>
      <div className="op">
        <button
          type="button"
          data-repair-op="resolveSelfIntersections"
          disabled={disabled}
          onClick={() =>
            void cmd.runOp.execute(
              {
                op: "resolveSelfIntersections",
                mode: options.healSiMode,
                ...(options.healSiMode === "voxelHeal" ? voxelSizeField(options.siVoxelSize) : {}),
              },
              mesh,
            )
          }
        >
          Resolve self-intersections
        </button>
        <label className="field" title="Self-intersection resolution mode">
          mode
          <select
            data-si-mode
            value={options.healSiMode}
            onChange={(e) => cmd.patch({ healSiMode: e.currentTarget.value as SelfIntersectionMode })}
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
              onChange={(e) => cmd.patch({ siVoxelSize: e.currentTarget.value })}
            />
          </label>
        ) : null}
      </div>
    </div>
  );
}
