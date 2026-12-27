// @vitest-environment jsdom
// The Transform panel's number fields, with the engine in a real Worker: one
// scrub, one typed number or one button is one undo step and one History row.
// What is typed stays in the field until Enter or leaving it, and a scale
// touches the mesh on release only.
import { SceneProvider } from "fast-mesh-wasm/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../../src/editor-core/document/types";
import { EditorProvider } from "../../src/editor-core/react";
import { TransformPanel } from "../../src/features/transform/ui/TransformPanel";
import { mat3ToEulerDeg } from "../../src/features/transform/ux/transform-math";
import { allDone, createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let w: WorkerEditor;
let item: Item;
let host: HTMLElement;
let close: () => Promise<void>;

/** The panel on the cube, which starts at `translation`, turned by nothing. */
async function open(translation: [number, number, number] = [0, 0, 0]): Promise<void> {
  w.store.setPlacement(item.mesh, { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation });
  w.store.clearHistory();
  await w.settle();
  host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <SceneProvider store={w.store}>
        <EditorProvider editor={w.editor}>
          <TransformPanel mode="translate" onMode={() => {}} />
        </EditorProvider>
      </SceneProvider>,
    );
  });
  close = async () => {
    await act(async () => root.unmount());
    host.remove();
    close = async () => {};
  };
}

beforeEach(async () => {
  close = async () => {};
  w = await createWorkerEditor();
  item = w.addCube("Cube");
  w.store.select(item.mesh);
  await w.settle();
});

afterEach(async () => {
  await close();
  w.dispose();
});

const settle = () => act(async () => w.settle());
const at = () => w.scene.placement(item.mesh);
const width = () => {
  const xs = w.scene.views(item.mesh).positions().filter((_, i) => i % 3 === 0);
  return Math.max(...xs) - Math.min(...xs);
};

type Kind = "pos" | "rot" | "scale";
function field(kind: Kind, axis: "x" | "y" | "z") {
  const input = host.querySelector<HTMLInputElement>(`input[data-transform-${kind}="${axis}"]`)!;
  const bar = input.closest<HTMLElement>(".scrub-bar")!;
  const pointer = (type: string, clientX: number, pointerId = 1) =>
    act(async () => {
      bar.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX, pointerId }));
    });
  const key = (name: string) =>
    act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: name }));
    });
  return {
    input,
    press: () => pointer("pointerdown", 100),
    /** To `px` pixels right of the press: 4 pixels are a step. */
    to: (px: number) => pointer("pointermove", 100 + px),
    release: () => pointer("pointerup", 0),
    lose: () => pointer("pointercancel", 0),
    /** What another finger does on the bar. */
    other: (type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel") => pointer(type, 300, 2),
    focus: () => act(async () => input.focus()),
    leave: () => act(async () => input.blur()),
    /** Types a text a key at a time, as the browser reports it. */
    type: async (text: string) => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      for (let n = 1; n <= text.length; n++) {
        await act(async () => {
          set.call(input, text.slice(0, n));
          input.dispatchEvent(new Event("input", { bubbles: true }));
        });
      }
    },
    key,
    enter: () => key("Enter"),
    escape: () => key("Escape"),
  };
}

const press = (label: string) =>
  act(async () => {
    [...host.querySelectorAll("button")].find((b) => b.textContent === label)!.click();
  });

