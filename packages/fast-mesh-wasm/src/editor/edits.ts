// Edits: every undoable change, from its start to its commit or cancel. An
// editor opens and closes its history steps here and nowhere else, so a
// committed edit is one undo step and one entry in a history list, or neither if
// it changed nothing. One edit is open at a time; the next one waits while the
// former lands, and what waits goes in the order it came. No React, DOM,
// Three.js, or WebAssembly glue.
import { reportListenerError } from "../core.js";
import type { MeshHandle } from "../handles.js";
import type { HistoryEntry } from "../history.js";
import type { HistoryStepMeta } from "../store/store-helpers.js";

/** The history steps {@link Edits} opens and closes; a `SceneStore` is one. */
export interface StepHost {
  beginStep(meta?: HistoryStepMeta): void;
  endStep(): boolean | void;
  cancelStep(): void;
  recordEntry(entry: HistoryEntry): void;
  /** Tells `Edits` of a step that something else ended (a cleared history, a restarted Worker). */
  onHistory?(listener: (event: { readonly type: string }) => void): () => void;
  /** Whether the latest step end, step cancel, undo or redo has yet to be answered (never, when absent). */
  readonly stepPending?: boolean;
  /** Whether the scene still reads as before the latest change, undo, redo or step cancel (never, when absent). */
  readonly changePending?: boolean;
  /** Resolves once neither is so. */
  settleStep?(): Promise<void> | void;
}

/** What became of an edit. */
export type EditOutcome = "committed" | "cancelled";

/** What an edit is about, for {@link Edits.begin}. */
export interface EditOptions {
  /** Its name in the history: `"Move"`, `"Fill Holes"`. */
  readonly label: string;
  /** A second line for the name, usually the mesh it changes. */
  readonly detail?: string;
  /**
   * The meshes there already that it reshapes, moves or removes, for
   * {@link EditsOptions.mayEdit}: none, when absent.
   */
  readonly changes?: readonly MeshHandle[];
  /**
   * Cancels the edit when aborted, unless `commit()` was called by then. Pass
   * the lifetime of the tool or view that owns the edit, so that none stays
   * open behind it.
   */
  readonly signal?: AbortSignal;
}

/**
 * One undoable change. What the engine is asked to do while it is open belongs
 * to it; `commit()` keeps all of that as one undo step, `cancel()` takes it back.
 */
export interface Edit {
  readonly label: string;
  /**
   * `null` when the edit is open. While it waits for what was asked for before
   * it, a promise that ends when it opens or is cancelled (see {@link signal}):
   * send nothing to the engine before then, and read only then what the change
   * starts from.
   */
  readonly ready: Promise<void> | null;
  /** Aborted when the edit is cancelled: check it after waiting for a result. */
  readonly signal: AbortSignal;
  /** Adds how to undo and redo a change outside the engine (a name, a group) to the edit's step. */
  recordEntry(entry: HistoryEntry): void;
  /**
   * Calls `run` once, when the edit ends: the latest registered first, and at
   * once when it has already ended. For what lives as long as the edit does.
   */
  onEnd(run: (outcome: EditOutcome) => void): void;
  /**
   * Keeps the change. With `after`, once that settles: the edit is then
   * cancelled if it rejects. From here on `cancel()` does nothing and the next
   * edit can begin. The promise ends when the step is in the history; it never
   * rejects (whoever made `after` reports its error).
   */
  commit(after?: Promise<unknown>): Promise<void>;
  /** Takes the change back, unless `commit()` was called. */
  cancel(): void;
}

/** Constructor options for {@link Edits}. */
export interface EditsOptions {
  readonly host: StepHost;
  /** Disposes the edits when aborted. */
  readonly lifetime?: AbortSignal;
  /** Called after the engine took an edit back, to bring what follows the scene in line with it. */
  readonly onAfterCancel?: () => void;
  /**
   * Asked of every edit as it opens: `false` keeps it from opening, because a
   * mesh that it changes is locked, say. Whoever began it learns no reason, so
   * tell the user here.
   */
  readonly mayEdit?: (options: EditOptions) => boolean;
}

