// `ToolBox`: which tool is on and which of its sub-tools, the order in which
// one gives way to the next, and the input that comes and goes with them.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type EditorCommand,
  NavigationLock,
  type PointerDecision,
  PointerRouter,
  type PointerSample,
  Tool,
  ToolBox,
  type ToolInput,
} from "../src/editor/index.js";

type Tools = { sculpt: "inflate" | "grab"; cut: "line"; plane: never; panel: never };

const DOWN: PointerSample = {
  phase: "down",
  clientX: 10,
  clientY: 10,
  button: 0,
  shiftKey: false,
  pointerType: "mouse",
  pointerId: 1,
};
const MOVE: PointerSample = { ...DOWN, phase: "move" };
const UP: PointerSample = { ...DOWN, phase: "up" };

/** Writes down what is asked of it. */
class Probe extends Tool<{ size: number }> {
  signal: AbortSignal | null = null;
  /** Runs inside `onOpen` and `onClose`. */
  during: { open?: () => void; close?: () => void } = {};
  /** What it answers to a press or a movement. */
  answer: PointerDecision = "consume";
  override readonly input: ToolInput = {
    onPointer: (s) => {
      this.log.push(`${this.id}:${s.phase}`);
      return this.answer;
    },
    onCaptureLost: (reason) => {
      this.log.push(`${this.id}:lost:${reason}`);
    },
  };

  constructor(
    readonly id: string,
    readonly log: string[],
    override readonly subTools: readonly Probe[] = [],
  ) {
    super({ size: 1 });
  }

  set size(size: number) {
    this.patch({ size });
  }

  override onOpen(signal: AbortSignal): void {
    this.log.push(`${this.id}:open`);
    this.signal = signal;
    signal.addEventListener("abort", () => this.log.push(`${this.id}:abort`), { once: true });
    this.during.open?.();
  }

  override onClose(): void {
    this.log.push(`${this.id}:close`);
    this.during.close?.();
  }
}

function setup() {
  const log: string[] = [];
  const lock = new NavigationLock();
  const pointer = new PointerRouter(lock);
  const box = new ToolBox<Tools, Probe>({ pointer });
  const told = vi.fn(() => log.push(`told:${box.getSnapshot().tool ?? "-"}/${box.getSnapshot().subTool ?? "-"}`));
  box.subscribe(told);
  const inflate = new Probe("inflate", log);
  const grab = new Probe("grab", log);
  const line = new Probe("line", log);
  const sculpt = new Probe("sculpt", log, [inflate, grab]);
  const cut = new Probe("cut", log, [line]);
  const plane = new Probe("plane", log);
  return { log, lock, pointer, box, told, inflate, grab, line, sculpt, cut, plane };
}

function withTools() {
  const s = setup();
  for (const tool of [s.sculpt, s.cut, s.plane]) {
    s.box.add(tool);
  }
  return s;
}

