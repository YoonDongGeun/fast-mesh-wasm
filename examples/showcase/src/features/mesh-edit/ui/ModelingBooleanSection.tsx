// The boolean of two meshes: which is A and which is B, the operation, and
// whether both are kept.
import type { Item } from "../../../editor-core/document/types";
import { useDocument, useTool, useToolPanel, useUnlock } from "../../../editor-core/react";
import type { BooleanOperation } from "../../../engine/workbench-ops";
import { LockedNote } from "../../../shared/ui/LockedNote";
import { ReportLine } from "../../../shared/ui/ReportLine";
import { BooleanTool } from "../tools/boolean-tool";
import type { ModelingSectionProps } from "./modeling-section";

const OPERATIONS: readonly (readonly [op: BooleanOperation, label: string, formula: string])[] = [
  ["union", "Union", "A ∪ B"],
  ["intersect", "Intersection", "A ∩ B"],
  ["subtract", "Difference", "A − B"],
];

export function ModelingBooleanSection({ disabled, showHeading }: ModelingSectionProps) {
  const tool = useTool(BooleanTool);
  const { op: chosen, keepOriginals, report } = useToolPanel(tool);
  const items = useDocument((s) => s.items);
  const unlock = useUnlock();
  const { target, source } = tool;
  const { combine } = tool.commands;
  const locked = keepOriginals ? undefined : [target, source].find((item) => item?.locked);
  const indexOf = (item: Item | null) => (item === null ? "" : String(items.indexOf(item)));
  const meshAt = (index: string) => items[Number(index)]?.mesh ?? null;
  const options = items.map((item, index) => (
    <option key={item.id} value={String(index)}>
      {item.name}
    </option>
  ));

  return (
    <div className="op modeling-card">
      {showHeading ? <h3>Boolean CSG</h3> : null}
      <div className="picker">
        <span>A</span>
        <select
          aria-label="Boolean target mesh"
          data-modeling-boolean-target
          value={indexOf(target)}
          disabled={disabled}
          onChange={(e) => tool.set({ target: meshAt(e.currentTarget.value) })}
        >
          {options}
        </select>
      </div>
      <div className="picker">
        <span>B</span>
        <select
          aria-label="Boolean source mesh"
          data-modeling-boolean-source
          value={indexOf(source)}
          disabled={disabled}
          onChange={(e) => tool.set({ source: meshAt(e.currentTarget.value) })}
        >
          {options}
        </select>
      </div>
      <div className="modes modeling-bool-cards" role="group" aria-label="Boolean operation">
        {OPERATIONS.map(([op, label, formula]) => (
          <button
            key={op}
            type="button"
            className="visual-action-card bool-op-card"
            data-modeling-boolean-op={op}
            aria-pressed={chosen === op}
            disabled={disabled}
            onClick={() => tool.set({ op })}
          >
            <VennIcon op={op} />
            <span className="bool-card-title">{label}</span>
            <span className="bool-card-sym">{formula}</span>
          </button>
        ))}
      </div>
      <label className="check">
        <input
          type="checkbox"
          data-modeling-keep-originals
          checked={keepOriginals}
          disabled={disabled}
          onChange={(e) => tool.set({ keepOriginals: e.currentTarget.checked })}
        />
        Keep originals
      </label>
      <LockedNote item={locked} onUnlock={unlock} />
      <button
        type="button"
        className="primary modeling-primary-cta"
        data-modeling-boolean-run
        disabled={disabled || !combine.canExecute()}
        onClick={() => void combine.execute()}
      >
        Run Boolean
      </button>
      <ReportLine report={report} />
    </div>
  );
}

/** What is left of two circles. */
function VennIcon({ op }: { op: BooleanOperation }) {
  return (
    <svg viewBox="0 0 28 20" width="26" height="18" aria-hidden="true" className="bool-venn-icon">
      {op === "union" ? (
        <>
          <circle cx="10" cy="10" r="6.5" fill="currentColor" fillOpacity="0.28" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="18" cy="10" r="6.5" fill="currentColor" fillOpacity="0.28" stroke="currentColor" strokeWidth="1.5" />
        </>
      ) : op === "subtract" ? (
        <>
          <circle cx="10" cy="10" r="6.5" fill="currentColor" fillOpacity="0.32" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="18" cy="10" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeDasharray="2.5 2" />
        </>
      ) : (
        <>
          <circle cx="10" cy="10" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.3" opacity="0.6" />
          <circle cx="18" cy="10" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.3" opacity="0.6" />
          <path d="M14 4.8a6.5 6.5 0 0 1 0 10.4 6.5 6.5 0 0 1 0-10.4Z" fill="currentColor" fillOpacity="0.55" />
        </>
      )}
    </svg>
  );
}
