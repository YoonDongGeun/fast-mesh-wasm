// For what is too dear to compute while the scene still changes: runs it once a
// burst of changes has paused and no transaction, drag or command goes on.
import type { Editor } from "../../../editor-core/editor";

export interface WhenStill {
  /** Starts the pause over. */
  schedule(): void;
  /** Forgets what was scheduled. */
  cancel(): void;
}

/**
 * Calls `run` `ms` after the latest `schedule()`: later while a transaction is open
 * or something is dragged, or while `hold` says so, and only after the transactions
 * that land have landed (they change the scene once more).
 */
export function whenStill(
  { transactions, pointer }: Pick<Editor, "transactions" | "pointer">,
  ms: number,
  run: () => void,
  hold = () => false,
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
      if (transactions.current !== null || pointer.dragging || hold()) {
        schedule();
      } else if (transactions.pending) {
        transactions.whenIdle(() => {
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
