// The input of a tool that is pressed and dragged: what a press takes hold of
// follows the pointer until it is let go.
import type { PointerSample, ToolInput } from "fast-mesh-wasm/editor";

/** What a press took hold of. Either `drop` or `cancel` is its end. */
export interface Drag {
  move(sample: PointerSample): void;
  /** The pointer let go of it. */
  drop(sample: PointerSample): void;
  /** It was called off: by a second finger, or because the tool was left. */
  cancel(): void;
}

/** `grab` says what a press takes hold of; with `null`, the press is for others. */
export function dragInput(grab: (press: PointerSample) => Drag | null): ToolInput {
  let held: Drag | null = null;
  const letGo = (): Drag | null => {
    const drag = held;
    held = null;
    return drag;
  };
  return {
    onPointer: (sample, { isCaptured }) => {
      if (isCaptured) {
        if (sample.phase === "up") {
          letGo()?.drop(sample);
        } else if (sample.phase === "cancel") {
          letGo()?.cancel();
        } else {
          held?.move(sample);
        }
        return "consume";
      }
      if (sample.phase !== "down" || sample.button !== 0 || sample.isExtraFinger) {
        return "pass";
      }
      held = grab(sample);
      return held === null ? "pass" : "capture";
    },
    onCaptureLost: () => letGo()?.cancel(),
  };
}
