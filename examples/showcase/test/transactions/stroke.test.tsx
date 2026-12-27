// @vitest-environment jsdom
// A brush stroke is one transaction: one undo step and one History row, whatever is
// asked for while it is drawn or while it lands. The real engine on the
// made-up clock of `recordStroke`, slow enough here for a stroke to go on
// landing long after its release.
import { describe, expect, it } from "vitest";
import { line, recordStroke, type StrokeRig } from "../helpers/stroke-script";
import { allDone, countsOf } from "../helpers/worker-editor";

const SLOW = { dabMs: 20 };
const FIRST = line([112, 138], [135, 145], 5);
const SECOND = line([140, 150], [160, 155], 5);

/** What was sent to the engine, without the notes, times and settings. */
const ops = (lines: readonly string[]) =>
  lines.flatMap((l) => /^\s*\d+ (?:repair|dyntopoDab) (\S+ \S+)/.exec(l)?.[1] ?? []).filter((op) => !op.includes("capture"));

const bytes = (r: StrokeRig) => Float32Array.from(r.scene.views(r.a.mesh).positions());
const settled = (r: StrokeRig) => r.wait(1500);

describe("a stroke is a transaction", () => {
  it("names its row after the brush, and undoes in one go", async () => {
    await recordStroke(async (r) => {
      const before = bytes(r);
      r.arm("clay");
      await r.drag(FIRST);
      await settled(r);
      expect(countsOf(r.editor)).toEqual(allDone("Sculpt · Clay (Vertex)"));
      expect(r.editor.view.getSnapshot().historyStack.steps[0].detail).toBe("A");
      expect(bytes(r)).not.toEqual(before);
      r.editor.undo();
      await settled(r);
      expect(bytes(r)).toEqual(before);
    });
  });

  it("keeps two strokes apart when the second is drawn while the first lands", async () => {
    const lines = await recordStroke(async (r) => {
      r.arm("inflate");
      await r.drag(FIRST);
      expect(r.editor.transactions.current).toBeNull();
      expect(r.editor.transactions.pending).toBe(true);
      await r.drag(SECOND);
      await settled(r);
      expect(countsOf(r.editor)).toEqual(allDone("Sculpt · Inflate (Vertex)", "Sculpt · Inflate (Vertex)"));
      const both = bytes(r);
      r.editor.undo();
      await settled(r);
      const first = bytes(r);
      expect(first).not.toEqual(both);
      r.editor.redo();
      await settled(r);
      expect(bytes(r)).toEqual(both);
      r.note("alone");
      r.editor.undo();
      r.editor.undo();
      await settled(r);
      await r.drag(FIRST);
      await settled(r);
      expect(bytes(r)).toEqual(first);
    }, SLOW);
    expect(ops(lines).length).toBeGreaterThan(10);
  });

  it("lands a tap made while the former stroke lands", async () => {
    await recordStroke(async (r) => {
      r.arm("inflate");
      await r.drag(FIRST);
      await r.press([160, 150]);
      await r.release([160, 150]);
      await settled(r);
      expect(countsOf(r.editor)).toEqual(allDone("Sculpt · Inflate (Vertex)", "Sculpt · Inflate (Vertex)"));
    }, SLOW);
  });

  it("takes back the stroke that lands, then draws the next one", async () => {
    await recordStroke(async (r) => {
      const before = bytes(r);
      /** Whether anything moved on the ball's left (-1) or right (1) side. */
      const moved = (side: number) => {
        const now = bytes(r);
        return before.some((x, k) => k % 3 === 0 && x * side > 0 && [0, 1, 2].some((c) => now[k + c] !== before[k + c]));
      };
      r.arm("inflate");
      await r.drag(line([88, 135], [92, 160], 4));
      expect([moved(-1), moved(1)]).toEqual([true, false]);
      r.editor.undo();
      await r.drag(line([152, 135], [157, 160], 4));
      await settled(r);
      expect([moved(-1), moved(1)]).toEqual([false, true]);
      expect(countsOf(r.editor)).toEqual(allDone("Sculpt · Inflate (Vertex)"));
    }, SLOW);
  });

  it("ignores commands and undo while the button is held", async () => {
    await recordStroke(async (r) => {
      r.arm("inflate");
      await r.press(FIRST[0]);
      await r.through(FIRST);
      r.editor.commands.remove.execute([r.b.mesh]);
      r.editor.undo();
      await r.wait(60);
      await r.release(FIRST[5]);
      await settled(r);
      expect(r.editor.document.getSnapshot().items.map((i) => i.name)).toEqual(["A", "B"]);
      expect(countsOf(r.editor)).toEqual(allDone("Sculpt · Inflate (Vertex)"));
    });
  });

  it("starts nothing while a command runs", async () => {
    const lines = await recordStroke(async (r) => {
      r.arm("inflate");
      const command = r.editor.runner.run({ label: "Slow" }, () => new Promise<void>((done) => setTimeout(done, 200)));
      await r.drag(FIRST);
      await settled(r);
      await command;
      expect(countsOf(r.editor)).toEqual(allDone());
      r.note("after it");
      await r.drag(FIRST);
      await settled(r);
      expect(countsOf(r.editor)).toEqual(allDone("Sculpt · Inflate (Vertex)"));
    });
    const after = lines.findIndex((l) => l.includes("after it"));
    expect(ops(lines.slice(0, after))).toEqual([]);
    expect(ops(lines.slice(after)).length).toBeGreaterThan(3);
  });

  it("keeps what was painted when the brush is put down", async () => {
    await recordStroke(async (r) => {
      r.arm("inflate");
      const before = bytes(r);
      await r.press(FIRST[0]);
      await r.through(FIRST);
      r.disarm();
      expect(r.editor.transactions.current).toBeNull();
      await settled(r);
      expect(bytes(r)).not.toEqual(before);
      expect(countsOf(r.editor)).toEqual(allDone("Sculpt · Inflate (Vertex)"));
    });
  });

  it("leaves no row, and what was undone, when a grab is let go without a move", async () => {
    await recordStroke(async (r) => {
      r.arm("inflate");
      await r.drag(FIRST);
      await settled(r);
      r.editor.undo();
      await settled(r);
      const undone = { undo: 0, redo: 1, rows: ["Sculpt · Inflate (Vertex)"], cursor: 0 };
      expect(countsOf(r.editor)).toEqual(undone);
      r.arm("grab");
      await r.press([140, 150]);
      await r.wait(60);
      await r.release([140, 150]);
      await settled(r);
      expect(countsOf(r.editor)).toEqual(undone);
      await r.drag(SECOND);
      await settled(r);
      expect(countsOf(r.editor)).toEqual(allDone("Sculpt · Grab (Vertex)"));
    });
  });

  it("evens out a stroke drawn while the former one landed", async () => {
    const lines = await recordStroke(async (r) => {
      r.sculpt.set({ evensOut: true });
      r.arm("inflate");
      await r.drag(FIRST);
      await r.press([160, 150]);
      await r.release([160, 150]);
      await settled(r);
      expect(countsOf(r.editor)).toEqual(allDone("Sculpt · Inflate (Split)", "Sculpt · Inflate (Split)"));
    }, SLOW);
    expect(ops(lines).filter((op) => op === "A remesh")).toHaveLength(2);
  });

  it("stops when its step is taken away", async () => {
    const lines = await recordStroke(async (r) => {
      r.arm("inflate");
      await r.press(FIRST[0]);
      await r.through(FIRST);
      r.store.clearHistory();
      expect(r.editor.transactions.current).toBeNull();
      r.note("cleared");
      await r.through(SECOND);
      await r.release(SECOND[5]);
      await settled(r);
      expect(countsOf(r.editor)).toEqual(allDone());
      await r.drag(SECOND);
      await settled(r);
      expect(countsOf(r.editor)).toEqual(allDone("Sculpt · Inflate (Vertex)"));
      r.note("drawn again");
    }, SLOW);
    const [cleared, again] = ["cleared", "drawn again"].map((n) => lines.findIndex((l) => l.includes(n)));
    expect(ops(lines.slice(cleared, again)).length).toBeGreaterThan(0);
  });
});
