// @vitest-environment jsdom
// The number fields of the deform panel (#193): every number counts as it is
// typed, within the field's limits, and what is no number yet changes nothing.
// What the panel's buttons do is in `deform.test.tsx`.
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NumberField, type NumberFieldProps, VectorField } from "../src/features/sculpt/ui/DeformFields";
import type { Vec3Tuple } from "../src/features/sculpt/ux/ffd-lattice";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;

beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const field = (name: string) => host.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;

function type(name: string, text: string): void {
  const input = field(name);
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const leave = (name: string) =>
  act(() => void field(name).dispatchEvent(new FocusEvent("focusout", { bubbles: true })));

describe("a number field", () => {
  let value: number;

  function show(limits: Partial<NumberFieldProps>, start: number): void {
    function Field() {
      const [now, set] = useState(start);
      value = now;
      return <NumberField label="N" name="n" {...limits} value={now} onChange={set} />;
    }
    act(() => root.render(<Field />));
  }

  it("takes a number key by key, and shows what was typed until it is left", () => {
    show({ min: 2, max: 16, whole: true }, 3);
    type("n", "1");
    expect([value, field("n").value]).toEqual([2, "1"]);
    type("n", "12");
    expect([value, field("n").value]).toEqual([12, "12"]);
    type("n", "99");
    expect(value).toBe(16);
    leave("n");
    expect(field("n").value).toBe("16");
    type("n", "3.7");
    leave("n");
    expect([value, field("n").value]).toEqual([3, "3"]);
  });

  it("is what it was while there is no number in it", () => {
    show({}, 0.25);
    type("n", "");
    expect([value, field("n").value]).toEqual([0.25, ""]);
    type("n", "-0.5");
    expect(value).toBe(-0.5);
    type("n", "");
    leave("n");
    expect([value, field("n").value]).toEqual([-0.5, "-0.5"]);
  });
});

it("a vector has a field for each axis, and changes one at a time", () => {
  const changes: Vec3Tuple[] = [];
  const labels = ["Min X", "Min Y", "Min Z"] as const;
  const onChange = (value: Vec3Tuple) => void changes.push(value);
  act(() => root.render(<VectorField labels={labels} name="Box min" value={[1, 2, 3]} onChange={onChange} />));
  expect([...host.querySelectorAll("label")].map((l) => l.textContent)).toEqual([...labels]);
  type("Box min Y", "5");
  type("Box min Z", "0");
  expect(changes).toEqual([
    [1, 5, 3],
    [1, 2, 0],
  ]);
});
