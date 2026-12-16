// Boolean CSG section of the Modeling & Resampling panel: target/source mesh
// pickers, visual Venn operation cards, Keep originals toggle, and Run CTA.
import type { Item } from "../../../app/state/app-state";
import { BOOLEAN_OPERATIONS, type useModelingOps } from "../ux/use-modeling-ops";

export function ModelingBooleanSection(props: {
  items: readonly Item[];
  ops: ReturnType<typeof useModelingOps>;
  showHeading: boolean;
}) {
  const { items, ops, showHeading } = props;
  return (
    <div className="op modeling-card">
      {showHeading ? <h3>Boolean CSG</h3> : null}
      <div className="picker">
        <span>A</span>
        <select
          aria-label="Boolean target mesh"
          data-modeling-boolean-target
          value={ops.resolvedTarget === null ? "" : String(items.findIndex((i) => i.mesh === ops.resolvedTarget))}
          disabled={ops.busy !== null}
          onChange={(e) => {
            const idx = Number(e.currentTarget.value);
            ops.setBoolTarget(items[idx]?.mesh ?? null);
          }}
        >
          {items.map((it, idx) => (
            <option key={it.id} value={String(idx)}>
              {it.name}
            </option>
          ))}
        </select>
      </div>
      <div className="picker">
        <span>B</span>
        <select
          aria-label="Boolean source mesh"
          data-modeling-boolean-source
          value={ops.resolvedSource === null ? "" : String(items.findIndex((i) => i.mesh === ops.resolvedSource))}
          disabled={ops.busy !== null}
          onChange={(e) => {
            const idx = Number(e.currentTarget.value);
            ops.setBoolSource(items[idx]?.mesh ?? null);
          }}
        >
          {items.map((it, idx) => (
            <option key={it.id} value={String(idx)}>
              {it.name}
            </option>
          ))}
        </select>
      </div>
      <div className="modes modeling-bool-cards" role="group" aria-label="Boolean operation">
        {BOOLEAN_OPERATIONS.map(([op, label]) => {
          const formula = op === "union" ? "A ∪ B" : op === "subtract" ? "A − B" : "A ∩ B";
          return (
            <button
              key={op}
              type="button"
              className="visual-action-card bool-op-card"
              data-modeling-boolean-op={op}
              aria-pressed={ops.boolOp === op}
              disabled={ops.busy !== null}
              onClick={() => ops.setBoolOp(op)}
            >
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
              <span className="bool-card-title">{label}</span>
              <span className="bool-card-sym">{formula}</span>
            </button>
          );
        })}
      </div>
      <label className="check">
        <input
          type="checkbox"
          data-modeling-keep-originals
          checked={ops.keepOriginals}
          disabled={ops.busy !== null}
          onChange={(e) => ops.setKeepOriginals(e.currentTarget.checked)}
        />
        Keep originals
      </label>
      <button
        type="button"
        className="primary modeling-primary-cta"
        data-modeling-boolean-run
        disabled={ops.busy !== null || ops.targetItem === null || ops.sourceItem === null || items.length < 2}
        onClick={() => ops.runBoolean()}
      >
        Run Boolean
      </button>
    </div>
  );
}
