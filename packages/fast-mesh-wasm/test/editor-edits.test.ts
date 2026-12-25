// `Edits`: the order in which edits and jobs go, and how each one ends, over a
// host that records what it is asked. The real engine: editor-edits-worker.test.ts.
import { describe, expect, it, vi } from "vitest";
import { type Edit, Edits, type EditsOptions, type StepHost } from "../src/editor/index.js";
import type { MeshHandle } from "../src/handles.js";
import type { HistoryEntry } from "../src/history.js";

const ENTRY: HistoryEntry = { undo: () => {}, redo: () => {} };

/** A host whose answers come when the test says so (`answer()`), as a Worker's do. */
function fakeHost(options: { answers?: "now" | "later" } = {}) {
  const calls: string[] = [];
  const listeners = new Set<(event: { readonly type: string }) => void>();
  const tell = (type: string) => {
    for (const listener of [...listeners]) {
      listener({ type });
    }
  };
  let waiting: { promise: Promise<void>; resolve: () => void } | null = null;
  let changed = false;
  /** With `change`, one that shows only with the answer. */
  const ask = (change = false) => {
    if (options.answers === "later") {
      changed ||= change;
      let resolve!: () => void;
      const promise = new Promise<void>((r) => {
        resolve = r;
      });
      waiting = { promise, resolve };
    }
  };
  const host: StepHost = {
    beginStep: (meta) => {
      calls.push(`begin ${meta?.label}${meta?.detail === undefined ? "" : ` / ${meta.detail}`}`);
      expect(meta?.skipEmpty).toBe(true);
    },
    endStep: () => {
      calls.push("end");
      ask();
      tell("commit");
    },
    cancelStep: () => {
      calls.push("cancel");
      ask(true);
      tell("cancel");
    },
    recordEntry: () => {
      calls.push("entry");
    },
    onHistory: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get stepPending() {
      return waiting !== null;
    },
    get changePending() {
      return changed;
    },
    settleStep: () => waiting?.promise ?? Promise.resolve(),
  };
  return {
    host,
    calls,
    listeners,
    tell,
    /** What an edit does: here, move a mesh. */
    move: () => {
      calls.push("move");
      ask(true);
    },
    undo: () => {
      calls.push("undo");
      ask(true);
      tell("undo");
    },
    answer: async () => {
      const was = waiting;
      waiting = null;
      changed = false;
      was?.resolve();
      await tick();
    },
  };
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup(answers: "now" | "later" = "now", options: Partial<EditsOptions> = {}) {
  const fake = fakeHost({ answers });
  const edits = new Edits({ host: fake.host, ...options });
  const begin = (label: string, signal?: AbortSignal): Edit => {
    const edit = edits.begin({ label, ...(signal === undefined ? {} : { signal }) });
    if (edit === null) {
      throw new Error(`${label} could not begin`);
    }
    return edit;
  };
  return { ...fake, edits, begin };
}

/** Collects what `reportError` was given while `run` runs. */
async function reported(run: () => Promise<void> | void): Promise<string[]> {
  const errors: string[] = [];
  const spy = vi.fn((error: unknown) => errors.push(error instanceof Error ? error.message : String(error)));
  vi.stubGlobal("reportError", spy);
  try {
    await run();
  } finally {
    vi.unstubAllGlobals();
  }
  return errors;
}

describe("Edits: one edit", () => {
  it("opens at once, keeps its change in one step, and ends within commit()", () => {
    const { edits, begin, calls } = setup();
    const outcomes: string[] = [];
    const edit = edits.begin({ label: "Move", detail: "Cube" });
    expect(edit?.ready).toBeNull();
    expect(edit?.label).toBe("Move");
    expect(edits.current).toBe(edit);
    edit?.onEnd((o) => outcomes.push(o));
    edit?.recordEntry(ENTRY);
    void edit?.commit();
    expect(calls).toEqual(["begin Move / Cube", "entry", "end"]);
    expect(outcomes).toEqual(["committed"]);
    expect(edits.current).toBeNull();
    expect(edits.pending).toBe(false);
    expect(edit?.signal.aborted).toBe(false);
    begin("Next");
    expect(calls.at(-1)).toBe("begin Next");
  });

  it("takes its change back on cancel(), then brings the document in line, then calls onEnd in reverse", () => {
    const order: string[] = [];
    const { begin, calls } = setup("now", { onAfterCancel: () => order.push("after cancel") });
    const edit = begin("Move");
    edit.signal.addEventListener("abort", () => order.push("abort"));
    edit.onEnd((o) => order.push(`first ${o}`));
    edit.onEnd((o) => order.push(`second ${o}`));
    edit.cancel();
    expect(calls).toEqual(["begin Move", "cancel"]);
    expect(order).toEqual(["after cancel", "abort", "second cancelled", "first cancelled"]);
    edit.onEnd((o) => order.push(`late ${o}`));
    expect(order.at(-1)).toBe("late cancelled");
  });

  it("does nothing more once it ended, whatever is called", async () => {
    const { begin, calls } = setup();
    const outcomes: string[] = [];
    const edit = begin("Move");
    edit.onEnd((o) => outcomes.push(o));
    const done = edit.commit();
    edit.cancel();
    void edit.commit(Promise.reject(new Error("late")).catch(() => {}));
    edit.recordEntry(ENTRY);
    await done;
    expect(calls).toEqual(["begin Move", "end"]);
    expect(outcomes).toEqual(["committed"]);
  });

  it("commits once `after` resolves, and cannot be cancelled meanwhile, nor by its signal", async () => {
    const { edits, begin, calls } = setup();
    const owner = new AbortController();
    const edit = begin("Stroke", owner.signal);
    const work = deferred();
    const done = edit.commit(work.promise);
    expect(edits.current).toBeNull();
    expect(edits.pending).toBe(true);
    edit.cancel();
    owner.abort();
    edit.recordEntry(ENTRY);
    await tick();
    expect(calls).toEqual(["begin Stroke", "entry"]);
    work.resolve();
    await done;
    expect(calls).toEqual(["begin Stroke", "entry", "end"]);
    expect(edits.pending).toBe(false);
  });

  it("is cancelled when `after` rejects; commit() still resolves", async () => {
    const { begin, calls } = setup();
    const outcomes: string[] = [];
    const edit = begin("Drag");
    edit.onEnd((o) => outcomes.push(o));
    await edit.commit(Promise.reject(new Error("solve failed")));
    expect(calls).toEqual(["begin Drag", "cancel"]);
    expect(outcomes).toEqual(["cancelled"]);
    expect(edit.signal.aborted).toBe(true);
  });

  it("is cancelled by its signal while open, and stops listening to it at the end", () => {
    const { edits, begin, calls } = setup();
    const owner = new AbortController();
    begin("Drag", owner.signal);
    owner.abort();
    expect(calls).toEqual(["begin Drag", "cancel"]);
    expect(edits.current).toBeNull();
    expect(edits.begin({ label: "Too late", signal: owner.signal })).toBeNull();
  });

  it("is cancelled by its signal also when the opening itself aborts that", () => {
    const { edits, host, calls } = setup();
    const owner = new AbortController();
    const { beginStep } = host;
    host.beginStep = (meta) => {
      beginStep(meta);
      owner.abort();
    };
    expect(edits.begin({ label: "Drag", signal: owner.signal })?.signal.aborted).toBe(true);
    expect(calls).toEqual(["begin Drag", "cancel"]);
    expect(edits.current).toBeNull();
  });

  it("resolves commit() only when the engine answered", async () => {
    const { begin, answer } = setup("later");
    let done = false;
    void begin("Move").commit().then(() => {
      done = true;
    });
    await tick();
    expect(done).toBe(false);
    await answer();
    expect(done).toBe(true);
  });

  it("throws from begin() when the host cannot open a step, and can begin again", () => {
    const { edits, begin, host } = setup();
    const { beginStep } = host;
    host.beginStep = () => {
      throw new Error("the store is disposed");
    };
    expect(() => edits.begin({ label: "Move" })).toThrow("the store is disposed");
    expect(edits.current).toBeNull();
    host.beginStep = beginStep;
    expect(begin("Move").ready).toBeNull();
  });
});

describe("Edits: what begins while another edit is there", () => {
  it("does not begin while one is open or waiting", async () => {
    const { edits, begin } = setup();
    const first = begin("First");
    expect(edits.begin({ label: "Second" })).toBeNull();
    expect(edits.whenIdle(() => {})).toBe(false);
    const work = deferred();
    void first.commit(work.promise);
    const waiting = begin("Second");
    expect(edits.current).toBe(waiting);
    expect(edits.begin({ label: "Third" })).toBeNull();
    expect(edits.whenIdle(() => {})).toBe(false);
  });

  it("waits while one lands, sends nothing, and opens when it ended", async () => {
    const { edits, begin, calls } = setup();
    const first = begin("First");
    const work = deferred();
    void first.commit(work.promise);
    const second = begin("Second");
    const ready = second.ready;
    expect(ready).not.toBeNull();
    expect(() => second.recordEntry(ENTRY)).toThrow(/not open yet/);
    let opened = false;
    void ready?.then(() => {
      opened = true;
    });
    await tick();
    expect(opened).toBe(false);
    expect(calls).toEqual(["begin First"]);
    work.resolve();
    await ready;
    expect(second.ready).toBeNull();
    expect(edits.current).toBe(second);
    expect(calls).toEqual(["begin First", "end", "begin Second"]);
  });

  it("lands a waiting one after what its owner does on ready, and lets the next wait behind it", async () => {
    const { edits, begin, calls } = setup();
    const order: string[] = [];
    const work = deferred();
    void begin("First").commit(work.promise);
    const second = begin("Second");
    void second.ready?.then(() => order.push(`second works: ${calls.join()}`));
    const secondDone = second.commit();
    const third = begin("Third");
    const thirdWork = third.ready?.then(() => {
      order.push(`third works: ${calls.join()}`);
    });
    const thirdDone = third.commit(thirdWork);
    expect(edits.current).toBeNull();
    expect(edits.pending).toBe(true);
    work.resolve();
    await Promise.all([secondDone, thirdDone]);
    expect(order).toEqual([
      "second works: begin First,end,begin Second",
      "third works: begin First,end,begin Second,end,begin Third",
    ]);
    expect(calls).toEqual(["begin First", "end", "begin Second", "end", "begin Third", "end"]);
    expect(edits.pending).toBe(false);
  });

  it("goes on with the next one when the one before fails", async () => {
    const { begin, calls } = setup();
    const work = deferred();
    void begin("First").commit(work.promise);
    const second = begin("Second");
    const done = second.commit(second.ready ?? undefined);
    work.reject(new Error("no"));
    await done;
    expect(calls).toEqual(["begin First", "cancel", "begin Second", "end"]);
  });

  it("asks nothing of the engine for a waiting one that is cancelled, by its owner or its signal", async () => {
    const onAfterCancel = vi.fn();
    const { edits, begin, calls } = setup("now", { onAfterCancel });
    const work = deferred();
    void begin("First").commit(work.promise);
    const second = begin("Second");
    const ready = second.ready;
    second.cancel();
    await ready;
    expect(second.signal.aborted).toBe(true);
    const owner = new AbortController();
    const third = begin("Third", owner.signal);
    owner.abort();
    expect(third.signal.aborted).toBe(true);
    expect(edits.current).toBeNull();
    const fourth = begin("Fourth");
    work.resolve();
    await fourth.ready;
    expect(calls).toEqual(["begin First", "end", "begin Fourth"]);
    expect(onAfterCancel).not.toHaveBeenCalled();
  });

  it("opens at once although the engine has yet to answer the end of the one before", () => {
    const { edits, begin, calls } = setup("later");
    void begin("First").commit();
    expect(edits.pending).toBe(false);
    expect(begin("Second").ready).toBeNull();
    expect(calls).toEqual(["begin First", "end", "begin Second"]);
  });

  it("waits for the answer to an undo, whose changes show only then", async () => {
    const { edits, begin, calls, undo, answer } = setup("later");
    edits.whenIdle(undo);
    expect(edits.pending).toBe(true);
    const next = begin("Next");
    expect(next.ready).not.toBeNull();
    await tick();
    expect(calls).toEqual(["undo"]);
    await answer();
    expect(calls).toEqual(["undo", "begin Next"]);
  });

  it("waits until the scene shows what the one before changed", async () => {
    const { edits, begin, calls, move, answer } = setup("later");
    const first = begin("First");
    move();
    void first.commit();
    expect(edits.pending).toBe(true);
    const second = begin("Second");
    expect(second.ready).not.toBeNull();
    await tick();
    expect(calls).toEqual(["begin First", "move", "end"]);
    await answer();
    expect(second.ready).toBeNull();
    expect(calls.at(-1)).toBe("begin Second");
  });

  it("waits for the answer to a cancel, its own or that of the edit which landed", async () => {
    const { begin, calls, answer } = setup("later");
    begin("First").cancel();
    const second = begin("Second");
    expect(second.ready).not.toBeNull();
    await answer();
    expect(second.ready).toBeNull();
    const work = deferred();
    void second.commit(work.promise);
    const third = begin("Third");
    work.reject(new Error("no"));
    await tick();
    expect(calls).toEqual(["begin First", "cancel", "begin Second", "cancel"]);
    await answer();
    expect(third.ready).toBeNull();
    expect(calls.at(-1)).toBe("begin Third");
  });

  it("opens the next one after the answer when the one that waited for it was cancelled", async () => {
    const { edits, begin, calls, undo, answer } = setup("later");
    undo();
    begin("Changed my mind").cancel();
    const next = begin("Next");
    expect(next.ready).not.toBeNull();
    await answer();
    expect(calls).toEqual(["undo", "begin Next"]);
    expect(edits.current).toBe(next);
  });

  it("reports nothing when what a waiting one commits fails before it opens", async () => {
    const { begin, calls } = setup();
    const work = deferred();
    void begin("First").commit(work.promise);
    const second = begin("Second").commit(Promise.reject(new Error("solve failed")));
    await tick();
    work.resolve();
    await second;
    expect(calls).toEqual(["begin First", "end", "begin Second", "cancel"]);
  });

  it("cancels a waiting one whose step cannot be opened, reports it, and goes on", async () => {
    const { begin, host, calls } = setup();
    const { beginStep } = host;
    const work = deferred();
    void begin("First").commit(work.promise);
    const second = begin("Second");
    void second.commit();
    const third = begin("Third");
    host.beginStep = (meta) => {
      host.beginStep = beginStep;
      throw new Error(`no step for ${meta?.label}`);
    };
    const errors = await reported(async () => {
      work.resolve();
      await third.ready;
    });
    expect(errors).toEqual(["no step for Second"]);
    expect(second.signal.aborted).toBe(true);
    expect(calls).toEqual(["begin First", "end", "begin Third"]);
  });
});

describe("Edits: what the editor allows", () => {
  const [LOCKED, FREE] = [1, 2] as unknown as readonly [MeshHandle, MeshHandle];

  function guarded(answers: "now" | "later" = "now") {
    const locked = new Set([LOCKED]);
    const asked: string[] = [];
    const fake = setup(answers, {
      mayEdit: ({ label, changes = [] }) => {
        asked.push(label);
        return !changes.some((mesh) => locked.has(mesh));
      },
    });
    return { ...fake, locked, asked };
  }

  it("does not open an edit that it refuses, and is free for the next one", () => {
    const { edits, calls } = guarded();
    expect(edits.begin({ label: "Refused", changes: [FREE, LOCKED] })).toBeNull();
    expect(edits.current).toBeNull();
    expect(edits.begin({ label: "Move", changes: [FREE] })?.ready).toBeNull();
    expect(calls).toEqual(["begin Move"]);
  });

  it("asks as the edit opens: what came before it may have changed the answer", async () => {
    const { edits, calls, undo, answer, locked, asked } = guarded("later");
    edits.whenIdle(undo);
    const move = edits.begin({ label: "Move", changes: [LOCKED] });
    expect(move?.ready).not.toBeNull();
    expect(asked).toEqual([]);
    locked.clear();
    await answer();
    expect(asked).toEqual(["Move"]);
    expect(calls).toEqual(["undo", "begin Move"]);
    expect(edits.current).toBe(move);
  });

  it("cancels a waiting one that it refuses, sends nothing for it, and goes on", async () => {
    const { edits, begin, calls } = guarded();
    const work = deferred();
    void begin("First").commit(work.promise);
    const refused = edits.begin({ label: "Refused", changes: [LOCKED] });
    const outcomes: string[] = [];
    refused?.onEnd((o) => outcomes.push(o));
    const { ready } = refused ?? {};
    const done = refused?.commit();
    const third = begin("Third");
    work.resolve();
    await Promise.all([ready, done, third.ready]);
    expect(refused?.signal.aborted).toBe(true);
    expect(outcomes).toEqual(["cancelled"]);
    expect(calls).toEqual(["begin First", "end", "begin Third"]);
  });
});

describe("Edits: whenIdle", () => {
  it("runs at once when there is nothing to wait for, and lets its error through", () => {
    const { edits } = setup();
    const ran = vi.fn();
    expect(edits.whenIdle(ran)).toBe(true);
    expect(ran).toHaveBeenCalledTimes(1);
    expect(() =>
      edits.whenIdle(() => {
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(edits.pending).toBe(false);
  });

  it("waits for the landing edit and for the engine's answer to it", async () => {
    const { edits, begin, calls, answer } = setup("later");
    const work = deferred();
    void begin("First").commit(work.promise);
    expect(edits.whenIdle(() => calls.push("job"))).toBe(true);
    work.resolve();
    await tick();
    expect(calls).toEqual(["begin First", "end"]);
    expect(edits.pending).toBe(true);
    await answer();
    expect(calls).toEqual(["begin First", "end", "job"]);
    expect(edits.pending).toBe(false);
  });

  it("waits for the answer to a cancel too", async () => {
    const { edits, begin, calls, answer } = setup("later");
    begin("First").cancel();
    expect(edits.whenIdle(() => calls.push("job"))).toBe(true);
    await tick();
    expect(calls).toEqual(["begin First", "cancel"]);
    await answer();
    expect(calls).toEqual(["begin First", "cancel", "job"]);
  });

  it("keeps the order of arrival between jobs and edits", async () => {
    const { edits, begin, calls } = setup();
    const work = deferred();
    void begin("First").commit(work.promise);
    edits.whenIdle(() => calls.push("undo"));
    edits.whenIdle(() => calls.push("undo again"));
    const next = begin("Next");
    work.resolve();
    await next.ready;
    expect(calls).toEqual(["begin First", "end", "undo", "undo again", "begin Next"]);
  });

  it("goes before an edit begun after it, also when only the engine's answer is awaited", async () => {
    const { edits, begin, calls, answer } = setup("later");
    void begin("First").commit();
    edits.whenIdle(() => calls.push("undo"));
    const next = begin("Next");
    expect(next.ready).not.toBeNull();
    await answer();
    expect(calls).toEqual(["begin First", "end", "undo", "begin Next"]);
    expect(edits.current).toBe(next);
  });

  it("lets a job commit an edit of its own before one that came after it", async () => {
    const { edits, begin, calls } = setup();
    const work = deferred();
    void begin("First").commit(work.promise);
    let landed: Promise<void> | undefined;
    edits.whenIdle(() => {
      expect(edits.pending).toBe(false);
      const own = begin("Own");
      expect(own.ready).toBeNull();
      landed = own.commit(tick());
      expect(edits.pending).toBe(true);
    });
    const next = begin("Next");
    work.resolve();
    await next.ready;
    await landed;
    expect(calls).toEqual(["begin First", "end", "begin Own", "end", "begin Next"]);
    expect(edits.current).toBe(next);
  });

  it("cancels and reports an edit a job left open, and keeps the one that waits", async () => {
    const { edits, begin, calls } = setup();
    const work = deferred();
    void begin("First").commit(work.promise);
    edits.whenIdle(() => {
      begin("Forgotten");
    });
    const next = begin("Next");
    const errors = await reported(async () => {
      work.resolve();
      await next.ready;
    });
    expect(errors).toEqual(['the edit "Forgotten" was left open by a whenIdle() job; it is cancelled']);
    expect(calls).toEqual(["begin First", "end", "begin Forgotten", "cancel", "begin Next"]);
    expect(edits.current).toBe(next);
  });

  it("reports a waiting job that throws, and goes on; one asked for inside a job runs after it", async () => {
    const { edits, begin, calls } = setup();
    const work = deferred();
    void begin("First").commit(work.promise);
    edits.whenIdle(() => {
      edits.whenIdle(() => calls.push("inner"));
      calls.push("outer");
      throw new Error("job failed");
    });
    const errors = await reported(async () => {
      work.resolve();
      await tick();
    });
    expect(errors).toEqual(["job failed"]);
    expect(calls).toEqual(["begin First", "end", "outer", "inner"]);
  });
});

describe("Edits: a step that ends by something else", () => {
  it.each(["clear", "cancel", "undo", "redo"])("counts as cancelled on `%s`, without another call", async (type) => {
    const onAfterCancel = vi.fn();
    const { edits, begin, calls, tell } = setup("now", { onAfterCancel });
    const open = begin("Open");
    tell(type);
    expect(open.signal.aborted).toBe(true);
    expect(edits.current).toBeNull();
    expect(onAfterCancel).toHaveBeenCalledTimes(1);

    const landing = begin("Landing");
    const work = deferred();
    const done = landing.commit(work.promise);
    tell(type);
    await done;
    work.resolve();
    await tick();
    expect(calls).toEqual(["begin Open", "begin Landing"]);
  });

  it("counts as cancelled when the engine says no step is open; other errors are reported", async () => {
    const { begin, host } = setup();
    const outcomes: string[] = [];
    const errors = await reported(() => {
      host.endStep = () => {
        throw Object.assign(new Error("no history step is open"), { code: "STEP_NOT_OPEN" });
      };
      const first = begin("First");
      first.onEnd((o) => outcomes.push(o));
      void first.commit();
      host.endStep = () => {
        throw new Error("something else");
      };
      const second = begin("Second");
      second.onEnd((o) => outcomes.push(o));
      void second.commit();
    });
    expect(outcomes).toEqual(["cancelled", "cancelled"]);
    expect(errors).toEqual(["something else"]);
  });
});

describe("Edits: dispose", () => {
  it("cancels what is open, landing or waiting, drops jobs, and lets nothing begin", async () => {
    const { edits, begin, calls, listeners } = setup();
    const work = deferred();
    const first = begin("First");
    void first.commit(work.promise);
    const job = vi.fn();
    edits.whenIdle(job);
    const second = begin("Second");
    const ready = second.ready;
    edits.dispose();
    await ready;
    expect(first.signal.aborted).toBe(true);
    expect(second.signal.aborted).toBe(true);
    expect(calls).toEqual(["begin First", "cancel"]);
    expect(edits.begin({ label: "Late" })).toBeNull();
    expect(edits.whenIdle(job)).toBe(false);
    work.resolve();
    await tick();
    expect(job).not.toHaveBeenCalled();
    expect(calls).toEqual(["begin First", "cancel"]);
    expect(listeners.size).toBe(0);
  });

  it("follows its lifetime, also one that ended before", () => {
    const lifetime = new AbortController();
    const { edits, begin, calls } = setup("now", { lifetime: lifetime.signal });
    begin("Open");
    lifetime.abort();
    expect(calls).toEqual(["begin Open", "cancel"]);
    expect(edits.begin({ label: "Late" })).toBeNull();
    expect(setup("now", { lifetime: lifetime.signal }).edits.begin({ label: "Never" })).toBeNull();
  });
});

describe("Edits: listeners that act while an edit ends", () => {
  it("lets an onEnd callback begin the next edit; it opens after every callback", () => {
    const { edits, begin, calls } = setup();
    const first = begin("First");
    let next: Edit | null = null;
    first.onEnd(() => calls.push("restored"));
    first.onEnd(() => {
      next = edits.begin({ label: "Next" });
    });
    first.cancel();
    expect(calls).toEqual(["begin First", "cancel", "restored", "begin Next"]);
    expect(edits.current).toBe(next);
  });

  it("reports a callback that throws and still calls the others", async () => {
    const { begin } = setup();
    const others = vi.fn();
    const errors = await reported(() => {
      const edit = begin("Move");
      edit.onEnd(others);
      edit.onEnd(() => {
        throw new Error("bad callback");
      });
      void edit.commit();
    });
    expect(errors).toEqual(["bad callback"]);
    expect(others).toHaveBeenCalledWith("committed");
  });
});
