// Unit and integration tests for headless `CommandBus` (`editor-core/command-bus.ts`):
// - immediate dispatch when handler is already registered
// - deferred dispatch via `openTool` when panel is not yet mounted
// - supersede semantics (dispatching B cancels pending A)
// - timeout expiry and `dispose()` / AbortSignal cancellation
// - `Editor.commandBus` integration and disposal on `editor.dispose()`
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommandBus } from "../src/editor-core/command-bus";
import { createTestEditor } from "./helpers/editor-harness";

afterEach(() => {
  vi.useRealTimers();
});

describe("CommandBus", () => {
  it("dispatches immediately when handler is already registered and unregisters cleanly", () => {
    const bus = new CommandBus();
    const fn = vi.fn();
    const off = bus.register("repair:denoise", fn);

    expect(bus.has("repair:denoise")).toBe(true);
    expect(bus.dispatch("repair:denoise")).toBe(true);
    expect(fn).toHaveBeenCalledTimes(1);

    off();
    expect(bus.has("repair:denoise")).toBe(false);
    expect(bus.dispatch("repair:denoise")).toBe(false);
    expect(fn).toHaveBeenCalledTimes(1);
    bus.dispose();
  });

  it("defers execution via openTool until the panel registers the command", () => {
    const opened: string[] = [];
    const bus = new CommandBus((tool) => opened.push(tool));
    const fn = vi.fn();

    expect(bus.dispatch("repair:denoise", { openTool: "repair" })).toBe(true);
    expect(opened).toEqual(["repair"]);
    expect(fn).not.toHaveBeenCalled();

    bus.register("repair:denoise", fn);
    expect(fn).toHaveBeenCalledTimes(1);

    // Must run only once (not re-run on subsequent re-registrations).
    const fn2 = vi.fn();
    bus.register("repair:denoise", fn2);
    expect(fn2).not.toHaveBeenCalled();
    bus.dispose();
  });

  it("supersedes pending command A when command B is dispatched", () => {
    const bus = new CommandBus();
    const fnA = vi.fn();
    const fnB = vi.fn();

    bus.dispatch("align:icp", { openTool: "align" });
    bus.dispatch("repair:denoise", { openTool: "repair" });

    bus.register("align:icp", fnA);
    expect(fnA).not.toHaveBeenCalled();

    bus.register("repair:denoise", fnB);
    expect(fnB).toHaveBeenCalledTimes(1);
    bus.dispose();
  });

  it("expires pending deferred commands after timeoutMs and cancels on dispose() / AbortSignal", () => {
    vi.useFakeTimers();
    const bus = new CommandBus();
    const lateFn = vi.fn();

    bus.dispatch("polyline:simplify", { openTool: "polylines", timeoutMs: 250 });
    vi.advanceTimersByTime(251);
    bus.register("polyline:simplify", lateFn);
    expect(lateFn).not.toHaveBeenCalled();

    // dispose() cancels pending command and clears registrations.
    const afterDispose = vi.fn();
    bus.dispatch("placement:center", { openTool: "transform", timeoutMs: 5000 });
    bus.dispose();
    bus.register("placement:center", afterDispose);
    expect(afterDispose).not.toHaveBeenCalled();

    // AbortSignal automatically unregisters handler.
    const bus2 = new CommandBus();
    const ac = new AbortController();
    const abortedFn = vi.fn();
    bus2.register("align:pca", abortedFn, ac.signal);
    expect(bus2.has("align:pca")).toBe(true);
    ac.abort();
    expect(bus2.has("align:pca")).toBe(false);
    bus2.dispatch("align:pca");
    expect(abortedFn).not.toHaveBeenCalled();
    bus2.dispose();
  });

  it("wires editor.commandBus on Editor and disposes on editor.dispose()", () => {
    const { editor } = createTestEditor();
    const executed = vi.fn();

    expect(editor.commandBus.dispatch("repair:denoise", { openTool: "repair" })).toBe(true);
    expect(editor.workspace.getSnapshot().activeTool).toBe("repair");

    editor.commandBus.register("repair:denoise", executed);
    expect(executed).toHaveBeenCalledTimes(1);

    editor.dispose();
    expect(editor.commandBus.has("repair:denoise")).toBe(false);
    expect(editor.commandBus.dispatch("repair:denoise")).toBe(false);
  });
});
