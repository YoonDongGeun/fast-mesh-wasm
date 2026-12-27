// Unit tests for headless CommandRunner & EditorCommand primitives in fast-mesh-wasm/editor.
import { describe, expect, it, vi } from "vitest";
import {
  CommandRunner,
  type CommandRunnerOptions,
  type EditorCommand,
  type EditorCore,
  type StepHost,
  TransactionManager,
  type TransactionManagerOptions,
  type TransactionOptions,
} from "../src/editor/index.js";
import type { MeshHandle } from "../src/handles.js";

function mockHost() {
  const calls: string[] = [];
  const entries: Array<{ undo(): void; redo(): void }> = [];
  const host: StepHost = {
    beginStep: (meta) => calls.push(`begin:${meta?.label ?? ""}`),
    endStep: () => { calls.push("end"); },
    cancelStep: () => calls.push("cancel"),
    recordEntry: (e) => {
      calls.push("entry");
      entries.push(e);
    },
  };
  return { host, calls, entries };
}

/** A runner over transactions of its own, as `BaseEditorCore` makes them. */
function runnerOver(
  host: StepHost,
  options: Omit<CommandRunnerOptions, "transactions"> & Pick<TransactionManagerOptions, "onAfterCancel"> = {},
): CommandRunner {
  const { onAfterCancel, ...rest } = options;
  return new CommandRunner({ transactions: new TransactionManager({ host, onAfterCancel }), ...rest });
}

