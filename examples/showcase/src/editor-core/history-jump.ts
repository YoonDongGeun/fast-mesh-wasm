// Goes to a row of the History bar: one undo or redo after the other, each once
// the engine has answered the one before. Zero React, Three.js or DOM.
import type { Editor } from "./editor";

export class HistoryJump {
  readonly #editor: Pick<Editor, "transactions" | "runner" | "store" | "view">;
  /** The row to go to; `null` when it is there. */
  #target: number | null = null;
  /** The row the last step should have led to; `null` before the first. */
  #expected: number | null = null;

  constructor(editor: Pick<Editor, "transactions" | "runner" | "store" | "view">) {
    this.#editor = editor;
  }

  /** Goes to `row`; called while it still goes to another, it turns to this one. Ignored while undo is. */
  to(row: number): void {
    if (this.#editor.runner.busy) {
      return;
    }
    const going = this.#target !== null;
    this.#target = row;
    if (!going) {
      this.#expected = null;
      this.#next();
    }
  }

  #next(): void {
    if (!this.#editor.transactions.whenIdle(this.#step)) {
      this.#target = null;
    }
  }

  readonly #step = (): void => {
    const { store, view } = this.#editor;
    const { cursor } = view.getSnapshot().historyStack;
    // The history went elsewhere: it has no more steps, or the user changed something meanwhile.
    const lost = this.#expected !== null && cursor !== this.#expected;
    if (this.#target === null || this.#target === cursor || lost) {
      this.#target = null;
      return;
    }
    if (this.#target < cursor) {
      this.#expected = cursor - 1;
      store.undo();
    } else {
      this.#expected = cursor + 1;
      store.redo();
    }
    this.#next();
  };
}
