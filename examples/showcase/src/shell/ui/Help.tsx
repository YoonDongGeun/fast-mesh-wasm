// The shortcut overlay (`?`) and the first-run tour card: text-first, no new
// dependencies. Anchors are `[data-tour]` attributes on the panels and the
// viewport toolbar; the active one gets `.tour-spot` while its step shows.
import { TOUR_STEPS } from "../ux/tour";
import { useTourSpot } from "../ux/use-help-tour";

// Exported for tests: the overlay must name every binding in App's keyboard
// handler, `app/ux/use-keyboard-shortcuts.ts` (T/R, Ctrl+Z / Ctrl+Shift+Z /
// Ctrl+Y, F, W, Esc, ?).
export const SHORTCUTS: Array<[string, string]> = [
  ["T / R", "Move / rotate gizmo"],
  ["S", "Scale gizmo"],
  ["Ctrl+Z · Ctrl+Shift+Z (Ctrl+Y)", "Undo / redo"],
  ["F", "Frame the selection"],
  ["H", "Hide / show selected mesh"],
  ["W", "Wireframe every mesh"],
  ["Right-click", "Context menu on mesh, viewport or scene tree"],
  ["1 / 3 / 7 · Shift", "Front / left / top view · Shift: back / right / bottom"],
  ["Ctrl+K · /", "Search commands"],
  ["Esc", "Disarm, cancel the pick, deselect"],
  ["?", "This help"],
];

const SHORTCUT_GROUPS: readonly { title: string; items: readonly [string, string][] }[] = [
  {
    title: "Transform & Edit",
    items: [
      ["T / R", "Move / rotate gizmo"],
      ["S", "Scale gizmo"],
      ["Ctrl+Z · Ctrl+Shift+Z (Ctrl+Y)", "Undo / redo"],
      ["Right-click", "Context menu on mesh, viewport or scene tree"],
    ],
  },
  {
    title: "Navigation & View",
    items: [
      ["F", "Frame the selection"],
      ["H", "Hide / show selected mesh"],
      ["W", "Wireframe every mesh"],
      ["1 / 3 / 7 · Shift", "Front / left / top view · Shift: back / right / bottom"],
    ],
  },
  {
    title: "Quick Search & Workspace",
    items: [
      ["Ctrl+K · /", "Search commands & tools"],
      ["Esc", "Disarm, cancel the pick, deselect"],
      ["?", "This help"],
    ],
  },
];

export function HelpOverlay(props: { onClose: () => void; onStartTour: () => void }) {
  const { onClose, onStartTour } = props;
  return (
    <div
      className="help-scrim"
      data-help-overlay
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <section className="help-card help-card-hud" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
        <header className="panel-head">
          <h2>Keyboard Shortcuts</h2>
          <button type="button" data-action="help-close" onClick={onClose}>
            Close
          </button>
        </header>
        <div className="help-groups" data-help-groups>
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title} className="help-group">
              <h3 className="help-group-title">{group.title}</h3>
              <dl className="keys">
                {group.items.map(([keys, what]) => (
                  <div key={keys}>
                    <dt>{keys}</dt>
                    <dd>{what}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
        <div className="help-foot">
          <p className="muted small">New here? The tour walks the mesh list, the gizmo, repair and collision.</p>
          <button type="button" className="primary" data-action="tour-start" onClick={onStartTour}>
            Take the tour
          </button>
        </div>
      </section>
    </div>
  );
}

export function TourCard(props: { index: number; onNext: () => void; onBack: () => void; onDone: () => void }) {
  const { index, onNext, onBack, onDone } = props;
  const step = TOUR_STEPS[index];
  const last = index === TOUR_STEPS.length - 1;

  useTourSpot(step);

  if (step === undefined) {
    return null;
  }
  return (
    <section className="tour-card" role="dialog" aria-label={`Tour: ${step.title}`} data-tour-card data-tour-step={index}>
      <header className="panel-head">
        <h2>
          {index + 1} of {TOUR_STEPS.length} · {step.title}
        </h2>
        <button type="button" data-action="tour-skip" onClick={onDone} title="Dismiss the tour">
          Skip
        </button>
      </header>
      <p>{step.body}</p>
      <div className="tour-nav">
        <button type="button" data-action="tour-back" onClick={onBack} disabled={index === 0}>
          Back
        </button>
        <button type="button" className="primary" data-action={last ? "tour-done" : "tour-next"} onClick={onNext}>
          {last ? "Done" : "Next"}
        </button>
      </div>
    </section>
  );
}