/** What an event reaches, in order. */
function reached({ log, pointer }: ReturnType<typeof setup>, sample: PointerSample = MOVE): string[] {
  log.length = 0;
  pointer.dispatchPointer(sample);
  return log.splice(0);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Tool", () => {
  it("is a small store of its own settings", () => {
    const tool = new Probe("plane", []);
    const heard = vi.fn();
    const off = tool.subscribe(heard);
    const before = tool.getSnapshot();
    tool.size = 3;
    expect(before).toEqual({ size: 1 });
    expect(tool.getSnapshot()).toEqual({ size: 3 });
    expect(heard).toHaveBeenCalledTimes(1);
    off();
    tool.size = 4;
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

describe("a tool's commands", () => {
  it("are found by name on the tool, and by whoever goes through the tools of a box", () => {
    const log: string[] = [];
    const cut: EditorCommand<[at?: number], string> = {
      id: "cutter:cut",
      label: "Cut",
      canExecute: () => true,
      execute: (at = 0) => `cut at ${at}`,
    };
    class Cutter extends Probe {
      override readonly commands = { cut };
    }
    const cutter = new Cutter("cut", log);
    expect(cutter.commands.cut.execute(2)).toBe("cut at 2");

    const box = new ToolBox<Tools>();
    box.add(new Probe("sculpt", log));
    box.add(cutter);
    const named = box.list().flatMap((tool) => Object.values(tool.commands).map(({ label }) => `${tool.id}: ${label}`));
    expect(named).toEqual(["cut: Cut"]);
  });
});

describe("ToolBox: what a call opens", () => {
  it("opens a tool with the sub-tool named, or none", () => {
    const { box, sculpt, inflate } = withTools();
    expect(box.getSnapshot()).toEqual({ tool: null, subTool: null });
    expect([box.activeTool, box.activeSubTool]).toEqual([null, null]);
    box.open("sculpt", "inflate");
    expect(box.getSnapshot()).toEqual({ tool: "sculpt", subTool: "inflate" });
    expect([box.activeTool, box.activeSubTool]).toEqual([sculpt, inflate]);
    box.open("sculpt", null);
    expect(box.getSnapshot()).toEqual({ tool: "sculpt", subTool: null });
    expect([box.activeTool, box.activeSubTool]).toEqual([sculpt, null]);
  });

  it("opens a tool again with the sub-tool it was left with, unless the tool decides otherwise", () => {
    const { box, cut } = withTools();
    box.open("sculpt");
    expect(box.getSnapshot().subTool).toBeNull();
    box.open("sculpt", "grab");
    box.open("plane");
    expect(box.lastSubTool("sculpt")).toBe("grab");
    box.open("sculpt");
    expect(box.getSnapshot().subTool).toBe("grab");
    box.open("sculpt", null);
    box.close();
    box.open("sculpt");
    expect(box.getSnapshot().subTool).toBeNull();

    cut.initialSubTool = (last) => last ?? "line";
    box.open("cut");
    expect(box.getSnapshot()).toEqual({ tool: "cut", subTool: "line" });
  });

  it("leaves an open tool's sub-tool alone when only the tool is named, and says nothing when nothing changes", () => {
    const { box, told, log } = withTools();
    box.open("sculpt", "inflate");
    told.mockClear();
    log.length = 0;
    const state = box.getSnapshot();
    box.open("sculpt");
    box.open("sculpt", "inflate");
    expect(box.getSnapshot()).toBe(state);
    expect(told).not.toHaveBeenCalled();
    expect(log).toEqual([]);
  });

  it("goes back one step at a time: the sub-tool, the tool, nothing", () => {
    const { box } = withTools();
    box.open("sculpt", "inflate");
    expect(box.back()).toBe(true);
    expect(box.getSnapshot()).toEqual({ tool: "sculpt", subTool: null });
    expect(box.back()).toBe(true);
    expect(box.getSnapshot()).toEqual({ tool: null, subTool: null });
    expect(box.back()).toBe(false);
  });

  it("remembers the sub-tool that was on when the tool was left", () => {
    const { box } = withTools();
    expect(box.lastSubTool("sculpt")).toBeNull();
    box.open("sculpt", "inflate");
    expect(box.lastSubTool("sculpt")).toBe("inflate");
    box.close();
    expect(box.lastSubTool("sculpt")).toBe("inflate");
    box.close();
    expect(box.lastSubTool("sculpt")).toBe("inflate");
  });

  it("opens tools that are only a panel", () => {
    const { box, told } = withTools();
    box.open("panel");
    expect(box.getSnapshot()).toEqual({ tool: "panel", subTool: null });
    expect(box.activeTool).toBeNull();
    expect(told).toHaveBeenCalledTimes(1);
  });

  it("refuses a sub-tool that the tool does not have, and changes nothing", () => {
    const { box, log } = withTools();
    box.open("cut", "line");
    log.length = 0;
    // @ts-expect-error: `line` belongs to `cut`.
    expect(() => box.open("sculpt", "line")).toThrow(/sculpt.*line/);
    // @ts-expect-error: no such tool.
    void (() => box.open("saw"));
    expect(box.getSnapshot()).toEqual({ tool: "cut", subTool: "line" });
    expect(log).toEqual([]);
  });

  it("lists its tools, and finds one by its class", () => {
    const { box, sculpt, cut, plane } = withTools();
    expect(box.list()).toEqual([sculpt, cut, plane]);
    class Other extends Probe {}
    expect(box.get(Probe)).toBe(sculpt);
    expect(box.get(Other)).toBeNull();
    const other = new Other("panel", []);
    box.add(other);
    expect(box.get(Other)).toBe(other);
    expect(() => box.add(new Other("panel", []))).toThrow(/panel/);
  });
});

describe("ToolBox: from one tool to the next", () => {
  it("lets the old tool go completely before the new one comes, and tells once", () => {
    const { box, log, pointer, inflate, sculpt, line, cut } = withTools();
    box.open("sculpt", "inflate");
    expect(log).toEqual(["sculpt:open", "inflate:open", "told:sculpt/inflate"]);

    inflate.answer = "capture";
    pointer.dispatchPointer(DOWN);
    log.length = 0;
    inflate.during.close = () => {
      expect(pointer.dispatchPointer(MOVE)).toBe("pass");
      expect(box.getSnapshot()).toEqual({ tool: "sculpt", subTool: "inflate" });
    };
    cut.during.open = () => expect(box.getSnapshot()).toEqual({ tool: "cut", subTool: "line" });
    box.open("cut", "line");
    expect(log).toEqual([
      "inflate:lost:unregister",
      "inflate:abort",
      "inflate:close",
      "sculpt:abort",
      "sculpt:close",
      "cut:open",
      "line:open",
      "told:cut/line",
    ]);
    expect([inflate.signal?.aborted, sculpt.signal?.aborted]).toEqual([true, true]);
    expect([line.signal?.aborted, cut.signal?.aborted]).toEqual([false, false]);
  });

  it("keeps the tool going while only its sub-tool changes", () => {
    const s = withTools();
    const { box, log, sculpt, inflate, grab } = s;
    box.open("sculpt", "inflate");
    log.length = 0;
    box.open("sculpt", "grab");
    expect(log).toEqual(["inflate:abort", "inflate:close", "grab:open", "told:sculpt/grab"]);
    expect(sculpt.signal?.aborted).toBe(false);
    grab.answer = "pass";
    expect(reached(s)).toEqual(["grab:move", "sculpt:move"]);
    expect(inflate.signal?.aborted).toBe(true);
  });

  it("frees the camera and the pointer when a tool is left in the middle of a stroke", () => {
    const { box, lock, pointer, inflate } = withTools();
    box.open("sculpt", "inflate");
    inflate.answer = "capture";
    expect(pointer.dispatchPointer(DOWN)).toBe("capture");
    expect(lock.locked).toBe(true);
    box.close();
    expect(lock.locked).toBe(false);
    expect(pointer.activeCapture).toBeNull();
    expect(pointer.dispatchPointer(UP)).toBe("pass");
  });

  it("lets a tool switch itself off from its own input", () => {
    const { box, pointer, line } = withTools();
    box.open("cut", "line");
    line.input.onTap = () => {
      box.open("cut", null);
      return true;
    };
    box.open("cut", null);
    box.open("cut", "line");
    expect(pointer.dispatchTap({ ...DOWN, downX: 10, downY: 10 })).toBe(true);
    expect(box.getSnapshot()).toEqual({ tool: "cut", subTool: null });
  });

  it("does not let a tool open another while it opens or closes itself", () => {
    const { box, plane } = withTools();
    plane.during.open = () => box.close();
    expect(() => box.open("plane")).toThrow(/onOpen/);
    expect(box.getSnapshot()).toEqual({ tool: null, subTool: null });
    plane.during.open = undefined;
    box.open("plane");
    plane.during.close = () => box.open("cut");
    expect(() => box.close()).toThrow(/onOpen/);
    expect(box.getSnapshot()).toEqual({ tool: null, subTool: null });
    box.open("cut");
    expect(box.getSnapshot().tool).toBe("cut");
  });
});

describe("ToolBox: input", () => {
  it("asks the sub-tool, then the tool, then what is always there", () => {
    const s = withTools();
    const { box, pointer, log, inflate, sculpt } = s;
    pointer.register({ id: "always", layer: "handle", onPointer: () => void log.push("always") });
    box.open("sculpt", "inflate");
    expect(reached(s)).toEqual(["inflate:move"]);
    inflate.answer = "pass";
    expect(reached(s)).toEqual(["inflate:move", "sculpt:move"]);
    sculpt.answer = "pass";
    expect(reached(s)).toEqual(["inflate:move", "sculpt:move", "always"]);
  });

  it("gives a tool with sub-tools the pointer only while one is on, and one without always", () => {
    const s = withTools();
    s.box.open("sculpt");
    expect(reached(s)).toEqual([]);
    s.box.open("sculpt", "grab");
    s.grab.answer = "pass";
    expect(reached(s)).toEqual(["grab:move", "sculpt:move"]);
    s.box.open("sculpt", null);
    expect(reached(s)).toEqual([]);
    s.box.open("plane");
    expect(reached(s)).toEqual(["plane:move"]);
    s.box.close();
    expect(reached(s)).toEqual([]);
  });

  it("takes nothing new while something else is dragged or two fingers are down, and keeps what it holds", () => {
    const s = withTools();
    const { box, pointer, plane } = s;
    box.open("plane");
    pointer.setDragging(true);
    expect(reached(s)).toEqual([]);
    pointer.setDragging(false);
    expect(reached(s)).toEqual(["plane:move"]);

    const finger = { ...DOWN, pointerType: "touch" };
    pointer.dispatchPointer(finger);
    expect(pointer.multiTouch).toBe(false);
    pointer.dispatchPointer({ ...finger, pointerId: 2, isExtraFinger: true });
    expect(pointer.multiTouch).toBe(true);
    expect(reached(s, { ...finger, phase: "move" })).toEqual([]);
    expect(reached(s, { ...finger, phase: "up", pointerId: 2, isExtraFinger: true })).toEqual([]);
    expect(reached(s, { ...finger, phase: "move" })).toEqual([]);
    // A mouse is no finger: it is followed at once. So is the next single finger.
    expect(reached(s)).toEqual(["plane:move"]);
    pointer.dispatchPointer({ ...finger, pointerId: 2, isExtraFinger: true });
    expect(reached(s, { ...finger, pointerId: 3 })).toEqual(["plane:down"]);

    plane.answer = "capture";
    pointer.dispatchPointer({ ...DOWN, pointerId: 4 });
    pointer.setDragging(true);
    expect(reached(s, { ...MOVE, pointerId: 4 })).toEqual(["plane:move"]);
  });

  it("says nothing of the other pointers to the tools while one is held", () => {
    const s = withTools();
    const { box, pointer, log, inflate } = s;
    pointer.register({ id: "always", layer: "default", onPointer: () => void log.push("always") });
    box.open("sculpt", "inflate");
    inflate.answer = "capture";
    expect(reached(s, DOWN)).toEqual(["inflate:down"]);
    const palm = { ...DOWN, pointerType: "touch", pointerId: 2 };
    for (const phase of ["down", "move", "up", "leave"] as const) {
      expect(reached(s, { ...palm, phase })).toEqual(["always"]);
    }
    expect(pointer.activeCapture).toMatchObject({ pointerId: 1, handlerId: "sculpt/inflate" });
    expect(reached(s)).toEqual(["inflate:move"]);
    expect(reached(s, UP)).toEqual(["inflate:up"]);
    expect(reached(s, palm)).toEqual(["inflate:down"]);
  });

  it("asks the tool's own `enabled` as well", () => {
    const s = withTools();
    let on = false;
    Object.assign(s.plane.input, { enabled: () => on });
    s.box.open("plane");
    expect(reached(s)).toEqual([]);
    on = true;
    expect(reached(s)).toEqual(["plane:move"]);
  });
});

describe("ToolBox: a tool whose code comes later", () => {
  it("is open from the start, and starts when it comes, with the sub-tool it wants", () => {
    const s = setup();
    const { box, log, cut, line } = s;
    cut.initialSubTool = (last) => last ?? "line";
    box.open("cut");
    expect(box.getSnapshot()).toEqual({ tool: "cut", subTool: null });
    expect(log).toEqual(["told:cut/-"]);
    log.length = 0;
    box.add(cut);
    expect(log).toEqual(["cut:open", "line:open", "told:cut/line"]);
    expect([box.activeTool, box.activeSubTool]).toEqual([cut, line]);
    expect(reached(s)).toEqual(["line:move"]);
  });

  it("starts with what was asked for in the meantime", () => {
    const { box, cut, sculpt } = setup();
    cut.initialSubTool = (last) => last ?? "line";
    box.open("cut");
    box.open("cut", null);
    box.add(cut);
    expect(box.getSnapshot()).toEqual({ tool: "cut", subTool: null });
    box.open("sculpt", "grab");
    box.add(sculpt);
    expect(box.getSnapshot()).toEqual({ tool: "sculpt", subTool: "grab" });
    expect(box.activeSubTool?.id).toBe("grab");
  });

  it("tells that it is there even when the names stay the same", () => {
    const { box, told, plane } = setup();
    box.open("plane");
    const before = box.getSnapshot();
    told.mockClear();
    box.add(plane);
    expect(told).toHaveBeenCalledTimes(1);
    expect(box.getSnapshot()).toEqual(before);
    expect(box.getSnapshot()).not.toBe(before);
  });

  it("does not start when another tool was opened before it came", () => {
    const s = setup();
    const { box, log, told, sculpt, plane } = s;
    box.add(plane);
    box.open("sculpt", "inflate");
    box.open("plane");
    log.length = 0;
    told.mockClear();
    box.add(sculpt);
    expect(log).toEqual([]);
    expect(told).not.toHaveBeenCalled();
    expect(reached(s)).toEqual(["plane:move"]);
    // It was left with Inflate on, though it never ran.
    box.open("sculpt");
    expect(box.getSnapshot().subTool).toBe("inflate");
  });

  it("does not take a sub-tool left to the tool to decide for one that was left off", () => {
    const { box, sculpt } = setup();
    box.open("sculpt", "grab");
    box.close();
    box.open("sculpt");
    box.close();
    expect(box.lastSubTool("sculpt")).toBe("grab");
    box.add(sculpt);
    box.open("sculpt");
    expect(box.getSnapshot().subTool).toBe("grab");
  });
});

describe("ToolBox: when a tool fails", () => {
  it("leaves nothing on when a tool cannot open, and passes the error on", () => {
    const s = withTools();
    const { box, log, sculpt, plane } = s;
    const boom = new Error("no");
    box.open("plane");
    log.length = 0;
    sculpt.during.open = () => {
      throw boom;
    };
    expect(() => box.open("sculpt", "grab")).toThrow(boom);
    expect(log).toEqual(["plane:abort", "plane:close", "sculpt:open", "sculpt:abort", "told:-/-"]);
    expect(box.getSnapshot()).toEqual({ tool: null, subTool: null });
    expect(plane.signal?.aborted).toBe(true);
    expect(reached(s)).toEqual([]);
    sculpt.during.open = undefined;
    box.open("sculpt", "grab");
    expect(box.activeSubTool?.id).toBe("grab");
  });

  it("closes the tool again when its sub-tool cannot open", () => {
    const s = withTools();
    const { box, log, grab } = s;
    const boom = new Error("no");
    box.open("sculpt", "inflate");
    log.length = 0;
    grab.during.open = () => {
      throw boom;
    };
    expect(() => box.open("sculpt", "grab")).toThrow(boom);
    expect(log).toEqual([
      "inflate:abort",
      "inflate:close",
      "grab:open",
      "grab:abort",
      "sculpt:abort",
      "sculpt:close",
      "told:-/-",
    ]);
    expect(reached(s)).toEqual([]);
  });

  it("finishes the change when a tool cannot close, then passes the error on", () => {
    const reported: unknown[] = [];
    vi.stubGlobal("reportError", (err: unknown) => reported.push(err));
    const s = withTools();
    const { box, inflate, sculpt } = s;
    const [first, second] = [new Error("first"), new Error("second")];
    inflate.during.close = () => {
      throw first;
    };
    sculpt.during.close = () => {
      throw second;
    };
    box.open("sculpt", "inflate");
    expect(() => box.open("plane")).toThrow(first);
    expect(reported).toEqual([second]);
    expect(box.getSnapshot()).toEqual({ tool: "plane", subTool: null });
    expect(reached(s)).toEqual(["plane:move"]);
  });

  it("tells the others when one listener throws", () => {
    const reported: unknown[] = [];
    vi.stubGlobal("reportError", (err: unknown) => reported.push(err));
    const { box } = withTools();
    const boom = new Error("listener");
    const after = vi.fn();
    box.subscribe(() => {
      throw boom;
    });
    box.subscribe(after);
    box.open("plane");
    expect(reported).toEqual([boom]);
    expect(after).toHaveBeenCalledTimes(1);
  });
});

describe("ToolBox: at the end", () => {
  it("closes what is on and answers no more", () => {
    const s = withTools();
    const { box, log, told, inflate } = s;
    box.open("sculpt", "inflate");
    log.length = 0;
    told.mockClear();
    box.dispose();
    box.dispose();
    expect(log.filter((l) => !l.startsWith("told"))).toEqual([
      "inflate:abort",
      "inflate:close",
      "sculpt:abort",
      "sculpt:close",
    ]);
    expect(inflate.signal?.aborted).toBe(true);
    log.length = 0;
    box.open("plane");
    box.add(new Probe("panel", log));
    expect(box.back()).toBe(false);
    expect(box.getSnapshot()).toEqual({ tool: null, subTool: null });
    expect(log).toEqual([]);
    expect(reached(s)).toEqual([]);
  });
});
