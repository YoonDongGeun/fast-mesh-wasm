// Transactions: every undoable change, from its start to its commit or cancel. An
// editor opens and closes its history steps here and nowhere else, so a committed
// transaction is one undo step and one entry in a history list, or neither if it
// changed nothing. One transaction is open at a time; the next one waits while the
// former lands, and what waits goes in the order it came. No React, DOM, Three.js,
// or WebAssembly glue.
import { reportListenerError } from "../core.js";
import type { MeshHandle } from "../handles.js";
import type { HistoryEntry } from "../history.js";
import type { HistoryStepMeta } from "../store/store-helpers.js";

/** The history steps {@link TransactionManager} opens and closes; a `SceneStore` is one. */
export interface StepHost {
  beginStep(meta?: HistoryStepMeta): void;
  endStep(): boolean | void;
  cancelStep(): void;
  recordEntry(entry: HistoryEntry): void;
  /** Tells `TransactionManager` of a step that something else ended (a cleared history, a restarted Worker). */
  onHistory?(listener: (event: { readonly type: string }) => void): () => void;
  /** Whether the latest step end, step cancel, undo or redo has yet to be answered (never, when absent). */
  readonly stepPending?: boolean;
  /** Whether the scene still reads as before the latest change, undo, redo or step cancel (never, when absent). */
  readonly changePending?: boolean;
  /** Resolves once neither is so. */
  settleStep?(): Promise<void> | void;
}

/** What became of a transaction. */
export type TransactionOutcome = "committed" | "cancelled";

/** What a transaction is about, for {@link TransactionManager.begin}. */
export interface TransactionOptions {
  /** Its name in the history: `"Move"`, `"Fill Holes"`. */
  readonly label: string;
  /** A second line for the name, usually the mesh it changes. */
  readonly detail?: string;
  /**
   * The meshes there already that it reshapes, moves or removes, for
   * {@link TransactionManagerOptions.mayEdit}: none, when absent.
   */
  readonly changes?: readonly MeshHandle[];
  /**
   * Cancels the transaction when aborted, unless `commit()` was called by then. Pass
   * the lifetime of the tool or view that owns the transaction, so that none stays
   * open behind it.
   */
  readonly signal?: AbortSignal;
}

/**
 * One undoable change. What the engine is asked to do while it is open belongs
 * to it; `commit()` keeps all of that as one undo step, `cancel()` takes it back.
 */
export interface Transaction {
  readonly label: string;
  /**
   * `null` when the transaction is open. While it waits for what was asked for
   * before it, a promise that ends when it opens or is cancelled (see {@link
   * signal}): send nothing to the engine before then, and read only then what the
   * change starts from.
   */
  readonly ready: Promise<void> | null;
  /** Aborted when the transaction is cancelled: check it after waiting for a result. */
  readonly signal: AbortSignal;
  /** Adds how to undo and redo a change outside the engine (a name, a group) to the transaction's step. */
  recordEntry(entry: HistoryEntry): void;
  /**
   * Calls `run` once, when the transaction ends: the latest registered first, and at
   * once when it has already ended. For what lives as long as the transaction does.
   */
  onEnd(run: (outcome: TransactionOutcome) => void): void;
  /**
   * Keeps the change. With `after`, once that settles: the transaction is then
   * cancelled if it rejects. From here on `cancel()` does nothing and the next
   * transaction can begin. The promise ends when the step is in the history; it
   * never rejects (whoever made `after` reports its error).
   */
  commit(after?: Promise<unknown>): Promise<void>;
  /** Takes the change back, unless `commit()` was called. */
  cancel(): void;
}

/** Constructor options for {@link TransactionManager}. */
export interface TransactionManagerOptions {
  readonly host: StepHost;
  /** Disposes the transactions when aborted. */
  readonly lifetime?: AbortSignal;
  /** Called after the engine took a transaction back, to bring what follows the scene in line with it. */
  readonly onAfterCancel?: () => void;
  /**
   * Asked of every transaction as it opens: `false` keeps it from opening, because a
   * mesh that it changes is locked, say. Whoever began it learns no reason, so
   * tell the user here.
   */
  readonly mayEdit?: (options: TransactionOptions) => boolean;
}

/**
 * - `waiting`: what came before it is not done; nothing was sent to the engine.
 * - `open`: its step is open.
 * - `landing`: committed, its step open until what was sent is done.
 */
type TransactionState = "waiting" | "open" | "landing" | "ended";

class TransactionRecord implements Transaction {
  state: TransactionState = "waiting";
  /** `commit()` was called: no longer the current transaction, and not to be cancelled by its owner. */
  committed = false;
  /** What the commit waits for. */
  after: Promise<unknown> | undefined;
  outcome: TransactionOutcome | undefined;
  readonly controller = new AbortController();
  readonly onEnds: ((outcome: TransactionOutcome) => void)[] = [];
  readonly opened: Promise<void>;
  readonly finished: Promise<void>;
  resolveOpened!: () => void;
  resolveFinished!: () => void;
  readonly #transactions: TransactionActions;

