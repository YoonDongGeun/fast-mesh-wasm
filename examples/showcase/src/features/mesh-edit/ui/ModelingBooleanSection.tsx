// Boolean CSG section of the Modeling & Resampling panel: target/source mesh
// pickers, visual Venn operation cards, Keep originals toggle, and direct
// binding to `editor.commands.modeling.boolean`.
import { BOOLEAN_OPERATIONS, pickOtherMesh } from "../../../editor-core/commands";
import { useCommandRunner, useDocument, useEditor, useStoreSlice, useUnlock } from "../../../editor-core/react";
import type { Item } from "../../../editor-core/state/types";
import { LockedNote } from "../../../shared/ui/LockedNote";

export function ModelingBooleanSection(props: {
  items: readonly Item[];
  activeItem: Item | null;
  showHeading: boolean;
}) {
  const { items, activeItem, showHeading } = props;
  const editor = useEditor();
  const unlock = useUnlock();
  const cmd = editor.commands.modeling;
  const m = useStoreSlice(cmd.state, (s) => s);
  const boolPair = useDocument((s) => s.boolPair);
  const runner = useCommandRunner(editor);
  const busy = runner.busy;

  const resolvedTarget =
    (boolPair.target !== null && items.some((i) => i.mesh === boolPair.target) ? boolPair.target : null) ??
    activeItem?.mesh ??
    null;
  const resolvedSource = pickOtherMesh(items, resolvedTarget, boolPair.source);
  const targetItem = resolvedTarget === null ? null : (items.find((i) => i.mesh === resolvedTarget) ?? null);
  const sourceItem = resolvedSource === null ? null : (items.find((i) => i.mesh === resolvedSource) ?? null);
  const canBoolean =
    targetItem !== null &&
    sourceItem !== null &&
    cmd.boolean.canExecute({ target: targetItem.mesh, source: sourceItem.mesh });
  const locked = m.keepOriginals ? undefined : [targetItem, sourceItem].find((i) => i?.locked);

  return (
    <div className="op modeling-card">
      {showHeading ? <h3>Boolean CSG</h3> : null}
      <div className="picker">
        <span>A</span>
        <select
          aria-label="Boolean target mesh"
          data-modeling-boolean-target
          value={resolvedTarget === null ? "" : String(items.findIndex((i) => i.mesh === resolvedTarget))}
          disabled={busy}
          onChange={(e) => {
            const idx = Number(e.currentTarget.value);
            editor.document.setBoolPair({ target: items[idx]?.mesh ?? null });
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
          value={resolvedSource === null ? "" : String(items.findIndex((i) => i.mesh === resolvedSource))}
          disabled={busy}
          onChange={(e) => {
            const idx = Number(e.currentTarget.value);
            editor.document.setBoolPair({ source: items[idx]?.mesh ?? null });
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
              aria-pressed={m.boolOp === op}
              disabled={busy}
              onClick={() => cmd.patch({ boolOp: op })}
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
          checked={m.keepOriginals}
          disabled={busy}
          onChange={(e) => cmd.patch({ keepOriginals: e.currentTarget.checked })}
        />
        Keep originals
      </label>
      <LockedNote item={locked} onUnlock={unlock} />
      <button
        type="button"
        className="primary modeling-primary-cta"
        data-modeling-boolean-run
        disabled={busy || !canBoolean || items.length < 2}
        onClick={() => {
          if (targetItem !== null && sourceItem !== null) {
            void cmd.boolean.execute({ target: targetItem.mesh, source: sourceItem.mesh });
          }
        }}
      >
        Run Boolean
      </button>
    </div>
  );
}