describe("CommandRunner", () => {
  it("completes consecutive runSync calls synchronously with recordEntry and immediate busy reset", () => {
    const { host, calls } = mockHost();
    const runner = runnerOver(host);
    const r1 = runner.runSync({ id: "a", label: "Rename" }, (ctx) => {
      ctx.recordEntry({ undo: () => {}, redo: () => {} });
      return "ok1";
    });
    const r2 = runner.runSync({ id: "b", label: "Lock" }, (ctx) => {
      ctx.recordEntry({ undo: () => {}, redo: () => {} });
      return "ok2";
    });
    expect(r1).toBe("ok1");
    expect(r2).toBe("ok2");
    expect(runner.busy).toBe(false);
    expect(calls).toEqual(["begin:Rename", "entry", "end", "begin:Lock", "entry", "end"]);
  });

  it("cancels empty step on markNoOp and invokes onAfterCancel without setting lastError", () => {
    const { host, calls } = mockHost();
    const onAfterCancel = vi.fn();
    const runner = runnerOver(host, { onAfterCancel });
    runner.runSync({ label: "Rename" }, (ctx) => ctx.markNoOp());
    expect(calls).toEqual(["begin:Rename", "cancel"]);
    expect(onAfterCancel).toHaveBeenCalledTimes(1);
    expect(runner.getSnapshot().lastError).toBeNull();
  });

  it("blocks re-entrant runs during async execution and rolls back cleanly on error or dispose", async () => {
    const { host, calls } = mockHost();
    const onAfterCancel = vi.fn();
    const onError = vi.fn();
    const runner = runnerOver(host, { onAfterCancel, onError });
    let rejectJob!: (e: Error) => void;
    const pending = runner.run({ id: "bool", label: "Boolean" }, () => new Promise((_, rej) => { rejectJob = rej; }));
    expect(runner.busy).toBe(true);
    expect(runner.runSync({ label: "Ignored" }, () => 1)).toBeUndefined();
    expect(() => runner.runSync({ label: "Throws", reentrant: "throw" }, () => 1)).toThrow();
    rejectJob(new Error("empty result"));
    await expect(pending).resolves.toBeUndefined();
    expect(runner.busy).toBe(false);
    expect(calls).toEqual(["begin:Boolean", "cancel"]);
    expect(onAfterCancel).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(runner.getSnapshot().lastError?.message).toContain("empty result");
  });

  it("aborts in-flight async run and cancels open step when disposed", async () => {
    const { host, calls } = mockHost();
    const runner = runnerOver(host);
    let resolveJob!: () => void;
    let observedAbort = false;
    const p = runner.run({ label: "Remesh" }, (ctx) => {
      ctx.signal.addEventListener("abort", () => { observedAbort = true; });
      return new Promise<void>((res) => { resolveJob = res; });
    });
    runner.dispose();
    resolveJob();
    await expect(p).resolves.toBeUndefined();
    expect(observedAbort).toBe(true);
    expect(calls).toEqual(["begin:Remesh", "cancel"]);
    expect(runner.busy).toBe(false);
  });

  it("skips beginStep/endStep/cancelStep when recordHistory is false", async () => {
    const { host, calls } = mockHost();
    const runner = runnerOver(host);

    const syncRes = runner.runSync({ label: "Inspect", recordHistory: false }, (ctx) => {
      ctx.recordEntry({ undo: () => {}, redo: () => {} });
      return 42;
    });
    expect(syncRes).toBe(42);
    expect(calls).toEqual([]);

    await expect(
      runner.run({ label: "AsyncInspect", recordHistory: false }, async () => "done"),
    ).resolves.toBe("done");
    expect(calls).toEqual([]);
  });

  it("handles reentrant === 'throw' in async run and rethrow === true on errors", async () => {
    const { host, calls } = mockHost();
    const onRunError = vi.fn();
    const runner = runnerOver(host);

    let resolveFirst!: () => void;
    const first = runner.run({ id: "op1", label: "First", busyLabel: "Working..." }, () =>
      new Promise<void>((res) => { resolveFirst = res; }),
    );
    expect(runner.getSnapshot()).toMatchObject({
      busy: true,
      activeId: "op1",
      activeLabel: "Working...",
    });

    await expect(
      runner.run({ label: "Second", reentrant: "throw" }, async () => "nope"),
    ).rejects.toThrow(/busy/i);

    resolveFirst();
    await first;

    expect(() =>
      runner.runSync({ id: "bad", label: "BadSync", rethrow: true, onError: onRunError }, () => {
        throw new Error("boom sync");
      }),
    ).toThrow("boom sync");
    expect(onRunError).toHaveBeenCalledTimes(1);
    expect(runner.getSnapshot().lastError).toMatchObject({ id: "bad", message: "boom sync" });

    runner.clearError();
    expect(runner.getSnapshot().lastError).toBeNull();
    expect(calls).toEqual(["begin:First", "end", "begin:BadSync", "cancel"]);
  });

  it("returns stable snapshot references when unchanged and notifies subscribers on transitions", () => {
    const { host } = mockHost();
    const runner = runnerOver(host);
    const listener = vi.fn();
    const unsub = runner.subscribe(listener);

    const s0 = runner.getSnapshot();
    expect(runner.getSnapshot()).toBe(s0);

    runner.clearError(); // no-op since lastError is already null
    expect(runner.getSnapshot()).toBe(s0);
    expect(listener).not.toHaveBeenCalled();

    runner.runSync({ id: "x", label: "X" }, () => {
      expect(runner.getSnapshot().busy).toBe(true);
    });
    expect(listener).toHaveBeenCalledTimes(2);
    const s1 = runner.getSnapshot();
    expect(s1).not.toBe(s0);
    expect(runner.getSnapshot()).toBe(s1);

    unsub();
    runner.runSync({ id: "y", label: "Y" }, () => {});
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("aborts and ignores new runs when lifetime signal aborts, and types EditorCommand / EditorCore.runner", async () => {
    const { host, calls } = mockHost();
    const lifetime = new AbortController();
    const runner = runnerOver(host, { lifetime: lifetime.signal });

    let aborted = false;
    let resolveJob!: () => void;
    const p = runner.run({ label: "Live" }, (ctx) => {
      ctx.signal.addEventListener("abort", () => { aborted = true; });
      return new Promise<string>((res) => { resolveJob = () => res("finished"); });
    });

    lifetime.abort();
    resolveJob();
    await expect(p).resolves.toBeUndefined();
    expect(aborted).toBe(true);
    expect(calls).toEqual(["begin:Live", "cancel"]);
    expect(runner.runSync({ label: "AfterAbort" }, () => 1)).toBeUndefined();
    await expect(runner.run({ label: "AfterAbortAsync" }, async () => 1)).resolves.toBeUndefined();

    const cmd: EditorCommand<[string], number> = {
      id: "len",
      label: "Length",
      shortcut: "Mod+L",
      canExecute: (v) => v.length > 0,
      execute: (v) => v.length,
    };
    expect(cmd.canExecute("hi")).toBe(true);
    expect(cmd.execute("hi")).toBe(2);

    const hasOptionalRunner: Pick<EditorCore, "runner"> = { runner };
    expect(hasOptionalRunner.runner).toBe(runner);
  });

  it("aborts cleanly when a subscriber disposes or aborts lifetime during the busy transition", async () => {
    const { host, calls } = mockHost();
    const runner = runnerOver(host);
    const body = vi.fn(() => "should-not-run");

    runner.subscribe(() => {
      if (runner.busy) {
        runner.dispose();
      }
    });

    expect(runner.runSync({ id: "sub", label: "SubDispose" }, body)).toBeUndefined();
    expect(body).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
    expect(runner.busy).toBe(false);
    expect(runner.getSnapshot()).toMatchObject({ busy: false, activeId: null, activeLabel: null });

    const host2 = mockHost();
    const lifetime = new AbortController();
    const runner2 = runnerOver(host2.host, { lifetime: lifetime.signal });
    const asyncBody = vi.fn(async () => "should-not-run");
    runner2.subscribe(() => {
      if (runner2.busy) {
        lifetime.abort();
      }
    });

    await expect(runner2.run({ id: "sub2", label: "SubAbort" }, asyncBody)).resolves.toBeUndefined();
    expect(asyncBody).not.toHaveBeenCalled();
    expect(host2.calls).toEqual([]);
    expect(runner2.busy).toBe(false);
    expect(runner2.getSnapshot()).toMatchObject({ busy: false, activeId: null, activeLabel: null });
  });

  it("treats abort-driven rejections after dispose or lifetime.abort as cancellation without lastError, onError, or rethrow", async () => {
    // Case 1: dispose() followed by rejection
    const { host: h1, calls: c1 } = mockHost();
    const runnerError1 = vi.fn();
    const runError1 = vi.fn();
    const runner1 = runnerOver(h1, { onError: runnerError1 });
    let reject1!: (err: unknown) => void;

    const p1 = runner1.run(
      { id: "j1", label: "Job1", rethrow: true, onError: runError1 },
      () => new Promise((_, rej) => { reject1 = rej; }),
    );
    runner1.dispose();
    reject1(new Error("aborted after dispose"));
    await expect(p1).resolves.toBeUndefined();
    expect(c1).toEqual(["begin:Job1", "cancel"]);
    expect(runner1.getSnapshot().lastError).toBeNull();
    expect(runError1).not.toHaveBeenCalled();
    expect(runnerError1).not.toHaveBeenCalled();

    // Case 2: lifetime.abort() followed by rejection
    const { host: h2, calls: c2 } = mockHost();
    const lifetime = new AbortController();
    const runnerError2 = vi.fn();
    const runError2 = vi.fn();
    const runner2 = runnerOver(h2, { lifetime: lifetime.signal, onError: runnerError2 });
    let reject2!: (err: unknown) => void;

    const p2 = runner2.run(
      { id: "j2", label: "Job2", rethrow: true, onError: runError2 },
      () => new Promise((_, rej) => { reject2 = rej; }),
    );
    lifetime.abort();
    reject2(new Error("aborted after lifetime"));
    await expect(p2).resolves.toBeUndefined();
    expect(c2).toEqual(["begin:Job2", "cancel"]);
    expect(runner2.getSnapshot().lastError).toBeNull();
    expect(runError2).not.toHaveBeenCalled();
    expect(runnerError2).not.toHaveBeenCalled();
  });

  it("does not cancel again a step something else cancelled, and reports a step that cannot be opened", async () => {
    const calls: string[] = [];
    const listeners = new Set<(event: { readonly type: string }) => void>();
    const host: StepHost = {
      beginStep: (meta) => calls.push(`begin:${meta?.label ?? ""}`),
      endStep: () => { calls.push("end"); },
      cancelStep: () => {
        calls.push("cancel");
        for (const l of [...listeners]) {
          l({ type: "cancel" });
        }
      },
      recordEntry: () => calls.push("entry"),
      onHistory: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    const runner = runnerOver(host);

    // Nested cancel followed by throw: cancelStep is NOT called a second time
    await runner.run({ id: "nested", label: "Nested" }, async () => {
      for (const l of [...listeners]) {
        l({ type: "cancel" });
      }
      throw new Error("nested rollback");
    });
    expect(calls).toEqual(["begin:Nested"]);

    // Nested cancel followed by normal return: endStep is NOT called either
    calls.length = 0;
    runner.runSync({ id: "nested-ok", label: "NestedOk" }, () => {
      for (const l of [...listeners]) {
        l({ type: "cancel" });
      }
    });
    expect(calls).toEqual(["begin:NestedOk"]);

    // A step that never opened is not cancelled either
    const failingHost: StepHost = {
      beginStep: () => {
        throw new Error("begin boom");
      },
      endStep: () => { calls.push("end"); },
      cancelStep: () => calls.push("cancel"),
      recordEntry: () => calls.push("entry"),
      onHistory: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    const runner2 = runnerOver(failingHost);
    await runner2.run({ id: "fail-begin", label: "FailBegin" }, async () => "never");
    expect(calls).toEqual(["begin:NestedOk"]);
    expect(runner2.getSnapshot().lastError?.message).toBe("begin boom");
  });

  it("passes skipEmpty: true to beginStep and awaits host.settleStep() before busy becomes false", async () => {
    const receivedMeta: unknown[] = [];
    const calls: string[] = [];
    let resolveSettle!: () => void;
    const settlePromise = new Promise<void>((res) => {
      resolveSettle = res;
    });
    const host: StepHost = {
      beginStep: (meta) => {
        receivedMeta.push(meta);
        calls.push("begin");
      },
      endStep: () => { calls.push("end"); },
      cancelStep: () => calls.push("cancel"),
      recordEntry: () => calls.push("entry"),
      settleStep: () => {
        calls.push("settle:start");
        return settlePromise.then(() => {
          calls.push("settle:end");
        });
      },
    };
    const runner = runnerOver(host);
    const p = runner.run({ id: "s", label: "Simplify", detail: "50%" }, async () => "ok");

    // Allow body promise to resolve and enter endStep + settleStep
    await Promise.resolve();
    await Promise.resolve();
    expect(receivedMeta).toEqual([{ label: "Simplify", detail: "50%", skipEmpty: true }]);
    expect(calls).toEqual(["begin", "end", "settle:start"]);
    expect(runner.busy).toBe(true);

    resolveSettle();
    await expect(p).resolves.toBe("ok");
    expect(calls).toEqual(["begin", "end", "settle:start", "settle:end"]);
    expect(runner.busy).toBe(false);

    // markNoOp skips settleStep()
    calls.length = 0;
    await runner.run({ id: "noop", label: "NoOp" }, async (ctx) => {
      ctx.markNoOp();
      return "skipped";
    });
    expect(calls).toEqual(["begin", "cancel"]);
    expect(receivedMeta[1]).toEqual({ label: "NoOp", skipEmpty: true });
  });
});

describe("CommandRunner and what the editor allows", () => {
  it("runs nothing that it refuses, and is free again; a command that only reads is not asked about", async () => {
    const locked = 1 as unknown as MeshHandle;
    const { host, calls } = mockHost();
    const mayEdit = vi.fn(({ changes = [] }: TransactionOptions) => !changes.includes(locked));
    const onError = vi.fn();
    const runner = new CommandRunner({ transactions: new TransactionManager({ host, mayEdit }), onError });
    const body = vi.fn(async () => "ran");
    expect(runner.runSync({ label: "Center", changes: [locked] }, body)).toBeUndefined();
    await expect(runner.run({ label: "Remesh", changes: [locked] }, body)).resolves.toBeUndefined();
    expect(body).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
    expect(onError).not.toHaveBeenCalled();
    expect(runner.getSnapshot()).toMatchObject({ busy: false, lastError: null });

    mayEdit.mockClear();
    const measure = { label: "Measure", changes: [locked], recordHistory: false };
    await expect(runner.run(measure, body)).resolves.toBe("ran");
    expect(mayEdit).not.toHaveBeenCalled();
  });
});

describe("CommandRunner beside the other transactions", () => {
  const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  function setup(options: Pick<TransactionManagerOptions, "mayEdit"> = {}) {
    const { host, calls } = mockHost();
    const listeners = new Set<(event: { readonly type: string }) => void>();
    const transactions = new TransactionManager({
      ...options,
      host: {
        ...host,
        onHistory: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
    });
    const onError = vi.fn();
    const runner = new CommandRunner({ transactions, onError });
    let land!: () => void;
    const work = new Promise<void>((resolve) => {
      land = resolve;
    });
    return {
      transactions,
      runner,
      calls,
      onError,
      land,
      /** A transaction of a tool: open. */
      openTransaction: () => transactions.begin({ label: "Stroke" }),
      /** One that lands until `land()`. */
      landingTransaction: () => void transactions.begin({ label: "Stroke" })?.commit(work),
      lose: () => {
        for (const listener of [...listeners]) {
          listener({ type: "clear" });
        }
      },
    };
  }

  it("ignores a command while a transaction is open, or throws; one that only reads runs", async () => {
    const { runner, calls, openTransaction } = setup();
    const stroke = openTransaction();
    const body = vi.fn(async () => "ran");
    await expect(runner.run({ label: "Fill Holes" }, body)).resolves.toBeUndefined();
    expect(runner.runSync({ label: "Rename" }, body)).toBeUndefined();
    expect(body).not.toHaveBeenCalled();
    expect(runner.busy).toBe(false);
    expect(() => runner.runSync({ label: "Rename", reentrant: "throw" }, body)).toThrow(
      '"Rename" cannot run: "Stroke" is open',
    );
    expect(runner.runSync({ label: "Measure", recordHistory: false }, () => 42)).toBe(42);
    await expect(runner.run({ label: "Analyze", recordHistory: false }, async () => 43)).resolves.toBe(43);
    void stroke?.commit();
    expect(calls).toEqual(["begin:Stroke", "end"]);
  });

  it("is busy at once while a transaction lands, and starts after it", async () => {
    const { transactions, runner, calls, landingTransaction, land } = setup();
    landingTransaction();
    const done = runner.run({ label: "Fill Holes", busyLabel: "Filling" }, async () => {
      calls.push("body");
      return "filled";
    });
    expect(runner.getSnapshot()).toMatchObject({ busy: true, activeLabel: "Filling" });
    expect(transactions.begin({ label: "Another stroke" })).toBeNull();
    await expect(runner.run({ label: "Second" }, async () => "no")).resolves.toBeUndefined();
    await tick();
    expect(calls).toEqual(["begin:Stroke"]);
    land();
    await expect(done).resolves.toBe("filled");
    expect(calls).toEqual(["begin:Stroke", "end", "begin:Fill Holes", "body", "end"]);
    expect(runner.busy).toBe(false);
  });

  it("puts a synchronous command off while a transaction lands, and keeps the order of what was asked for", async () => {
    const { runner, calls, landingTransaction, land } = setup();
    landingTransaction();
    const rename = () => calls.push("rename");
    expect(runner.runSync({ label: "Rename" }, rename)).toBeUndefined();
    expect(runner.busy).toBe(false);
    const filled = runner.run({ label: "Fill Holes" }, async () => calls.push("fill"));
    expect(runner.runSync({ label: "Ignored: busy" }, rename)).toBeUndefined();
    land();
    await filled;
    expect(calls).toEqual([
      ...["begin:Stroke", "end"],
      ...["begin:Rename", "rename", "end"],
      ...["begin:Fill Holes", "fill", "end"],
    ]);
    expect(runner.busy).toBe(false);
  });

  it("runs a synchronous command at once in a job, before what waits behind that, and gives its value back", async () => {
    const { transactions, runner, calls, landingTransaction, land } = setup();
    landingTransaction();
    const given: unknown[] = [];
    transactions.whenIdle(() => given.push(runner.runSync({ label: "Duplicate" }, () => "the copy")));
    transactions.whenIdle(() => calls.push("undo"));
    const filled = runner.run({ label: "Fill Holes" }, async () => calls.push("fill"));
    land();
    await filled;
    expect(given).toEqual(["the copy"]);
    expect(calls).toEqual([
      ...["begin:Stroke", "end"],
      ...["begin:Duplicate", "end"],
      "undo",
      ...["begin:Fill Holes", "fill", "end"],
    ]);
  });

  it("starts from what an undo leaves, once the engine has answered it", async () => {
    let answer!: () => void;
    let answered: Promise<void> | null = null;
    let x = 10;
    const { host } = mockHost();
    const transactions = new TransactionManager({
      host: {
        ...host,
        get changePending() {
          return answered !== null;
        },
        settleStep: () => answered ?? undefined,
      },
    });
    const runner = new CommandRunner({ transactions });
    const undo = () => {
      answered = new Promise((resolve) => {
        answer = () => {
          x = 0;
          answered = null;
          resolve();
        };
      });
    };
    transactions.whenIdle(undo);
    const seen: number[] = [];
    expect(runner.runSync({ label: "Nudge" }, () => seen.push(x))).toBeUndefined();
    const done = runner.run({ label: "Fill Holes" }, async () => seen.push(x));
    await tick();
    expect(seen).toEqual([]);
    answer();
    await done;
    expect(seen).toEqual([0, 0]);
  });

  it("says nothing when the mesh went with the transaction it waited for; reports that error otherwise", async () => {
    const unknownMesh = () => Object.assign(new Error("unknown mesh"), { code: "UNKNOWN_MESH" });
    const { runner, calls, onError, landingTransaction, land } = setup();
    landingTransaction();
    runner.runSync({ label: "Rename" }, () => {
      throw unknownMesh();
    });
    const filled = runner.run({ label: "Fill Holes" }, () => Promise.reject(unknownMesh()));
    land();
    await expect(filled).resolves.toBeUndefined();
    expect(calls).toEqual(["begin:Stroke", "end", "begin:Rename", "cancel", "begin:Fill Holes", "cancel"]);
    expect(onError).not.toHaveBeenCalled();
    expect(runner.getSnapshot().lastError).toBeNull();

    await runner.run({ label: "Fill Holes" }, () => Promise.reject(unknownMesh()));
    expect(onError).toHaveBeenCalledTimes(1);
    expect(runner.getSnapshot().lastError?.message).toBe("unknown mesh");
  });

  it("does not start a command that waited and is refused by then", async () => {
    let locked = false;
    const { runner, calls, onError, landingTransaction, land } = setup({ mayEdit: () => !locked });
    landingTransaction();
    const body = vi.fn(async () => "ran");
    runner.runSync({ label: "Center" }, body);
    const filled = runner.run({ label: "Fill Holes" }, body);
    locked = true;
    land();
    await expect(filled).resolves.toBeUndefined();
    expect(body).not.toHaveBeenCalled();
    expect(calls).toEqual(["begin:Stroke", "end"]);
    expect(onError).not.toHaveBeenCalled();
    expect(runner.busy).toBe(false);
  });

  it("drops a command that still waits when disposed", async () => {
    const { transactions, runner, calls, landingTransaction, land } = setup();
    landingTransaction();
    const body = vi.fn(async () => "ran");
    runner.runSync({ label: "Rename" }, body);
    const filled = runner.run({ label: "Fill Holes" }, body);
    runner.dispose();
    transactions.dispose();
    land();
    await expect(filled).resolves.toBeUndefined();
    expect(body).not.toHaveBeenCalled();
    expect(calls).toEqual(["begin:Stroke", "cancel"]);
  });

  it("aborts the signal of a command whose transaction the engine lost, and still reports its error", async () => {
    const { runner, calls, onError, lose } = setup();
    let fail!: (error: Error) => void;
    let signal: AbortSignal | undefined;
    const done = runner.run({ label: "Remesh" }, (ctx) => {
      signal = ctx.signal;
      return new Promise((_, reject) => {
        fail = reject;
      });
    });
    lose();
    expect(signal?.aborted).toBe(true);
    fail(new Error("the Worker was restarted"));
    await expect(done).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(["begin:Remesh"]);
  });
});
