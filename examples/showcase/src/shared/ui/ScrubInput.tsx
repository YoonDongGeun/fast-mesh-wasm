// A Blender-style scrubbable numeric control:
// - Drag horizontally anywhere on the bar to adjust smoothly (Shift = 0.1x precision, Alt = 10x fast).
// - Click without dragging to type an exact number inline. It applies at each key; with a `gesture`,
//   once, by Enter or leaving the field, and Esc leaves the number as it was.
// - Keeps a native <input type="number"> synced in the DOM so keyboard accessibility, data-* selectors,
//   and existing component tests firing change/input events work seamlessly.
import { type InputHTMLAttributes, type PointerEvent, useEffect, useRef, useState } from "react";

export interface ScrubPreset {
  label: string;
  value: number;
}

/** For a number whose every change can be undone: what is done to it in one go is one change. */
export interface ScrubGesture {
  /** Called before the first `onChange` of a drag, a typed number or a preset. Nothing changes when it returns `false`. */
  start(): boolean;
  /** Called after the last one; with `false` when the drag was cut short (the pointer taken away, the field removed). */
  end(completed: boolean): void;
}

export interface ScrubInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "onChange" | "min" | "max" | "step"> {
  label?: string;
  value: number;
  onChange: (value: number) => void;
  gesture?: ScrubGesture;
  min?: number;
  max?: number;
  step?: number;
  /** Horizontal pixels of drag per `step` (default 4). */
  sensitivity?: number;
  unit?: string;
  precision?: number;
  presets?: readonly ScrubPreset[];
  /** Accent color dot or bar indicator (e.g., "#ef4444" for X axis). */
  accent?: string;
  [dataAttr: `data-${string}`]: unknown;
}

function clamp(v: number, min?: number, max?: number): number {
  let out = v;
  if (min !== undefined && Number.isFinite(min)) out = Math.max(min, out);
  if (max !== undefined && Number.isFinite(max)) out = Math.min(max, out);
  return out;
}

