// Unit tests for headless CommandRunner & EditorCommand primitives in fast-mesh-wasm/editor.
import { describe, expect, it, vi } from "vitest";
import {
  CommandRunner,
  type EditorCommand,
  type EditorCore,
  type StepHost,
} from "../src/editor/index.js";

function mockHost() {
  const calls: string[] = [];
  const entries: Array<{ undo(): void; redo(): void }> = [];
  const host: StepHost = {
    beginStep: (meta) => calls.push(`begin:${meta?.label ?? ""}`),
    endStep: () => calls.push("end"),
    cancelStep: () => calls.push("cancel"),
    recordEntry: (e) => {
      calls.push("entry");
      entries.push(e);
    },
  };
  return { host, calls, entries };
}

describe("CommandRunner", () => {
  it("completes consecutive runSync calls synchronously with recordEntry and immediate busy reset", () => {
    const { host, calls } = mockHost();
    const runner = new CommandRunner({ host });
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
    const runner = new CommandRunner({ host, onAfterCancel });
    runner.runSync({ label: "Rename" }, (ctx) => ctx.markNoOp());
    expect(calls).toEqual(["begin:Rename", "cancel"]);
    expect(onAfterCancel).toHaveBeenCalledTimes(1);
    expect(runner.getSnapshot().lastError).toBeNull();
  });

  it("blocks re-entrant runs during async execution and rolls back cleanly on error or dispose", async () => {
    const { host, calls } = mockHost();
    const onAfterCancel = vi.fn();
    const onError = vi.fn();
    const runner = new CommandRunner({ host, onAfterCancel, onError });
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
    const runner = new CommandRunner({ host });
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
    const runner = new CommandRunner({ host });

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
    const runner = new CommandRunner({ host });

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
    const runner = new CommandRunner({ host });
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
    const runner = new CommandRunner({ host, lifetime: lifetime.signal });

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
});
