// A typed & scrubbable length: holds millimetres, shows and takes the display unit.
import type { InputHTMLAttributes } from "react";
import { fromDisplayLength, lengthInputValue, toDisplayLength, type LengthUnit } from "../ux/units";
import { type ScrubGesture, ScrubInput, type ScrubPreset } from "./ScrubInput";

export function LengthInput(
  props: {
    mm: number;
    unit: LengthUnit;
    onMm: (mm: number) => void;
    gesture?: ScrubGesture;
    label?: string;
    accent?: string;
    presetsMm?: readonly ScrubPreset[];
    min?: number;
    max?: number;
    step?: number;
    [dataAttr: `data-${string}`]: unknown;
  } & Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "onChange" | "min" | "max" | "step">,
) {
  const { mm, unit, onMm, label, accent, presetsMm, min, max, step, ...rest } = props;
  const displayVal = lengthInputValue(mm, unit);
  const displayMin = min !== undefined ? toDisplayLength(min, unit) : undefined;
  const displayMax = max !== undefined ? toDisplayLength(max, unit) : undefined;
  const displayStep = step !== undefined ? toDisplayLength(step, unit) : unit === "in" ? 0.05 : 0.5;
  const presets = presetsMm?.map((p) => ({
    label: p.label,
    value: lengthInputValue(p.value, unit),
  }));

  return (
    <ScrubInput
      {...rest}
      label={label}
      accent={accent}
      value={displayVal}
      min={displayMin}
      max={displayMax}
      step={displayStep}
      unit={unit}
      presets={presets}
      onChange={(v) => onMm(fromDisplayLength(v, unit))}
    />
  );
}