  constructor(
    readonly options: TransactionOptions,
    transactions: TransactionActions,
  ) {
    this.#transactions = transactions;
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
    this.#transactions.record(this, entry);
  }

  onEnd(run: (outcome: TransactionOutcome) => void): void {
    if (this.outcome === undefined) {
      this.onEnds.push(run);
    } else {
      callSafely(() => run(this.outcome as TransactionOutcome));
    }
  }

  commit(after?: Promise<unknown>): Promise<void> {
    this.#transactions.commit(this, after);
    return this.finished;
  }

  readonly cancel = (): void => {
    if (!this.committed) {
      this.#transactions.end(this, "cancelled");
    }
  };
}

/** What a transaction asks of the {@link TransactionManager} it came from. */
interface TransactionActions {
  record(transaction: TransactionRecord, entry: HistoryEntry): void;
  commit(transaction: TransactionRecord, after: Promise<unknown> | undefined): void;
  end(transaction: TransactionRecord, outcome: TransactionOutcome): void;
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
export class TransactionManager {
  readonly #host: StepHost;
  readonly #lifetime?: AbortSignal;
  readonly #onAfterCancel?: () => void;
  readonly #mayEdit?: (options: TransactionOptions) => boolean;
  readonly #actions: TransactionActions;
  readonly #offHistory: (() => void) | undefined;
  /** What waits, in the order it came: transactions, and jobs of {@link whenIdle}. */
  #line: (TransactionRecord | (() => void))[] = [];
  /** The transaction whose step is open: open or landing. */
  #head: TransactionRecord | null = null;
  /** The transaction begun and not yet committed: open or waiting. */
  #current: TransactionRecord | null = null;
  /** The next in line waits for the engine's answer. */
  #settling = false;
  #inJob = false;
  /** `TransactionManager` itself is calling the host: the history events of that call are its own. */
  #calling = false;
  #disposed = false;

