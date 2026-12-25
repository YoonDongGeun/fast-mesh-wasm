// The Modeling panel's multi-mesh boolean section (#254): the shift-clicked
// meshes (primary first), union all / primary minus others / intersect all,
// the backend, Keep inputs, and direct binding to `editor.commands.modeling.batchBoolean`.
import type { BooleanMethod } from "fast-mesh-wasm";
import { useSelection } from "fast-mesh-wasm/react";
import { useCommandRunner, useDocument, useEditor, useStoreSlice, useUnlock } from "../../../editor-core/react";
import type { Item } from "../../../editor-core/state/types";
import { LockedNote } from "../../../shared/ui/LockedNote";
import { BATCH_BOOLEAN_METHODS, BATCH_BOOLEAN_OPERATIONS, batchBlocked, batchInputs } from "../ux/batch-boolean";

export function BatchBooleanSection(props: { items: readonly Item[] }) {
  const { items } = props;
  const editor = useEditor();
  const unlock = useUnlock();
  const cmd = editor.commands.modeling;
  const m = useStoreSlice(cmd.state, (s) => s);
  const runner = useCommandRunner(editor);
  const multi = useDocument((s) => s.multi);
  const [primary] = useSelection();

  const inputs = batchInputs(multi, primary, items);
  const inputHandles = inputs.map((i) => i.mesh);
  const blocked = batchBlocked(inputs.length);
  const canExecute = cmd.batchBoolean.canExecute({ inputs: inputHandles });
  const locked = m.batchKeepInputs ? undefined : inputs.find((i) => i.locked);
  const opBusy =
    runner.busy && runner.activeId === "modeling:batch-boolean" ? (runner.activeLabel ?? "Running") : null;
  const report = m.report !== null && m.report.label === "Multi-mesh boolean" ? m.report : null;
  const busy = runner.busy;

  return (
    <div className="op" data-batch-boolean-section>
      <h3>Multi-mesh Boolean</h3>
      {inputs.length === 0 ? (
        <p className="muted">Shift-click meshes to combine; the first one is the primary.</p>
      ) : (
        <ol className="muted" data-batch-boolean-inputs aria-label="Multi-mesh boolean inputs">
          {inputs.map((it, idx) => (
            <li key={it.id}>
              {it.name}
              {idx === 0 ? " (primary)" : ""}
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
            aria-pressed={m.batchOp === op}
            disabled={busy}
            onClick={() => cmd.patch({ batchOp: op })}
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
            value={m.batchMethod}
            disabled={busy}
            onChange={(e) => cmd.patch({ batchMethod: e.currentTarget.value as BooleanMethod })}
          >
            {BATCH_BOOLEAN_METHODS.map(([method, label]) => (
              <option key={method} value={method}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="check">
          <input
            type="checkbox"
            data-batch-boolean-keep
            checked={m.batchKeepInputs}
            disabled={busy}
            onChange={(e) => cmd.patch({ batchKeepInputs: e.currentTarget.checked })}
          />
          Keep inputs
        </label>
      </div>
      {blocked !== null && inputs.length > 0 ? <p className="muted">{blocked}</p> : null}
      <LockedNote item={locked} onUnlock={unlock} />
      <button
        type="button"
        data-batch-boolean-run
        disabled={busy || !canExecute}
        title={m.batchKeepInputs ? "The result is a new mesh" : "The primary takes the result; the others are removed (one undo step)"}
        onClick={() => {
          if (canExecute) {
            void cmd.batchBoolean.execute({ inputs: inputHandles });
          }
        }}
      >
        {blocked === null ? `Run on ${inputs.length} meshes` : "Run Multi Boolean"}
      </button>
      {opBusy !== null ? <p className="muted busy">{opBusy}...</p> : null}
      {report !== null ? (
        <p className={report.error ? "report error" : "report"} data-batch-boolean-report>
          <strong>{report.label}:</strong> {report.text}
        </p>
      ) : null}
    </div>
  );
}