function roundToPrecision(v: number, step: number, precision?: number): number {
  const digits =
    precision !== undefined
      ? precision
      : step >= 1
        ? 0
        : Math.min(6, Math.max(1, Math.ceil(-Math.log10(step))));
  const factor = 10 ** digits;
  const rounded = Math.round(v * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function formatReadout(v: number, step: number, precision?: number): string {
  if (!Number.isFinite(v)) return "0";
  const digits =
    precision !== undefined
      ? precision
      : step >= 1
        ? 2
        : Math.min(4, Math.max(1, Math.ceil(-Math.log10(step))));
  const r = roundToPrecision(v, step, digits);
  return Number.isInteger(r) ? String(r) : r.toFixed(Math.min(digits, 3)).replace(/\.?0+$/, "");
}

export function ScrubInput(props: ScrubInputProps) {
  const {
    label,
    value,
    onChange,
    gesture,
    min,
    max,
    step = 0.5,
    sensitivity = 4,
    unit,
    precision,
    disabled = false,
    presets,
    accent,
    className,
    onKeyDown,
    onBlur,
    ...rest
  } = props;

  const inputRef = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<string>(String(value));
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{
    /** Whose drag it is: another finger on the bar does nothing. */
    pointerId: number;
    startX: number;
    startValue: number;
    moved: boolean;
    lastValue: number;
  } | null>(null);
  /** The gesture that was let start, until its `end`. */
  const inHand = useRef<ScrubGesture | null>(null);
  /** A text was typed that has yet to be applied (with a `gesture`). */
  const typed = useRef(false);

  /** The value as a text to type in. */
  const shown = String(roundToPrecision(value, step, precision ?? 4));
  useEffect(() => {
    if (!editing) {
      setDraft(shown);
    }
  }, [shown, editing]);

  const start = (): boolean => {
    if (gesture === undefined) {
      return true;
    }
    if (!gesture.start()) {
      return false;
    }
    inHand.current = gesture;
    return true;
  };
  const end = (completed: boolean) => {
    const g = inHand.current;
    inHand.current = null;
    g?.end(completed);
  };
  useEffect(
    () => () => {
      inHand.current?.end(false);
      inHand.current = null;
    },
    [],
  );
  const set = (next: number) => {
    if (start()) {
      onChange(clamp(next, min, max));
      end(true);
    }
  };

  const finiteBounds = min !== undefined && max !== undefined && Number.isFinite(min) && Number.isFinite(max) && max > min;
  const fillPct = finiteBounds ? Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100)) : null;

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled || editing || e.button !== 0 || dragRef.current !== null) return;
    if ((e.target as HTMLElement).closest(".scrub-preset-btn")) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startValue: value,
      moved: false,
      lastValue: value,
    };
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag?.pointerId !== e.pointerId || disabled) return;
    const dx = e.clientX - drag.startX;
    if (!drag.moved && Math.abs(dx) < 3) return;
    if (!drag.moved) {
      drag.moved = true;
      setDragging(true);
    }
    const mult = e.shiftKey ? 0.1 : e.altKey ? 10 : 1;
    const effectiveStep = step * mult;
    const delta = (dx / Math.max(1, sensitivity)) * effectiveStep;
    const next = roundToPrecision(clamp(drag.startValue + delta, min, max), effectiveStep, precision);
    if (next === drag.lastValue) return;
    if (inHand.current === null && !start()) {
      dragRef.current = null; // The rest of the drag is ignored.
      setDragging(false);
      return;
    }
    drag.lastValue = next;
    onChange(next);
  };

  const handlePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag?.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (drag.moved) {
      setDragging(false);
      end(true);
    } else if (!disabled) {
      setEditing(true);
      setDraft(shown);
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    }
  };

  const commitDraft = () => {
    const parsed = Number(draft);
    if (gesture === undefined) {
      if (Number.isFinite(parsed)) {
        onChange(clamp(parsed, min, max));
      }
    } else if (typed.current && draft !== "" && draft !== shown && Number.isFinite(parsed)) {
      set(parsed);
    }
    typed.current = false;
    setEditing(false);
  };

  return (
    <div className={`scrub-wrap${className ? ` ${className}` : ""}${disabled ? " is-disabled" : ""}`}>
      <div
        className={`scrub-bar${dragging ? " is-dragging" : ""}${editing ? " is-editing" : ""}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={(e) => {
          if (dragRef.current?.pointerId !== e.pointerId) return;
          dragRef.current = null;
          setDragging(false);
          end(false);
        }}
        title={disabled ? undefined : "Drag left/right to adjust (Shift: fine, Alt: fast) · Click to type"}
      >
        {fillPct !== null ? (
          <span className="scrub-fill" style={{ width: `${fillPct}%` }} aria-hidden="true" />
        ) : null}
        {label !== undefined ? (
          <span className="scrub-label">
            {accent ? <span className="scrub-dot" style={{ background: accent }} aria-hidden="true" /> : null}
            {label}
          </span>
        ) : null}
        <span className="scrub-value" aria-hidden={editing}>
          {formatReadout(value, step, precision)}
          {unit ? <span className="scrub-unit">{unit}</span> : null}
        </span>
        <input
          ref={inputRef}
          type="number"
          className="scrub-native-input"
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          value={editing ? draft : value}
          onChange={(e) => {
            const raw = e.currentTarget.value;
            setDraft(raw);
            const num = Number(raw);
            if (gesture !== undefined) {
              typed.current = true;
              setEditing(true);
            } else if (raw !== "" && Number.isFinite(num)) {
              onChange(clamp(num, min, max));
            }
          }}
          onFocus={() => setEditing(true)}
          onBlur={(e) => {
            commitDraft();
            onBlur?.(e);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              commitDraft();
              e.currentTarget.blur();
            } else if (e.key === "Escape") {
              e.stopPropagation();
              typed.current = false;
              setEditing(false);
              setDraft(shown);
              e.currentTarget.blur();
            }
            onKeyDown?.(e);
          }}
          {...rest}
        />
      </div>
      {presets && presets.length > 0 ? (
        <div className="scrub-presets" role="group" aria-label={label ? `${label} presets` : "Presets"}>
          {presets.map((p) => (
            <button
              key={p.label}
              type="button"
              className="scrub-preset-btn"
              disabled={disabled}
              aria-pressed={Math.abs(value - p.value) < 1e-4}
              onClick={() => set(p.value)}
            >
              {p.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