/**
 * - `waiting`: what came before it is not done; nothing was sent to the engine.
 * - `open`: its step is open.
 * - `landing`: committed, its step open until what was sent is done.
 */
type EditState = "waiting" | "open" | "landing" | "ended";

class EditRecord implements Edit {
  state: EditState = "waiting";
  /** `commit()` was called: no longer the current edit, and not to be cancelled by its owner. */
  committed = false;
  /** What the commit waits for. */
  after: Promise<unknown> | undefined;
  outcome: EditOutcome | undefined;
  readonly controller = new AbortController();
  readonly onEnds: ((outcome: EditOutcome) => void)[] = [];
  readonly opened: Promise<void>;
  readonly finished: Promise<void>;
  resolveOpened!: () => void;
  resolveFinished!: () => void;
  readonly #edits: EditActions;

  constructor(
    readonly options: EditOptions,
    edits: EditActions,
  ) {
    this.#edits = edits;
    this.opened = new Promise((resolve) => {
      this.resolveOpened = resolve;
    });
    this.finished = new Promise((resolve) => {
      this.resolveFinished = resolve;
    });
  }

  get label(): string {
    return this.options.label;
  }

  get ready(): Promise<void> | null {
    return this.state === "waiting" ? this.opened : null;
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  recordEntry(entry: HistoryEntry): void {
    this.#edits.record(this, entry);
  }

  onEnd(run: (outcome: EditOutcome) => void): void {
    if (this.outcome === undefined) {
      this.onEnds.push(run);
    } else {
      callSafely(() => run(this.outcome as EditOutcome));
    }
  }

  commit(after?: Promise<unknown>): Promise<void> {
    this.#edits.commit(this, after);
    return this.finished;
  }

  readonly cancel = (): void => {
    if (!this.committed) {
      this.#edits.end(this, "cancelled");
    }
  };
}

/** What an edit asks of the {@link Edits} it came from. */
interface EditActions {
  record(edit: EditRecord, entry: HistoryEntry): void;
  commit(edit: EditRecord, after: Promise<unknown> | undefined): void;
  end(edit: EditRecord, outcome: EditOutcome): void;
}

function callSafely(run: () => void): void {
  try {
    run();
  } catch (error) {
    reportListenerError(error);
  }
}

const isStepNotOpen = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === "STEP_NOT_OPEN";

/** Opens, orders and ends the undoable changes of an editor. */
export class Edits {
  readonly #host: StepHost;
  readonly #lifetime?: AbortSignal;
  readonly #onAfterCancel?: () => void;
  readonly #mayEdit?: (options: EditOptions) => boolean;
  readonly #actions: EditActions;
  readonly #offHistory: (() => void) | undefined;
  /** What waits, in the order it came: edits, and jobs of {@link whenIdle}. */
  #line: (EditRecord | (() => void))[] = [];
  /** The edit whose step is open: open or landing. */
  #head: EditRecord | null = null;
  /** The edit begun and not yet committed: open or waiting. */
  #current: EditRecord | null = null;
  /** The next in line waits for the engine's answer. */
  #settling = false;
  #inJob = false;
  /** `Edits` itself is calling the host: the history events of that call are its own. */
  #calling = false;
  #disposed = false;

