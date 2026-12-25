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

/** What the pointer holds. */
class Hand {
  held: Drag | null = null;

  /** Goes where the pointer goes that it was given. */
  follow(sample: PointerSample): "consume" {
    if (sample.phase === "up") {
      this.#letGo()?.drop(sample);
    } else if (sample.phase === "cancel") {
      this.#letGo()?.cancel();
    } else {
      this.held?.move(sample);
    }
    return "consume";
  }

  readonly drawBack = (): void => this.#letGo()?.cancel();

  #letGo(): Drag | null {
    const drag = this.held;
    this.held = null;
    return drag;
  }
}

const isPress = ({ phase, button, isExtraFinger }: PointerSample) => phase === "down" && button === 0 && !isExtraFinger;

/** `grab` says what a press takes hold of; with `null`, the press is for others. */
export function dragInput(grab: (press: PointerSample) => Drag | null): ToolInput {
  const hand = new Hand();
  return {
    onPointer: (sample, { isCaptured }) => {
      if (isCaptured) {
        return hand.follow(sample);
      }
      if (!isPress(sample)) {
        return "pass";
      }
      hand.held = grab(sample);
      return hand.held === null ? "pass" : "capture";
    },
    onCaptureLost: hand.drawBack,
  };
}

/** A press that the engine is asked about. */
interface Press {
  /** The last that was heard of its pointer. */
  sample: PointerSample;
  isAnswered: boolean;
}

/**
 * The same where only the engine knows what a press met: `find` asks it, and
 * hands on the answer, `null` for nothing. A press counts however long that
 * takes: the drag goes to where the pointer is by then, or was let go. The view
 * holds still meanwhile, and with nothing to drag the camera makes up for it;
 * `meanwhile` hears where the pointer goes, for a tool that would ask about that too.
 */
export function lateDragInput<T>(
  find: (press: PointerSample, answer: (what: T | null) => void) => void,
  grab: (what: T, press: PointerSample) => Drag | null,
  meanwhile: (sample: PointerSample) => void = () => {},
): ToolInput {
  const hand = new Hand();
  let last: Press | null = null;
  return {
    onPointer: (sample, ctx) => {
      if (ctx.isCaptured) {
        return hand.follow(sample);
      }
      if (isPress(sample)) {
        const press: Press = { sample, isAnswered: false };
        last = press;
        find(sample, (what) => {
          press.isAnswered = true;
          const now = press.sample;
          if (what === null || now.phase === "cancel") {
            return;
          }
          if (now.phase === "up") {
            grab(what, sample)?.drop(now);
            return;
          }
          // Not when a second finger or another press has come meanwhile.
          if (last !== press || !ctx.claimCapture()) {
            return;
          }
          try {
            hand.held = grab(what, sample);
          } finally {
            if (hand.held === null) {
              ctx.releaseCapture();
            }
          }
          if (now !== sample) {
            hand.held?.move(now);
          }
        });
        return "pass";
      }
      if (last === null || last.sample.pointerId !== sample.pointerId || sample.phase === "leave") {
        return "pass";
      }
      last.sample = sample;
      // Moving with nothing pressed: it was let go of while the tool was off.
      if (sample.phase !== "move" || sample.buttons === 0) {
        last = null;
        return "pass";
      }
      if (last.isAnswered) {
        return "pass";
      }
      meanwhile(sample);
      return "consume";
    },
    onCaptureLost: hand.drawBack,
  };
}
