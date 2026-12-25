// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ScrubInput } from "../src/shared/ui/ScrubInput";
import { LengthInput } from "../src/shared/ui/LengthInput";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const fn of cleanups.splice(0).reverse()) {
    await fn();
  }
});

describe("ScrubInput & LengthInput", () => {
  it("adjusts value by horizontal pointer drag, clamps bounds, and supports Shift/Alt modifiers", async () => {
    const onChange = vi.fn();
    const container = document.createElement("div");
    document.body.appendChild(container);
    let root: Root;

    await act(async () => {
      root = createRoot(container);
      root.render(
        createElement(ScrubInput, {
          label: "Thickness",
          value: 10,
          min: 0,
          max: 50,
          step: 1,
          sensitivity: 4,
          unit: "mm",
          onChange,
          presets: [
            { label: "2mm", value: 2 },
            { label: "20mm", value: 20 },
          ],
          "data-test-scrub": "thickness",
        }),
      );
    });
    cleanups.push(async () => {
      await act(async () => root.unmount());
      container.remove();
    });

    const bar = container.querySelector(".scrub-bar") as HTMLElement;
    expect(bar).not.toBeNull();

    // Pointer drag +40px => +10 steps (+10) => 20
    await act(async () => {
      bar.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 100, pointerId: 1 }));
      bar.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 140, pointerId: 1 }));
      bar.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 140, pointerId: 1 }));
    });
    expect(onChange).toHaveBeenCalledWith(20);

    // Huge drag clamps at max 50
    await act(async () => {
      bar.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 100, pointerId: 2 }));
      bar.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, altKey: true, clientX: 500, pointerId: 2 }));
      bar.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, altKey: true, clientX: 500, pointerId: 2 }));
    });
    expect(onChange).toHaveBeenLastCalledWith(50);

    // Preset chip click sets exact value
    const presetBtn = container.querySelectorAll(".scrub-preset-btn")[0] as HTMLButtonElement;
    await act(async () => {
      presetBtn.click();
    });
    expect(onChange).toHaveBeenLastCalledWith(2);
  });

  it("wraps each change in its gesture, and changes nothing when that does not start", async () => {
    const calls: string[] = [];
    let lets = true;
    const gesture = {
      start: () => {
        calls.push("start");
        return lets;
      },
      end: (completed: boolean) => calls.push(completed ? "end" : "cut short"),
    };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const onChange = (v: number) => calls.push(String(v));
    await act(async () =>
      root.render(
        createElement(ScrubInput, { value: 10, step: 1, onChange, gesture, presets: [{ label: "2mm", value: 2 }] }),
      ),
    );
    cleanups.push(() => container.remove());
    const bar = container.querySelector(".scrub-bar") as HTMLElement;
    const pointer = (type: string, clientX: number) =>
      act(async () => {
        bar.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX, pointerId: 1 }));
      });
    const said = () => calls.splice(0).join(" ");

    await act(async () => (container.querySelector(".scrub-preset-btn") as HTMLButtonElement).click());
    expect(said()).toBe("start 2 end");

    await pointer("pointerdown", 100);
    await pointer("pointermove", 101); // Not a drag yet.
    await pointer("pointermove", 103);
    expect(said()).toBe("start 11");
    await pointer("pointermove", 108);
    await pointer("pointercancel", 0);
    expect(said()).toBe("12 cut short");

    lets = false;
    await pointer("pointerdown", 100);
    await pointer("pointermove", 120);
    await pointer("pointermove", 140);
    await pointer("pointerup", 140);
    await act(async () => (container.querySelector(".scrub-preset-btn") as HTMLButtonElement).click());
    expect(said()).toBe("start start");

    lets = true;
    await pointer("pointerdown", 100);
    await pointer("pointermove", 120);
    await act(async () => root.unmount());
    expect(said()).toBe("start 15 cut short");
  });

  it("converts mm <-> inches seamlessly in LengthInput while keeping native input accessible", async () => {
    const onMm = vi.fn();
    const container = document.createElement("div");
    document.body.appendChild(container);
    let root: Root;

    await act(async () => {
      root = createRoot(container);
      root.render(
        createElement(LengthInput, {
          mm: 25.4,
          unit: "in",
          onMm,
          "data-test-length": "pos-x",
        }),
      );
    });
    cleanups.push(async () => {
      await act(async () => root.unmount());
      container.remove();
    });

    const input = container.querySelector('input[data-test-length="pos-x"]') as HTMLInputElement;
    expect(input).not.toBeNull();
    expect(Number(input.value)).toBeCloseTo(1, 5);

    // Direct native input change converts inches back to mm
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "2");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(onMm).toHaveBeenCalledWith(50.8);
  });
});
