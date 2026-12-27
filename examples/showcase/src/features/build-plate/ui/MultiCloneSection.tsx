// The Build Plate panel's Multi-Clone section (#266): copies of the selected
// mesh in a grid on the floor or in a line along an axis.
import { useRef } from "react";
import {
  useCommandRunner,
  useRegisterCommands,
  useSelectedItem,
  useTool,
  useToolPanel,
  useView,
} from "../../../editor-core/react";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { ReportLine } from "../../../shared/ui/ReportLine";
import type { SignedAxis } from "../../transform/ux/placement-math";
import { BuildPlateTool } from "../tools/build-plate-tool";
import { type CloneLayout, cloneColumns, cloneProblem, MAX_COPIES } from "../ux/multi-clone";

const AXES: readonly SignedAxis[] = ["+x", "-x", "+y", "-y", "+z", "-z"];

export function MultiCloneSection() {
  const tool = useTool(BuildPlateTool);
  const { layout, report } = useToolPanel(tool);
  const { clone } = tool.commands;
  const { activeId } = useCommandRunner();
  const units = useView((s) => s.units);
  const selectedItem = useSelectedItem();
  const problem = selectedItem === null ? null : cloneProblem(layout, selectedItem.triangles);
  const copiesRef = useRef<HTMLInputElement>(null);
  useRegisterCommands({
    "tool:multi-clone": () => {
      copiesRef.current?.scrollIntoView({ block: "nearest" });
      copiesRef.current?.focus();
    },
  });

  return (
    <div className="multi-clone" data-panel="multi-clone">
      <h3>Multi-Clone</h3>
      <div className="build-plate-fields">
        <label className="field">
          <span>Pattern</span>
          <select
            data-multi-clone="pattern"
            value={layout.pattern}
            onChange={(e) => tool.setLayout({ pattern: e.currentTarget.value as CloneLayout["pattern"] })}
          >
            <option value="grid">Grid</option>
            <option value="linear">Linear</option>
          </select>
        </label>
        <label className="field" title="New meshes to make; the selected one keeps the first place">
          <span>Copies</span>
          <input
            ref={copiesRef}
            type="number"
            data-multi-clone="copies"
            min={1}
            max={MAX_COPIES}
            step={1}
            value={layout.copies}
            onChange={(e) => tool.setLayout({ copies: Number(e.currentTarget.value) })}
          />
        </label>
        {layout.pattern === "grid" ? (
          <label className="field" title="Places per row along X (clear it for a near-square grid)">
            <span>Columns</span>
            <input
              type="number"
              data-multi-clone="columns"
              min={1}
              step={1}
              value={layout.columns ?? ""}
              placeholder={String(cloneColumns(layout) || 1)}
              onChange={(e) => tool.setLayout({ columns: e.currentTarget.value === "" ? null : Number(e.currentTarget.value) })}
            />
          </label>
        ) : (
          <label className="field">
            <span>Along</span>
            <select
              data-multi-clone="axis"
              value={layout.axis}
              onChange={(e) => tool.setLayout({ axis: e.currentTarget.value as SignedAxis })}
            >
              {AXES.map((a) => (
                <option key={a} value={a}>
                  {a.toUpperCase()}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="field" title="The gap between neighbours">
          <span>Spacing ({units})</span>
          <LengthInput
            data-multi-clone="spacing"
            min={0}
            mm={layout.spacing}
            unit={units}
            onMm={(spacing) => tool.setLayout({ spacing })}
          />
        </label>
      </div>
      <div className="op-row">
        <button
          type="button"
          data-multi-clone-action="run"
          disabled={!clone.canExecute()}
          title="Add the copies as new meshes (one undo step)"
          onClick={() => void clone.execute()}
        >
          {activeId === clone.id ? "Copying…" : "Make Copies"}
        </button>
      </div>
      {selectedItem === null ? <p className="muted small">Select the mesh to copy.</p> : null}
      {problem !== null ? (
        <p className="warn small" data-multi-clone-problem>
          {problem}
        </p>
      ) : null}
      <ReportLine report={report} of={[clone]} />
    </div>
  );
}
