// A press of which only the engine can tell what it met: the drag makes up for
// what the pointer did until the answer was there, or else the camera does.
// (`dragInput`, for what is known at the press, is tested with its tools.)
import { type PointerPhase, PointerRouter, type PointerSample } from "fast-mesh-wasm/editor";
import { beforeEach, describe, expect, it } from "vitest";
import { type Drag, lateDragInput } from "../src/editor-core/drag-input";

/** What was asked, oldest first: call one to answer it. */
let asked: ((what: string | null) => void)[];
let log: string[];
/** What a press takes hold of. */
let grab: (what: string) => Drag | null;
let router: PointerRouter;
let enter: () => () => void;
let leave: () => void;

const place = ({ clientX }: PointerSample) => clientX;

beforeEach(() => {
  asked = [];
  log = [];
  grab = (what) => {
    log.push(`grab ${what}`);
    return {
      move: (sample) => log.push(`move ${place(sample)}`),
      drop: (sample) => log.push(`drop ${place(sample)}`),
      cancel: () => log.push("cancel"),
    };
  };
  router = new PointerRouter();
  const input = lateDragInput<string>(
    (_press, answer) => asked.push(answer),
    (what) => grab(what),
  );
  const enabled = () => !router.dragging && !router.multiTouch;
  enter = () => router.register({ ...input, id: "tool", layer: "modal", enabled });
  leave = enter();
});

const MOUSE = { button: 0, shiftKey: false, pointerType: "mouse", pointerId: 1, clientY: 0 };
const send = (phase: PointerPhase, clientX = 0, more: Partial<PointerSample> = {}) =>
  router.dispatchPointer({ ...MOUSE, phase, clientX, ...more });
const answer = (what: string | null = "ball") => asked.shift()!(what);

describe("a press that the engine is asked about", () => {
  it("is the tool's from the answer on", () => {
    expect(send("down")).toBe("pass");
    answer();
    expect(router.activeCapture).toMatchObject({ handlerId: "tool", deferred: true });
    expect(send("move", 5)).toBe("consume");
    expect(send("up", 6)).toBe("consume");
    expect(log).toEqual(["grab ball", "move 5", "drop 6"]);
    expect(router.activeCapture).toBeNull();
    expect(router.isTapSuppressed(1)).toBe(true);
  });

  it("goes to where the pointer is by then, and the view holds still meanwhile", () => {
    send("down");
    expect(send("move", 3)).toBe("consume");
    expect(send("move", 8)).toBe("consume");
    answer();
    expect(log).toEqual(["grab ball", "move 8"]);
    send("up", 9);
    expect(log).toEqual(["grab ball", "move 8", "drop 9"]);
  });

  it("counts though it was let go of by then", () => {
    send("down");
    send("move", 3);
    send("up", 4);
    send("move", 50);
    answer();
    expect(log).toEqual(["grab ball", "drop 4"]);
    expect(router.activeCapture).toBeNull();
  });

  it("is the camera's when it met nothing, and may be a click", () => {
    send("down");
    expect(send("move", 3)).toBe("consume");
    answer(null);
    expect(router.activeCapture).toBeNull();
    expect(send("move", 5)).toBe("pass");
    expect(send("up", 5)).toBe("pass");
    expect(router.isTapSuppressed(1)).toBe(false);
    // Nor does the next move without a press wait for anything.
    expect(send("move", 6)).toBe("pass");
  });

  it.each([
    ["cannot be taken hold of", () => null],
    [
      "is gone",
      () => {
        throw new Error("gone");
      },
    ],
  ])("is the camera's when what it met %s", (_, none) => {
    grab = none;
    send("down");
    send("move", 3);
    try {
      answer();
    } catch (err) {
      expect(err).toEqual(new Error("gone"));
    }
    expect(router.activeCapture).toBeNull();
    expect(send("move", 5)).toBe("pass");
    expect(send("up", 5)).toBe("pass");
  });

  it("is called off when the pointer was taken away meanwhile", () => {
    send("down");
    send("cancel");
    answer();
    expect(log).toEqual([]);
  });

  it.each([
    ["is there", []],
    ["came and went", [2, 1]],
  ])("takes hold of nothing when a second finger %s", (_, lifted) => {
    const finger = (pointerId: number, isExtraFinger = false) => ({ pointerType: "touch", pointerId, isExtraFinger });
    send("down", 0, finger(1));
    send("down", 90, finger(2, true));
    for (const id of lifted) {
      send("up", 0, finger(id, id === 2));
    }
    answer();
    expect(log).toEqual([]);
    expect(router.activeCapture).toBeNull();
  });

  it("is called off when a second finger comes during the drag, or the tool is left", () => {
    send("down");
    answer();
    router.cancelActiveCapture("multitouch");
    send("up");
    send("down");
    answer();
    leave();
    expect(log).toEqual(["grab ball", "cancel", "grab ball", "cancel"]);
  });

  it("is over once nothing is pressed, though the tool was left when it was let go of", () => {
    send("down");
    leave();
    send("up");
    enter();
    expect(send("move", 5, { buttons: 0 })).toBe("pass");
    // Nor does a late answer take hold of anything.
    answer();
    expect(log).toEqual([]);
    expect(router.activeCapture).toBeNull();
  });

  it("is not taken for the next one", () => {
    send("down");
    send("up", 2);
    send("down", 70);
    answer("first");
    expect(router.activeCapture).toBeNull();
    answer("second");
    send("move", 71);
    expect(log).toEqual(["grab first", "drop 2", "grab second", "move 71"]);
  });

  it("is only one of the first button", () => {
    send("down", 0, { button: 2 });
    send("down", 0, { isExtraFinger: true });
    expect(asked).toEqual([]);
  });
});