  constructor(options: TransactionManagerOptions) {
    this.#host = options.host;
    this.#lifetime = options.lifetime;
    this.#onAfterCancel = options.onAfterCancel;
    this.#mayEdit = options.mayEdit;
    this.#actions = {
      record: (transaction, entry) => this.#record(transaction, entry),
      commit: (transaction, after) => this.#commit(transaction, after),
      end: (transaction, outcome) => this.#end(transaction, outcome),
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

  /**
   * The transaction begun and not yet committed or cancelled, open or waiting.
   * While there is one, no other can begin.
   */
  get current(): Transaction | null {
    return this.#current;
  }

  /**
   * Whether a transaction begun now would have to wait: one is landing, something
   * else waits already, or the scene has yet to show what was done before it (an
   * undo, a move), from which the transaction starts. A job of {@link whenIdle} goes
   * before what came after it, so a transaction of its own does not wait for that.
   */
  get pending(): boolean {
    const lands = this.#head !== null && this.#head !== this.#current;
    return lands || (!this.#inJob && (this.#line.length > 0 || this.#host.changePending === true));
  }

  /**
   * Begins a transaction: open at once, or waiting (see {@link Transaction.ready})
   * while it is {@link pending}. Returns `null` when it cannot begin: another is
   * {@link current}, `signal` is aborted, or {@link
   * TransactionManagerOptions.mayEdit} refused it (one that waits is asked about
   * later, and cancelled then).
   */
  begin(options: TransactionOptions): Transaction | null {
    const { signal } = options;
    if (this.#disposed || this.#current !== null || signal?.aborted) {
      return null;
    }
    const transaction = new TransactionRecord(options, this.#actions);
    const waits = this.pending;
    this.#current = transaction;
    if (waits) {
      this.#line.push(transaction);
      this.#advance();
    } else {
      let opened = false;
      try {
        opened = this.#open(transaction);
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
      signal.addEventListener("abort", transaction.cancel, { once: true });
      transaction.onEnd(() => signal.removeEventListener("abort", transaction.cancel));
      if (signal.aborted) {
        // By what the opening set off.
        transaction.cancel();
      }
    }
    return transaction;
  }

  /**
   * Calls `run` when nothing is left to do before it: at once if that is now,
   * otherwise after the transactions and jobs before it, and after the engine
   * answered them all. Returns `false`, and never calls it, while a transaction is
   * {@link current}. `run` must be done when it returns: it may begin a transaction
   * and commit it, not leave one open.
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
      if (item instanceof TransactionRecord) {
        this.#end(item, "cancelled");
      }
    }
    this.#line = [];
    this.#offHistory?.();
  };

  #record(transaction: TransactionRecord, entry: HistoryEntry): void {
    if (transaction.state === "waiting") {
      throw new Error(`the transaction "${transaction.label}" is not open yet: wait for its ready`);
    }
    if (transaction.state !== "ended") {
      this.#host.recordEntry(entry);
    }
  }

  /** Opens the step of a transaction, unless that is refused; whether it did. */
  #open(transaction: TransactionRecord): boolean {
    if (this.#mayEdit?.(transaction.options) === false) {
      return false;
    }
    const { label, detail } = transaction.options;
    this.#head = transaction;
    transaction.state = "open";
    try {
      this.#call(() => this.#host.beginStep({ label, ...(detail === undefined ? {} : { detail }), skipEmpty: true }));
    } catch (error) {
      this.#head = null;
      transaction.state = "waiting";
      throw error;
    }
    transaction.resolveOpened();
    return true;
  }

  #commit(transaction: TransactionRecord, after: Promise<unknown> | undefined): void {
    if (transaction.committed || transaction.state === "ended") {
      return;
    }
    transaction.committed = true;
    transaction.after = after;
    // One that waits looks at it only when it opens.
    after?.catch(() => {});
    if (this.#current === transaction) {
      this.#current = null;
    }
    if (transaction.state === "open") {
      this.#land(transaction);
    }
    // One that waits lands when it opens: see #advance.
  }

  #land(transaction: TransactionRecord): void {
    const { after } = transaction;
    if (after === undefined) {
      this.#end(transaction, "committed");
      return;
    }
    transaction.state = "landing";
    after.then(
      () => this.#end(transaction, "committed"),
      () => this.#end(transaction, "cancelled"),
    );
  }

  /** Ends a transaction, once. `inStep` is false when its step is gone from the engine already. */
  #end(transaction: TransactionRecord, wanted: TransactionOutcome, inStep = true): void {
    if (transaction.state === "ended") {
      return;
    }
    const wasWaiting = transaction.state === "waiting";
    transaction.state = "ended";
    if (this.#current === transaction) {
      this.#current = null;
    }
    let outcome = wanted;
    if (wasWaiting) {
      this.#line = this.#line.filter((item) => item !== transaction);
    } else {
      if (inStep) {
        outcome = this.#close(wanted);
      }
      if (outcome === "cancelled" && this.#onAfterCancel !== undefined) {
        callSafely(this.#onAfterCancel);
      }
    }
    transaction.outcome = outcome;
    if (outcome === "cancelled") {
      transaction.controller.abort();
    }
    transaction.resolveOpened();
    for (const run of transaction.onEnds.splice(0).reverse()) {
      callSafely(() => run(outcome));
    }
    if (this.#head === transaction) {
      // Only now: what begins in those calls opens after all of them.
      this.#head = null;
    }
    const finish = () => transaction.resolveFinished();
    void Promise.resolve(transaction.committed ? this.#host.settleStep?.() : undefined).then(finish, finish);
    this.#advance();
  }

  /** Closes the open step; says what became of it. */
  #close(wanted: TransactionOutcome): TransactionOutcome {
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

  /** Goes on with what waits, unless a transaction is open or landing. */
  #advance(): void {
    while (!this.#disposed && !this.#inJob && !this.#settling && this.#head === null && this.#line.length > 0) {
      const next = this.#line[0];
      const isTransaction = next instanceof TransactionRecord;
      // A job may be an undo: that needs to know which steps there are, too.
      if (this.#host.changePending === true || (!isTransaction && this.#host.stepPending === true)) {
        this.#settling = true;
        const settled = () => {
          this.#settling = false;
          this.#advance();
        };
        void Promise.resolve(this.#host.settleStep?.()).then(settled, settled);
        return;
      }
      this.#line.shift();
      if (isTransaction) {
        this.#openWaiting(next);
      } else {
        callSafely(() => this.#runJob(next));
      }
    }
  }

  #openWaiting(transaction: TransactionRecord): void {
    let opened = false;
    try {
      opened = this.#open(transaction);
    } catch (error) {
      reportListenerError(error);
    }
    if (!opened) {
      this.#end(transaction, "cancelled");
    } else if (transaction.committed) {
      // What its owner does on `ready` comes first: that is what it commits.
      void transaction.opened.then(() => {
        if (transaction.state === "open") {
          this.#land(transaction);
        }
      });
    }
  }

  #runJob(run: () => void): void {
    // A transaction that came after this job waits as the current one: the job goes
    // first, and may begin and commit a transaction of its own.
    const waiting = this.#current;
    this.#current = null;
    this.#inJob = true;
    try {
      run();
    } finally {
      this.#inJob = false;
      const left = this.#current as TransactionRecord | null;
      this.#current = waiting;
      if (left !== null) {
        reportListenerError(
          new Error(`the transaction "${left.label}" was left open by a whenIdle() job; it is cancelled`),
        );
        left.cancel();
      }
      this.#advance();
    }
  }
}
