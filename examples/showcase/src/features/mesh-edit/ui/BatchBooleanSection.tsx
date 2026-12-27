// The boolean of the shift-clicked meshes (#254): which they are, the first one
// against the others, the operation, the way it is computed, and whether they
// are kept.
import type { BooleanMethod } from "fast-mesh-wasm";
import { useTool, useToolPanel, useUnlock } from "../../../editor-core/react";
import { LockedNote } from "../../../shared/ui/LockedNote";
import { ReportLine } from "../../../shared/ui/ReportLine";
import { BatchBooleanTool } from "../tools/batch-boolean-tool";
import { BATCH_BOOLEAN_METHODS, BATCH_BOOLEAN_OPERATIONS, batchBlocked } from "../ux/batch-boolean";
import type { ModelingSectionProps } from "./modeling-section";

export function BatchBooleanSection({ disabled }: ModelingSectionProps) {
  const tool = useTool(BatchBooleanTool);
  const { op: chosen, method, keepInputs, report } = useToolPanel(tool);
  const unlock = useUnlock();
  const { inputs } = tool;
  const { combine } = tool.commands;
  const blocked = batchBlocked(inputs.length);
  const locked = keepInputs ? undefined : inputs.find((item) => item.locked);

  return (
    <div className="op" data-batch-boolean-section>
      <h3>Multi-mesh Boolean</h3>
      {inputs.length === 0 ? (
        <p className="muted">Shift-click meshes to combine; the first one is the primary.</p>
      ) : (
        <ol className="muted" data-batch-boolean-inputs aria-label="Multi-mesh boolean inputs">
          {inputs.map((item, index) => (
            <li key={item.id}>
              {item.name}
              {index === 0 ? " (primary)" : ""}
            </li>
          ))}
        </ol>
      )}
      <div className="modes" role="group" aria-label="Multi-mesh boolean operation">
        {BATCH_BOOLEAN_OPERATIONS.map(([op, label]) => (
          <button
            key={op}
            type="button"
            data-batch-boolean-op={op}
            aria-pressed={chosen === op}
            disabled={disabled}
            onClick={() => tool.set({ op })}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="op-row">
        <label className="field">
          method
          <select
            aria-label="Multi-mesh boolean method"
            data-batch-boolean-method
            value={method}
            disabled={disabled}
            onChange={(e) => tool.set({ method: e.currentTarget.value as BooleanMethod })}
          >
            {BATCH_BOOLEAN_METHODS.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="check">
          <input
            type="checkbox"
            data-batch-boolean-keep
            checked={keepInputs}
            disabled={disabled}
            onChange={(e) => tool.set({ keepInputs: e.currentTarget.checked })}
          />
          Keep inputs
        </label>
      </div>
      {blocked !== null && inputs.length > 0 ? <p className="muted">{blocked}</p> : null}
      <LockedNote item={locked} onUnlock={unlock} />
      <button
        type="button"
        data-batch-boolean-run
        disabled={disabled || !combine.canExecute()}
        title={
          keepInputs
            ? "The result is a new mesh"
            : "The primary takes the result; the others are removed (one undo step)"
        }
        onClick={() => void combine.execute()}
      >
        {blocked === null ? `Run on ${inputs.length} meshes` : "Run Multi Boolean"}
      </button>
      <ReportLine report={report} />
    </div>
  );
}
