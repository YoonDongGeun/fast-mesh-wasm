// Collapsible bottom History Stack timeline bar:
// displays committed steps in sequence, highlights the active cursor,
// dims undone redoable steps, and lets the user jump directly to any step.
import { useEffect, useRef } from "react";
import { type AppState, useWorkspaceState } from "../../app/state/app-state";
import { useUndoRedo } from "../../app/ux/use-undo-redo";
import { Icon } from "../../shared/ui/Icons";

export function HistoryBar(props: { app: AppState }) {
  const { app } = props;
  const open = useWorkspaceState(app.workspace, (s) => s.historyOpen);
  const stack = useWorkspaceState(app.workspace, (s) => s.historyStack);
  const { canUndo, canRedo, undo, redo } = useUndoRedo();
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || !scrollRef.current) return;
    const active = scrollRef.current.querySelector('[aria-current="step"]');
    if (active && typeof (active as HTMLElement).scrollIntoView === "function") {
      (active as HTMLElement).scrollIntoView({ inline: "nearest", block: "nearest" });
    }
  }, [open, stack.cursor, stack.steps.length]);

  if (!open) {
    return null;
  }

  const jumpTo = (target: number) => {
    const delta = target - stack.cursor;
    if (delta < 0) {
      for (let i = 0; i < -delta; i++) {
        undo();
      }
    } else if (delta > 0) {
      for (let i = 0; i < delta; i++) {
        redo();
      }
    }
  };

  return (
    <section className="history-tray" aria-label="History stack" data-history-tray>
      <div className="history-tray-head">
        <span className="history-tray-title">
          History ({stack.cursor}/{stack.steps.length})
        </span>
        <div className="history-tray-controls">
          <button
            type="button"
            className="small"
            data-history-undo
            disabled={!canUndo}
            onClick={undo}
            title="Undo one step (Ctrl+Z)"
          >
            <Icon name="undo" size={12} /> Undo
          </button>
          <button
            type="button"
            className="small"
            data-history-redo
            disabled={!canRedo}
            onClick={redo}
            title="Redo one step (Ctrl+Shift+Z)"
          >
            <Icon name="redo" size={12} /> Redo
          </button>
          <button
            type="button"
            className="scene-row-icon"
            data-action="close-history"
            aria-label="Hide history bar"
            onClick={() => app.setHistoryOpen(false)}
          >
            <Icon name="close" size={13} />
          </button>
        </div>
      </div>

      <div ref={scrollRef} className="history-steps" role="list">
        <button
          type="button"
          role="listitem"
          className={`history-chip${stack.cursor === 0 ? " is-active" : " is-past"}`}
          data-history-step={0}
          aria-current={stack.cursor === 0 ? "step" : undefined}
          onClick={() => jumpTo(0)}
          title="Jump to initial state"
        >
          <span className="history-chip-idx">0</span>
          <span className="history-chip-label">Initial</span>
        </button>

        {stack.steps.map((step, i) => {
          const idx = i + 1;
          const active = stack.cursor === idx;
          const undone = idx > stack.cursor;
          const cls = active ? "is-active" : undone ? "is-undone" : "is-past";
          return (
            <button
              key={step.id}
              type="button"
              role="listitem"
              className={`history-chip ${cls}`}
              data-history-step={idx}
              aria-current={active ? "step" : undefined}
              onClick={() => jumpTo(idx)}
              title={step.detail ? `${step.label} · ${step.detail}` : step.label}
            >
              <span className="history-chip-idx">{idx}</span>
              <span className="history-chip-label">{step.label}</span>
              {step.detail ? <span className="history-chip-detail">{step.detail}</span> : null}
            </button>
          );
        })}
      </div>
    </section>
  );
}