describe("a number of the Transform panel is a transaction", () => {
  it("is one step however far it is scrubbed", async () => {
    await open();
    const f = field("rot", "z");
    await f.press();
    for (let k = 1; k <= 30; k++) {
      await f.to(4 * k);
    }
    expect(w.editor.transactions.current?.label).toBe("Rotate");
    await f.release();
    expect(w.editor.transactions.current).toBeNull();
    await settle();
    expect(w.counts()).toEqual(allDone("Rotate"));
    expect(w.editor.view.getSnapshot().historyStack.steps[0].detail).toBe("Cube");
    expect(mat3ToEulerDeg(at().rotation)[2]).toBeCloseTo(30, 3);
    expect(f.input.value).toBe("30");
    w.editor.undo();
    await settle();
    expect(at().rotation).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    expect(f.input.value).toBe("0");
  });

  it("applies a typed number once, by Enter or by leaving the field", async () => {
    await open();
    const place = vi.spyOn(w.store, "setPlacement");
    for (const [axis, done] of [["x", "enter"], ["y", "leave"]] as const) {
      const f = field("rot", axis);
      await f.focus();
      await f.type("45");
      expect(place).not.toHaveBeenCalled();
      await f[done]();
      await settle();
      expect(place).toHaveBeenCalledOnce();
      place.mockClear();
    }
    expect(w.counts()).toEqual(allDone("Rotate", "Rotate"));
    const [x, y, z] = mat3ToEulerDeg(at().rotation);
    expect([x, y, z].map((v) => Math.round(v * 1e3) / 1e3 + 0)).toEqual([45, 45, 0]);
  });

  it("goes back to the number it had with Escape", async () => {
    await open([1.5, 0, 0]);
    const f = field("pos", "x");
    await f.focus();
    await f.type("99");
    await f.escape();
    await settle();
    expect(w.counts()).toEqual(allDone());
    expect(at().translation).toEqual([1.5, 0, 0]);
    expect(f.input.value).toBe("1.5");
  });

  it("changes nothing when it is only looked at", async () => {
    await open([1.23456789, 0, 0]);
    const f = field("pos", "x");
    await f.press();
    await f.release(); // A click: the field takes the keyboard.
    await f.focus();
    await f.leave();
    await f.focus();
    await f.type("1.2346"); // The text it shows already.
    await f.enter();
    await settle();
    expect(w.counts()).toEqual(allDone());
    expect(at().translation[0]).toBe(1.23456789);
  });

  it("stays as it is while the mesh is locked", async () => {
    await open([1.5, 0, 0]);
    act(() => w.editor.document.setMeshLocked(item.mesh, true));
    for (const [kind, shown] of [["pos", "1.5"], ["rot", "0"], ["scale", "1"]] as const) {
      const f = field(kind, "x");
      expect(f.input.disabled, kind).toBe(true);
      await f.press();
      await f.to(80);
      await f.release();
      expect(f.input.value, kind).toBe(shown);
    }
    for (const label of ["Z +90°", "2×"]) {
      await press(label);
    }
    await settle();
    expect([at().translation, width()]).toEqual([[1.5, 0, 0], 2]);
    expect(w.counts()).toEqual(allDone());
  });

  it("scales on release, once", async () => {
    await open();
    const f = field("scale", "x");
    await f.press();
    await f.to(40);
    await f.to(80);
    expect(w.editor.transactions.current?.label).toBe("Scale");
    expect(f.input.value).toBe("2");
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(width()).toBe(2);
    await f.release();
    await settle();
    expect(w.counts()).toEqual(allDone("Scale"));
    expect(width()).toBeCloseTo(4, 5);

    const typed = field("scale", "y");
    await typed.focus();
    await typed.type("3");
    await typed.enter();
    await settle();
    expect(w.counts()).toEqual(allDone("Scale", "Scale"));
    expect(width()).toBeCloseTo(6, 5);
  });

  it("keeps a move and drops a scale that is interrupted", async () => {
    for (const interrupt of ["lose", "close"] as const) {
      for (const [kind, axis, rows] of [["pos", "x", 1], ["scale", "x", 0]] as const) {
        await open();
        const f = field(kind, axis);
        await f.press();
        await f.to(40);
        expect(w.editor.transactions.current).not.toBeNull();
        await (interrupt === "lose" ? f.lose() : close());
        expect(w.editor.transactions.current).toBeNull();
        await settle();
        expect(w.counts()).toEqual(allDone(...(rows === 1 ? ["Move"] : [])));
        expect(at().translation[0]).toBe(rows === 1 ? 5 : 0);
        expect(width()).toBe(2);
        await close();
      }
    }
  });

  it("goes on under the first finger when another touches the bar", async () => {
    await open();
    const f = field("pos", "x");
    await f.press();
    await f.to(40);
    await f.other("pointerdown");
    await f.other("pointermove");
    await f.other("pointerup");
    expect(w.editor.transactions.current?.label).toBe("Move");
    await f.to(80);
    await f.other("pointerdown");
    await f.other("pointercancel");
    await f.release();
    expect(w.editor.transactions.current).toBeNull();
    await settle();
    expect(w.counts()).toEqual(allDone("Move"));
    expect(at().translation[0]).toBe(10);
  });

  it("stays as it is while a command runs", async () => {
    await open([1, 2, 3]);
    let finish!: () => void;
    const running = w.editor.runner.run({ label: "Long" }, () => new Promise<void>((resolve) => (finish = resolve)));
    const f = field("pos", "y");
    await f.press();
    await f.to(40);
    expect(f.input.value).toBe("2");
    await f.release();
    await f.focus();
    await f.type("77");
    await f.enter();
    expect(f.input.value).toBe("2");
    await press("Z +90°");
    await press("2×");
    finish();
    await act(async () => running);
    await settle();
    expect(w.counts()).toEqual(allDone());
    expect(at().translation).toEqual([1, 2, 3]);
    expect(width()).toBe(2);
  });

  it("waits for the transaction that lands", async () => {
    await open();
    let land!: () => void;
    const before = w.editor.transactions.begin({ label: "Before" });
    void before?.commit(new Promise<void>((resolve) => (land = resolve)));
    const f = field("pos", "z");
    await f.focus();
    await f.type("12");
    await f.enter();
    expect(at().translation[2]).toBe(0);
    expect(f.input.value).toBe("12");
    land();
    await settle();
    expect(at().translation).toEqual([0, 0, 12]);
    expect(w.counts()).toEqual(allDone("Move"));
  });

  /** Something that lands until the function it returns is called. */
  const landing = () => {
    let land!: () => void;
    void w.editor.transactions.begin({ label: "Before" })?.commit(new Promise<void>((resolve) => (land = resolve)));
    return land;
  };
  const values = (kind: Kind) => ["x", "y", "z"].map((axis) => Number(field(kind, axis as "x").input.value));

  it("changes its own number only, of what came before it by then", async () => {
    await open([1, 2, 3]);
    const land = landing();
    w.editor.runner.runSync({ label: "Nudge" }, () => {
      w.store.setPlacement(item.mesh, { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [7, 8, 9] });
    });
    await press("Z +90°");
    const f = field("pos", "y");
    await f.focus();
    await f.type("5");
    await f.enter();
    land();
    await settle();
    expect(w.counts()).toEqual(allDone("Nudge", "Rotate", "Move"));
    expect(at().translation).toEqual([7, 5, 9]);
    expect(mat3ToEulerDeg(at().rotation)[2]).toBeCloseTo(90, 3);
    expect([values("pos"), values("rot")]).toEqual([[7, 5, 9], [0, 0, 90]]);
  });

  it("shows and changes the numbers of the mesh that is selected, whatever another waits for", async () => {
    const other = w.addCube("Other");
    await w.settle();
    w.store.setPlacement(other.mesh, { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [-20, -21, -22] });
    await open([1, 2, 3]);
    const land = landing();
    await press("Z +90°");
    await act(async () => w.store.select(other.mesh));
    expect([values("pos"), values("rot")]).toEqual([[-20, -21, -22], [0, 0, 0]]);
    await press("Z +90°");
    expect(values("rot")).toEqual([0, 0, 90]);
    land();
    await settle();
    for (const [mesh, translation] of [[item.mesh, [1, 2, 3]], [other.mesh, [-20, -21, -22]]] as const) {
      expect(w.scene.placement(mesh).translation).toEqual(translation);
      expect(mat3ToEulerDeg(w.scene.placement(mesh).rotation)[2]).toBeCloseTo(90, 3);
    }
    expect(w.editor.view.getSnapshot().historyStack.steps.map((s) => s.detail)).toEqual(["Cube", "Other"]);
    await act(async () => w.store.select(item.mesh));
    expect([values("pos"), values("rot")]).toEqual([[1, 2, 3], [0, 0, 90]]);
  });

  it("scales what is there when its turn comes", async () => {
    await open();
    await press("2×");
    await press("Z +90°");
    const f = field("scale", "x");
    await f.focus();
    await f.type("3");
    await f.enter();
    await settle();
    expect(w.counts()).toEqual(allDone("Scale", "Rotate", "Scale"));
    expect(width()).toBeCloseTo(6, 5);
    expect(values("scale")).toEqual([3, 3, 3]);
    expect(mat3ToEulerDeg(at().rotation)[2]).toBeCloseTo(90, 3);
  });

  it("keeps every number typed or pressed before the engine answered", async () => {
    await open();
    for (const [axis, text] of [["x", "4"], ["y", "5"]] as const) {
      const f = field("pos", axis);
      await f.focus();
      await f.type(text);
      await f.enter();
    }
    await press("Z +90°");
    await press("Z +90°");
    await settle();
    expect(at().translation).toEqual([4, 5, 0]);
    expect(Math.abs(mat3ToEulerDeg(at().rotation)[2])).toBeCloseTo(180, 3);
    expect(w.counts()).toEqual(allDone("Move", "Move", "Rotate", "Rotate"));
  });

  it("turns about one axis only, past where Euler angles flip", async () => {
    await open();
    for (const [axis, text] of [["x", "10"], ["z", "20"]] as const) {
      const f = field("rot", axis);
      await f.focus();
      await f.type(text);
      await f.enter();
      await settle();
    }
    const f = field("rot", "y");
    await f.press();
    for (let deg = 10; deg <= 120; deg += 10) {
      await f.to(4 * deg);
      await settleFrames();
    }
    expect(f.input.value).toBe("120");
    await f.release();
    await settle();
    // 10, 120, 20 is the same turn as -170, 60, -160.
    const [x, y, z] = mat3ToEulerDeg(at().rotation);
    expect([x, y, z].map((v) => Math.round(v * 100) / 100)).toEqual([-170, 60, -160]);
  });

  it("scales by the buttons, and says when it cannot", async () => {
    await open();
    await press("2×");
    await settle();
    expect(width()).toBeCloseTo(4, 5);
    await press("Reset 1×");
    await settle();
    expect(width()).toBeCloseTo(2, 5);
    expect(w.counts()).toEqual(allDone("Scale", "Scale"));

    const edit = w.store.edit;
    w.store.edit = () => Promise.reject(new Error("no room"));
    await press("2×");
    await settle();
    w.store.edit = edit;
    expect(host.querySelector(".report.error")?.textContent).toBe("Scale: no room");
    expect(host.querySelector<HTMLInputElement>('input[data-transform-scale="x"]')?.value).toBe("1");
    expect(w.counts()).toEqual(allDone("Scale", "Scale"));
  });
});

/** Lets the Worker answer what was sent so far, with the transaction still open. */
const settleFrames = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 15)));
