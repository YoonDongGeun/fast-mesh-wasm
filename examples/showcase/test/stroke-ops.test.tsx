// @vitest-environment jsdom
// What every brush sends to the engine for the same movement of the hand, and
// when. The recordings under `fixtures/strokes/` are how the brushes felt before
// their code was reorganised: a change here is a change of the feel, so record
// again (`vitest -u`) only when that is what you wanted.
import { describe, expect, it } from "vitest";
import type { SculptTool } from "../src/features/sculpt/ux/sculpt";
import { line, recordStroke, type StrokeRig } from "./helpers/stroke-script";

const TOOLS: readonly SculptTool[] = [
  ...(["inflate", "deflate", "smooth", "grab", "flatten", "scrape"] as const),
  ...(["fill", "crease", "pinch", "clay", "clayStrips", "twist"] as const),
];

/** Over ball A, a little curved. */
const STROKE = line([112, 138], [158, 152], 8, 10);

const SCRIPTS: Readonly<Record<string, { dabMs?: number; script: (r: StrokeRig) => Promise<void> }>> = {
  ...Object.fromEntries(
    TOOLS.map((tool) => [
      tool,
      {
        script: async (r: StrokeRig) => {
          r.arm(tool);
          await r.move(STROKE[0]);
          await r.wait(60);
          await r.drag(STROKE);
        },
      },
    ]),
  ),

  "hold still": {
    script: async (r) => {
      r.arm("inflate");
      await r.press([130, 150]);
      await r.wait(260);
      await r.release([130, 150]);
    },
  },
  "press and release": {
    script: async (r) => {
      for (const tool of ["inflate", "grab"] as const) {
        r.note(tool);
        r.arm(tool);
        await r.press([130, 150]);
        await r.wait(30);
        await r.release([130, 150]);
        await r.wait(120);
      }
      r.note("released before the raycast answers");
      r.arm("inflate");
      await r.press([140, 150]);
      await r.release([140, 150]);
    },
  },
  "hold, then drag a grab": {
    script: async (r) => {
      r.arm("grab");
      await r.press([130, 150]);
      await r.wait(80);
      await r.through(line([130, 150], [150, 135], 6));
      await r.wait(80);
      await r.through(line([150, 135], [138, 142], 4));
      await r.release([138, 142]);
    },
  },
  "slow engine": {
    dabMs: 25,
    script: async (r) => {
      r.arm("clay");
      await r.drag(STROKE);
      await r.wait(900);
      r.arm("grab");
      await r.drag(STROKE);
    },
  },
  "alt click pins": {
    script: async (r) => {
      r.arm("inflate");
      r.note("pin B");
      await r.press([270, 150], { alt: true });
      await r.release([270, 150], { alt: true });
      await r.wait(60);
      r.note("A does not answer");
      await r.drag(line([120, 150], [140, 150], 3));
      await r.wait(120);
      r.note("B does");
      await r.drag(line([260, 150], [280, 150], 3));
      await r.wait(120);
      r.note("unpin");
      await r.press([270, 150], { alt: true });
      await r.release([270, 150], { alt: true });
      await r.wait(60);
      await r.drag(line([120, 150], [140, 150], 3));
    },
  },
  "ctrl wheel resizes": {
    script: async (r) => {
      r.arm("inflate");
      await r.move([120, 150]);
      await r.wait(60);
      for (const step of [-100, -100, -100, 100]) {
        await r.wheel([120, 150], step, { ctrl: true });
      }
      await r.wheel([120, 150], -100);
      await r.press([120, 150]);
      await r.through(line([120, 150], [135, 150], 3));
      await r.wheel([135, 150], -100, { ctrl: true });
      await r.wheel([135, 150], -100, { ctrl: true });
      await r.through(line([135, 150], [150, 150], 3));
      await r.release([150, 150]);
    },
  },
  "taken away": {
    script: async (r) => {
      r.arm("inflate");
      r.note("pointercancel");
      await r.press(STROKE[0]);
      await r.through(STROKE.slice(1, 5));
      await r.cancel();
      await r.through(STROKE.slice(5));
      await r.wait(120);
      r.note("a second finger");
      await r.press(STROKE[0], { touch: true });
      await r.through(STROKE.slice(1, 5), { touch: true });
      await r.press([200, 40], { touch: true, pointerId: 2 });
      await r.through(STROKE.slice(5), { touch: true });
      await r.release([200, 40], { touch: true, pointerId: 2 });
      await r.release(STROKE[8], { touch: true });
      await r.wait(120);
      r.note("the brush is put down");
      await r.press(STROKE[0]);
      await r.through(STROKE.slice(1, 5));
      r.disarm();
      await r.through(STROKE.slice(5));
      await r.release(STROKE[8]);
    },
  },
  "over empty space": {
    script: async (r) => {
      r.arm("inflate");
      r.note("pressed on nothing");
      await r.drag(line([200, 40], [130, 150], 6));
      await r.wait(120);
      r.note("off the ball and back");
      await r.press([130, 120]);
      await r.through(line([130, 120], [130, 40], 5));
      await r.through(line([130, 40], [130, 130], 5));
      await r.release([130, 130]);
    },
  },
  "from one mesh to the other": {
    script: async (r) => {
      r.arm("inflate");
      r.note("starts on A, crosses B, comes back");
      await r.drag([...line([150, 150], [270, 150], 8), ...line([270, 150], [140, 150], 8)]);
      await r.wait(200);
      r.note("B after hovering it");
      await r.through(line([150, 150], [260, 150], 4));
      await r.wait(120);
      await r.drag(line([260, 150], [280, 155], 4));
    },
  },
  "a locked mesh": {
    script: async (r) => {
      r.editor.document.setMeshLocked(r.b.mesh, true);
      r.arm("inflate");
      await r.drag(line([260, 150], [280, 155], 4));
      await r.wait(60);
      await r.drag(line([120, 150], [135, 150], 3));
    },
  },
  symmetry: {
    script: async (r) => {
      r.editor.toolState.setSculptSymmetry({ x: true, y: true });
      r.arm("inflate");
      await r.drag(line([112, 138], [125, 145], 4));
      await r.wait(150);
      r.editor.toolState.setSculptLiveRemesh(true);
      r.editor.toolState.setSculptRemesh(true);
      await r.drag(line([112, 138], [125, 145], 4));
    },
  },
  "methods and filter": {
    script: async (r) => {
      const { toolState } = r.editor;
      const [stroke, kelvinlet] = ["strokeNormal", "kelvinlet"] as const;
      toolState.setSculptMethods({ inflate: stroke, smooth: "taubin", grab: kelvinlet, twist: kelvinlet });
      toolState.setSculptFilter({ kind: "peaksOnly" });
      for (const tool of ["inflate", "smooth", "grab", "twist"] as const) {
        r.note(tool);
        r.arm(tool);
        await r.drag(line([120, 140], [140, 148], 4));
        await r.wait(200);
      }
    },
  },
  "splits while it stretches": {
    script: async (r) => {
      r.editor.toolState.setSculptLiveRemesh(true);
      for (const tool of ["inflate", "grab"] as const) {
        r.note(tool);
        r.arm(tool, { strength: tool === "inflate" ? 0.4 : 1 });
        await r.press(STROKE[0]);
        await r.through([...STROKE, ...[...STROKE].reverse()]);
        await r.wait(120);
        await r.release(STROKE[0]);
        await r.wait(300);
      }
    },
  },
  "evens out at the end": {
    script: async (r) => {
      r.editor.toolState.setSculptRemesh(true);
      r.arm("inflate");
      await r.drag(STROKE);
      await r.wait(200);
      r.arm("grab");
      await r.drag(STROKE);
    },
  },
  dyntopo: {
    script: async (r) => {
      r.editor.toolState.setSculptDyntopo(true);
      r.arm("clay");
      await r.drag(STROKE);
    },
  },
  "mask, then paint over it": {
    script: async (r) => {
      const mask = () => {
        const m = r.editor.toolState.getSnapshot().sculptMask;
        r.note(m === null ? "no mask" : `mask of ${m.vertices.length} on ${m.mesh === r.a.mesh ? "A" : "B"}`);
      };
      const { toolState } = r.editor;
      toolState.setMaskRadius(0.25);
      toolState.setMaskPaint(true);
      await r.wait(5);
      await r.move([130, 150]);
      await r.wait(60);
      await r.drag(line([130, 150], [145, 155], 4));
      await r.wait(60);
      mask();
      r.note("alt click pins");
      await r.press([130, 150], { alt: true });
      await r.release([130, 150], { alt: true });
      await r.wait(60);
      await r.drag(line([260, 150], [270, 150], 2));
      await r.wait(60);
      mask();
      toolState.setMaskPaint(false);
      for (const tool of ["inflate", "grab"] as const) {
        r.note(tool);
        r.arm(tool);
        await r.drag(STROKE);
        await r.wait(200);
        mask();
      }
      r.note("and split under it");
      toolState.setSculptLiveRemesh(true);
      r.arm("inflate", { strength: 0.4 });
      await r.drag([...STROKE, ...[...STROKE].reverse()]);
      await r.wait(200);
      mask();
    },
  },
  "mask on both sides": {
    script: async (r) => {
      r.editor.toolState.setSculptSymmetry({ y: true });
      r.editor.toolState.setMaskPaint(true);
      await r.wait(5);
      await r.drag(line([130, 130], [140, 135], 3));
      await r.wait(60);
      r.note(`mask of ${r.editor.toolState.getSnapshot().sculptMask?.vertices.length ?? 0}`);
    },
  },
};

describe("what the brushes send", () => {
  it.each(Object.keys(SCRIPTS))("%s", async (name) => {
    const { script, dabMs } = SCRIPTS[name];
    const lines = await recordStroke(script, { dabMs });
    const file = `./fixtures/strokes/${name.replace(/[^a-z]+/gi, "-")}.txt`;
    await expect(`${lines.join("\n")}\n`).toMatchFileSnapshot(file);
  });
});
