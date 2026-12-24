// For what is too dear to compute while the scene still changes: runs it once a
// burst of changes has paused and no edit, drag or command goes on.
import type { Editor } from "../../../editor-core";
import type { ViewportRuntime } from "../../../viewport/ux/viewport-runtime";

export interface WhenStill {
  /** Starts the pause over. */
  schedule(): void;
  /** Forgets what was scheduled. */
  cancel(): void;
}

/**
 * Calls `run` `ms` after the latest `schedule()`: later while an edit is open
 * or the gizmo is held, or while `hold` says so, and only after the edits that
 * land have landed (they change the scene once more).
 */
export function whenStill(
  { editor, runtime, hold = () => false }: { editor: Pick<Editor, "edits">; runtime: ViewportRuntime; hold?: () => boolean },
  ms: number,
  run: () => void,
): WhenStill {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let turn = 0;
  const cancel = () => {
    turn++;
    clearTimeout(timer);
  };
  const schedule = () => {
    cancel();
    const mine = turn;
    timer = setTimeout(() => {
      if (editor.edits.current !== null || runtime.dragging || hold()) {
        schedule();
      } else if (editor.edits.pending) {
        editor.edits.whenIdle(() => {
          if (turn === mine) {
            schedule();
          }
        });
      } else {
        run();
      }
    }, ms);
  };
  return { schedule, cancel };
}
