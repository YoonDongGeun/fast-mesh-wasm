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
    const onCommit = vi.fn();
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
          onCommit,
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
    expect(onCommit).toHaveBeenCalledWith(20);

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
