// The number fields of the deform panel. Every number that is typed counts,
// within its limits; what is none yet, such as "-", is only in the field.
import { useState } from "react";
import type { Vec3Tuple } from "../ux/ffd-lattice";

interface Limits {
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly whole?: boolean;
}

export interface NumberFieldProps extends Limits {
  readonly label: string;
  /** What it is called where the label alone does not say enough. */
  readonly name: string;
  readonly value: number;
  readonly disabled?: boolean;
  readonly onChange: (value: number) => void;
}

export function NumberField(props: NumberFieldProps) {
  const { label, name, value, disabled, onChange, min = -Infinity, max = Infinity, whole = false } = props;
  const [typed, setTyped] = useState<string | null>(null);
  const take = (text: string) => {
    setTyped(text);
    const number = text.trim() === "" ? NaN : Number(text);
    if (Number.isFinite(number)) {
      onChange(Math.min(max, Math.max(min, whole ? Math.trunc(number) : number)));
    }
  };
  return (
    <label className="field">
      <span>{label}</span>
      <input
        aria-label={name}
        type="number"
        min={props.min}
        max={props.max}
        step={props.step}
        disabled={disabled}
        value={typed ?? value}
        onChange={(e) => take(e.target.value)}
        onBlur={() => setTyped(null)}
      />
    </label>
  );
}

export interface VectorFieldProps extends Limits {
  readonly labels: readonly [string, string, string];
  /** Without the axis. */
  readonly name: string;
  readonly value: Readonly<Vec3Tuple>;
  readonly onChange: (value: Vec3Tuple) => void;
}

/** One field for each axis. */
export function VectorField({ labels, name, value, onChange, ...limits }: VectorFieldProps) {
  return (["X", "Y", "Z"] as const).map((axis, k) => (
    <NumberField
      key={axis}
      label={labels[k]}
      name={`${name} ${axis}`}
      value={value[k]}
      onChange={(number) => {
        const next: Vec3Tuple = [...value];
        next[k] = number;
        onChange(next);
      }}
      {...limits}
    />
  ));
}
