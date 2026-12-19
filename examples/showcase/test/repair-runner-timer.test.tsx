// @vitest-environment jsdom
// Regression test for `useRepairRunner` single-timer lifecycle: back-to-back
// `runGuarded` runs must not orphan a timer that prematurely clears
// `own.current.pending`, and unmount must cancel the active grace timer.
import type { MeshHandle } from "fast-mesh-wasm";
import { act, createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useRepairRunner, type RepairRunner } from "../src/features/mesh-repair/ux/use-repair-runner";
import { renderWithEditor } from "./helpers/editor-harness";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  vi.useRealTimers();
});

describe("useRepairRunner timer lifecycle", () => {
  it("cancels prior grace timers on back-to-back runs and on unmount", async () => {
    vi.useFakeTimers();
    const mesh = { __mesh: 1 } as unknown as MeshHandle;
    let runner!: RepairRunner;

    function Probe() {
      runner = useRepairRunner(mesh);
      return null;
    }

    const rendered = await renderWithEditor(createElement(Probe), {
      followStore: false,
      trackHistory: false,
    });

    // Run 1 finishes -> exactly one grace timer scheduled (no orphaned duplicate).
    await act(async () => {
      await runner.runGuarded(
        "First",
        async (target) => {
          runner.showReport(target, "First done", false);
        },
        (msg) => msg,
      );
    });
    expect(vi.getTimerCount()).toBe(1);
    expect(rendered.editor.commands.repair.state.getSnapshot().report?.line).toBe("First done");

    // Advance 600ms, then start Run 2 -> old timer must be cleared immediately (0 timers while busy).
    await act(async () => {
      vi.advanceTimersByTime(600);
    });
    let resolveSecond!: () => void;
    let secondPromise!: Promise<void>;
    await act(async () => {
      secondPromise = runner.runGuarded(
        "Second",
        async (target) => {
          await new Promise<void>((res) => {
            resolveSecond = res;
          });
          runner.showReport(target, "Second done", false);
        },
        (msg) => msg,
      );
    });
    expect(vi.getTimerCount()).toBe(0);

    // Advance past when Run 1's old timer would have fired (1000ms total).
    // Run 2 is still pending, so finishing and receiving its own triangle change must keep its report.
    await act(async () => {
      vi.advanceTimersByTime(500);
      resolveSecond();
      await secondPromise;
    });
    expect(vi.getTimerCount()).toBe(1);
    expect(rendered.editor.commands.repair.state.getSnapshot().report?.line).toBe("Second done");

    // Advance 600ms into Run 2's own grace window: Run 2's own triangle change keeps the report.
    await act(async () => {
      vi.advanceTimersByTime(600);
      runner.noteTriangleChange();
    });
    expect(rendered.editor.commands.repair.state.getSnapshot().report?.line).toBe("Second done");

    // After pending was consumed by the op's own triangle change, a subsequent external change clears it.
    await act(async () => {
      runner.noteTriangleChange();
    });
    expect(rendered.editor.commands.repair.state.getSnapshot().report).toBeNull();

    // Schedule another grace timer, then unmount -> timer must be cancelled.
    await act(async () => {
      await runner.runGuarded(
        "Third",
        async (target) => {
          runner.showReport(target, "Third done", false);
        },
        (msg) => msg,
      );
    });
    expect(vi.getTimerCount()).toBe(1);
    await rendered.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