  constructor(options: EditsOptions) {
    this.#host = options.host;
    this.#lifetime = options.lifetime;
    this.#onAfterCancel = options.onAfterCancel;
    this.#mayEdit = options.mayEdit;
    this.#actions = {
      record: (edit, entry) => this.#record(edit, entry),
      commit: (edit, after) => this.#commit(edit, after),
      end: (edit, outcome) => this.#end(edit, outcome),
    };
    this.#offHistory = this.#host.onHistory?.((event) => {
      if (!this.#calling && this.#head !== null && event.type !== "commit") {
        // Something else undid, cancelled or cleared the open step.
        this.#end(this.#head, "cancelled", false);
      }
    });
    if (this.#lifetime?.aborted) {
      this.dispose();
    } else {
      this.#lifetime?.addEventListener("abort", this.dispose, { once: true });
    }
  }

  /** The edit begun and not yet committed or cancelled, open or waiting. While there is one, no other can begin. */
  get current(): Edit | null {
    return this.#current;
  }

  /**
   * Whether an edit begun now would have to wait: one is landing, something
   * else waits already, or the scene has yet to show what was done before it (an
   * undo, a move), from which the edit starts. A job of {@link whenIdle} goes
   * before what came after it, so an edit of its own does not wait for that.
   */
  get pending(): boolean {
    const lands = this.#head !== null && this.#head !== this.#current;
    return lands || (!this.#inJob && (this.#line.length > 0 || this.#host.changePending === true));
  }

  /**
   * Begins an edit: open at once, or waiting (see {@link Edit.ready}) while it
   * is {@link pending}. Returns `null` when it cannot begin: another is
   * {@link current}, `signal` is aborted, or {@link EditsOptions.mayEdit} refused
   * it (one that waits is asked about later, and cancelled then).
   */
  begin(options: EditOptions): Edit | null {
    const { signal } = options;
    if (this.#disposed || this.#current !== null || signal?.aborted) {
      return null;
    }
    const edit = new EditRecord(options, this.#actions);
    const waits = this.pending;
    this.#current = edit;
    if (waits) {
      this.#line.push(edit);
      this.#advance();
    } else {
      let opened = false;
      try {
        opened = this.#open(edit);
      } finally {
        if (!opened) {
          this.#current = null;
        }
      }
      if (!opened) {
        return null;
      }
    }
    if (signal !== undefined) {
      signal.addEventListener("abort", edit.cancel, { once: true });
      edit.onEnd(() => signal.removeEventListener("abort", edit.cancel));
      if (signal.aborted) {
        // By what the opening set off.
        edit.cancel();
      }
    }
    return edit;
  }

  /**
   * Calls `run` when nothing is left to do before it: at once if that is now,
   * otherwise after the edits and jobs before it, and after the engine answered
   * them all. Returns `false`, and never calls it, while an edit is {@link current}.
   * `run` must be done when it returns: it may begin an edit and commit it, not
   * leave one open.
   */
  whenIdle(run: () => void): boolean {
    if (this.#disposed || this.#current !== null) {
      return false;
    }
    if (!this.#inJob && !this.pending && this.#host.stepPending !== true) {
      this.#runJob(run);
    } else {
      this.#line.push(run);
      this.#advance();
    }
    return true;
  }

  /** Cancels what is open or waiting; nothing can begin any more. */
  readonly dispose = (): void => {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    this.#lifetime?.removeEventListener("abort", this.dispose);
    for (const item of [this.#head, ...this.#line]) {
      if (item instanceof EditRecord) {
        this.#end(item, "cancelled");
      }
    }
    this.#line = [];
    this.#offHistory?.();
  };

  #record(edit: EditRecord, entry: HistoryEntry): void {
    if (edit.state === "waiting") {
      throw new Error(`the edit "${edit.label}" is not open yet: wait for its ready`);
    }
    if (edit.state !== "ended") {
      this.#host.recordEntry(entry);
    }
  }

  /** Opens the step of an edit, unless that is refused; whether it did. */
  #open(edit: EditRecord): boolean {
    if (this.#mayEdit?.(edit.options) === false) {
      return false;
    }
    const { label, detail } = edit.options;
    this.#head = edit;
    edit.state = "open";
    try {
      this.#call(() => this.#host.beginStep({ label, ...(detail === undefined ? {} : { detail }), skipEmpty: true }));
    } catch (error) {
      this.#head = null;
      edit.state = "waiting";
      throw error;
    }
    edit.resolveOpened();
    return true;
  }

  #commit(edit: EditRecord, after: Promise<unknown> | undefined): void {
    if (edit.committed || edit.state === "ended") {
      return;
    }
    edit.committed = true;
    edit.after = after;
    // One that waits looks at it only when it opens.
    after?.catch(() => {});
    if (this.#current === edit) {
      this.#current = null;
    }
    if (edit.state === "open") {
      this.#land(edit);
    }
    // One that waits lands when it opens: see #advance.
  }

  #land(edit: EditRecord): void {
    const { after } = edit;
    if (after === undefined) {
      this.#end(edit, "committed");
      return;
    }
    edit.state = "landing";
    after.then(
      () => this.#end(edit, "committed"),
      () => this.#end(edit, "cancelled"),
    );
  }

  /** Ends an edit, once. `inStep` is false when its step is gone from the engine already. */
  #end(edit: EditRecord, wanted: EditOutcome, inStep = true): void {
    if (edit.state === "ended") {
      return;
    }
    const wasWaiting = edit.state === "waiting";
    edit.state = "ended";
    if (this.#current === edit) {
      this.#current = null;
    }
    let outcome = wanted;
    if (wasWaiting) {
      this.#line = this.#line.filter((item) => item !== edit);
    } else {
      if (inStep) {
        outcome = this.#close(wanted);
      }
      if (outcome === "cancelled" && this.#onAfterCancel !== undefined) {
        callSafely(this.#onAfterCancel);
      }
    }
    edit.outcome = outcome;
    if (outcome === "cancelled") {
      edit.controller.abort();
    }
    edit.resolveOpened();
    for (const run of edit.onEnds.splice(0).reverse()) {
      callSafely(() => run(outcome));
    }
    if (this.#head === edit) {
      // Only now: what begins in those calls opens after all of them.
      this.#head = null;
    }
    const finish = () => edit.resolveFinished();
    void Promise.resolve(edit.committed ? this.#host.settleStep?.() : undefined).then(finish, finish);
    this.#advance();
  }

  /** Closes the open step; says what became of it. */
  #close(wanted: EditOutcome): EditOutcome {
    try {
      this.#call(() => {
        if (wanted === "committed") {
          this.#host.endStep();
        } else {
          this.#host.cancelStep();
        }
      });
      return wanted;
    } catch (error) {
      // The engine dropped the step (it was restarted), or the store is gone.
      if (!isStepNotOpen(error) && !this.#disposed) {
        reportListenerError(error);
      }
      return "cancelled";
    }
  }

  #call(run: () => void): void {
    const before = this.#calling;
    this.#calling = true;
    try {
      run();
    } finally {
      this.#calling = before;
    }
  }

  /** Goes on with what waits, unless an edit is open or landing. */
  #advance(): void {
    while (!this.#disposed && !this.#inJob && !this.#settling && this.#head === null && this.#line.length > 0) {
      const next = this.#line[0];
      const isEdit = next instanceof EditRecord;
      // A job may be an undo: that needs to know which steps there are, too.
      if (this.#host.changePending === true || (!isEdit && this.#host.stepPending === true)) {
        this.#settling = true;
        const settled = () => {
          this.#settling = false;
          this.#advance();
        };
        void Promise.resolve(this.#host.settleStep?.()).then(settled, settled);
        return;
      }
      this.#line.shift();
      if (isEdit) {
        this.#openWaiting(next);
      } else {
        callSafely(() => this.#runJob(next));
      }
    }
  }

  #openWaiting(edit: EditRecord): void {
    let opened = false;
    try {
      opened = this.#open(edit);
    } catch (error) {
      reportListenerError(error);
    }
    if (!opened) {
      this.#end(edit, "cancelled");
    } else if (edit.committed) {
      // What its owner does on `ready` comes first: that is what it commits.
      void edit.opened.then(() => {
        if (edit.state === "open") {
          this.#land(edit);
        }
      });
    }
  }

  #runJob(run: () => void): void {
    // An edit that came after this job waits as the current one: the job goes
    // first, and may begin and commit an edit of its own.
    const waiting = this.#current;
    this.#current = null;
    this.#inJob = true;
    try {
      run();
    } finally {
      this.#inJob = false;
      const left = this.#current as EditRecord | null;
      this.#current = waiting;
      if (left !== null) {
        reportListenerError(new Error(`the edit "${left.label}" was left open by a whenIdle() job; it is cancelled`));
        left.cancel();
      }
      this.#advance();
    }
  }
}
