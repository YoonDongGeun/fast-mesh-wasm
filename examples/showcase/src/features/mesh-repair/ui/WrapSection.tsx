// The repair panel's wrap section (#263): the gap that closes, the voxel size
// (by detail or directly), projection onto the input, the grid and memory the
// settings take, and the run on the selected meshes as one new mesh.
import { useCommandRunner, useTool, useToolPanel, useView } from "../../../editor-core/react";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { ReportLine } from "../../../shared/ui/ReportLine";
import { RepairTool } from "../tools/repair-tool";
import { useWrapPlan } from "../ux/use-wrap-plan";
import {
  defaultWrapGap,
  describeWrapPlan,
  detailVoxelSize,
  MAX_WRAP_DETAIL,
  MIN_WRAP_DETAIL,
  wrapDetailInput,
  type WrapSizing,
} from "../ux/wrap";

export function WrapSection() {
  const tool = useTool(RepairTool);
  const { wrap: settings, report } = useToolPanel(tool);
  const { wrap } = tool.commands;
  const { busy, activeId } = useCommandRunner();
  const units = useView((s) => s.units);
  const { extent, plan, error } = useWrapPlan(tool);
  const sources = tool.wrapSources;
  // In mm: as typed, or what goes with the size of the meshes.
  const gap = settings.gap ?? defaultWrapGap(extent);
  const voxelSize = settings.voxelSize ?? detailVoxelSize(extent, settings.detail);

  return (
    <div className="op" data-wrap-section>
      <h3>Wrap</h3>
      <p className="muted small" data-wrap-sources>
        {sources.length > 1
          ? `A closed envelope around ${sources.length} selected meshes, as a new mesh.`
          : `A closed envelope around ${sources[0]?.name ?? "the selection"}, as a new mesh. Shift-click to add meshes.`}
      </p>
      <div className="op-row">
        <label className="field" title="Gaps and holes narrower than this are closed">
          gap ({units})
          <LengthInput
            aria-label="Wrap gap"
            data-wrap-gap
            min={0}
            mm={gap}
            unit={units}
            disabled={busy}
            onMm={(mm) => tool.setWrap({ gap: Math.max(0, mm) })}
          />
        </label>
        <button
          type="button"
          data-wrap-gap-auto
          aria-pressed={settings.gap === null}
          disabled={busy}
          title="Two percent of the selection's size"
          onClick={() => tool.setWrap({ gap: null })}
        >
          Auto
        </button>
      </div>
      <div className="op-row">
        <label className="field">
          size by
          <select
            aria-label="Wrap voxel sizing"
            data-wrap-sizing
            value={settings.sizing}
            disabled={busy}
            onChange={(e) => {
              const sizing = e.currentTarget.value as WrapSizing;
              // A direct voxel size starts at the one the detail gave.
              tool.setWrap(sizing === "voxel" ? { sizing, voxelSize } : { sizing });
            }}
          >
            <option value="detail">Detail</option>
            <option value="voxel">Voxel size</option>
          </select>
        </label>
        {settings.sizing === "detail" ? (
          <label className="field" title="Voxels along the longest side of the selection">
            detail
            <input
              type="number"
              aria-label="Wrap detail"
              data-wrap-detail
              min={MIN_WRAP_DETAIL}
              max={MAX_WRAP_DETAIL}
              step={8}
              value={settings.detail}
              disabled={busy}
              onChange={(e) => tool.setWrap({ detail: wrapDetailInput(e.currentTarget.value) })}
            />
          </label>
        ) : (
          <label className="field">
            voxel ({units})
            <LengthInput
              aria-label="Wrap voxel size"
              data-wrap-voxel
              min={0}
              mm={voxelSize}
              unit={units}
              disabled={busy}
              onMm={(mm) => tool.setWrap({ voxelSize: mm > 0 ? mm : null })}
            />
          </label>
        )}
        <label className="check" title="Move the result back onto the meshes where that keeps it clean">
          <input
            type="checkbox"
            data-wrap-project
            checked={settings.project}
            disabled={busy}
            onChange={(e) => tool.setWrap({ project: e.currentTarget.checked })}
          />
          Project onto input
        </label>
      </div>
      {error !== null ? (
        <p className="report error" data-wrap-plan role="alert">
          {error}
        </p>
      ) : plan !== null ? (
        <p className={plan.fits ? "muted small" : "report error"} data-wrap-plan>
          {describeWrapPlan(plan, units)}
        </p>
      ) : null}
      <button
        type="button"
        data-wrap-run
        disabled={error !== null || plan?.fits === false || !wrap.canExecute()}
        title="Build a closed, manifold envelope of the selected meshes as a new mesh (one undo step)"
        onClick={() => void wrap.execute()}
      >
        Wrap
      </button>
      {busy && activeId === wrap.id ? (
        <p className="busy small" data-wrap-busy>
          Wrap: computing… <span className="progress" aria-hidden="true" />
        </p>
      ) : (
        <ReportLine report={report} of={[wrap]} />
      )}
    </div>
  );
}
