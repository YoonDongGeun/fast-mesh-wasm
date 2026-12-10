// Press-and-hold sculpt stroke scheduler, dab interpolation, undo step coalescing, and pass ordering.
import type { RepairOp } from "fast-mesh-wasm";
import { dabOperation, type SculptBrush } from "./sculpt-brush";
import { DAB_SHARE, dabSpacing, TELEPORT_RADII } from "./sculpt-math";

/** The scene's step nesting, where it has one (the sync scene; the Worker applies one step per dab). */
export interface StrokeSteps {
  beginStep?: () => void;
  endStep?: () => void;
  cancelStep?: () => void;
}

/**
 * One press-and-hold stroke: dabs through `apply`, coalescing to one undo
 * step where the scene nests steps. Lazy: no step opens until the first dab
 * lands, and a stroke whose dabs all failed cancels its step instead.
 *
 * The dabs lie every spacing along the pointer's path, whatever its event rate
 * and however long a dab takes: those that come due while one is in flight
 * wait, and go together when it lands, so a slow scene lags but leaves no gaps.
 */
export class SculptStroke {
  readonly #brush: () => SculptBrush;
  readonly #steps: StrokeSteps;
  readonly #apply: (ops: readonly RepairOp[]) => Promise<unknown>;
  readonly #blocked: (at: readonly [number, number, number], radius: number) => boolean;
  #last: [number, number, number] | null = null;
  #lastTangent: [number, number, number] | undefined = undefined;
  #min: [number, number, number] | null = null;
  #max: [number, number, number] | null = null;
  #queue: RepairOp[] = [];
  #latest: (() => Promise<unknown>) | null = null;
  #inFlight = 0;
  /** A pass is out: nothing else goes until it settles. */
  #passing = false;
  /** What came due behind a pass, in order; a `true` entry is a pass itself. */
  #held: { run: () => Promise<unknown>; pass: boolean }[] = [];
  #begun = false;
  #landed = false;
  #ended = false;
  #closed = false;
  #dabs = 0;
  #close!: () => void;
  /** Resolves once the stroke is ended and its step closed. */
  readonly done: Promise<void>;

  /**
   * `brush` is read live, per dab: pass a getter and the brush inputs stay
   * adjustable mid-stroke (a plain brush is read as-is). `apply` gets the dabs
   * that came due, in order, one or more at a time. A dab `blocked` says no
   * to (the mask) is left out, and the path goes on past it.
   */
  constructor(
    brush: SculptBrush | (() => SculptBrush),
    steps: StrokeSteps,
    apply: (ops: readonly RepairOp[]) => Promise<unknown>,
    blocked: (at: readonly [number, number, number], radius: number) => boolean = () => false,
  ) {
    this.#brush = typeof brush === "function" ? brush : () => brush;
    this.#steps = steps;
    this.#apply = apply;
    this.#blocked = blocked;
    this.done = new Promise<void>((resolve) => {
      this.#close = resolve;
    });
  }

  /** Dabs attempted so far. */
  get dabs(): number {
    return this.#dabs;
  }

  /**
   * Moves the stroke to `center` (local coordinates), laying a dab every
   * spacing from the last one: `skipped` when it is under a spacing away,
   * `ended` once the stroke closed. With `force` (the hold-still buildup,
   * which goes by time and not by distance) one dab lands right there with
   * `share` of the strength, or `busy` while one is in flight. Past `TELEPORT_RADII` radii it starts over
   * at `center`, as after `lift`.
   */
  dab(center: readonly [number, number, number], force = false, share = 1): "stamped" | "skipped" | "busy" | "ended" {
    if (this.#ended) {
      return "ended";
    }
    const brush = this.#brush();
    const at: [number, number, number] = [center[0], center[1], center[2]];
    if (force || this.#last === null) {
      if (force && this.#inFlight > 0) {
        return "busy";
      }
      this.#stamp(brush, at, force ? share : DAB_SHARE, force ? this.#lastTangent : undefined);
      this.#sendIfIdle();
      return "stamped";
    }
    const spacing = dabSpacing(brush.radius);
    const dx = at[0] - this.#last[0];
    const dy = at[1] - this.#last[1];
    const dz = at[2] - this.#last[2];
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist < spacing) {
      return "skipped";
    }
    if (dist > TELEPORT_RADII * brush.radius) {
      this.#lastTangent = undefined;
      this.#stamp(brush, at, DAB_SHARE);
      this.#sendIfIdle();
      return "stamped";
    }
    const [x, y, z] = this.#last;
    const tangent: [number, number, number] = [dx / dist, dy / dist, dz / dist];
    this.#lastTangent = tangent;
    const steps = Math.floor(dist / spacing);
    for (let k = 1; k <= steps; k++) {
      const u = (k * spacing) / dist;
      this.#stamp(brush, [x + dx * u, y + dy * u, z + dz * u], DAB_SHARE, tangent);
    }
    this.#sendIfIdle();
    return "stamped";
  }

  /** The pointer left the surface: the next `dab` starts over where it lands. */
  lift(): void {
    this.#last = null;
    this.#lastTangent = undefined;
  }

  /**
   * Writes a new displacement of a stroke that holds its own state (a grab):
   * `edit` runs once nothing is in flight, and a newer `move` replaces one that
   * has not started. `at` is where the brush is now, for `bounds`.
   */
  move(edit: () => Promise<unknown>, at: readonly [number, number, number]): "stamped" | "ended" {
    if (this.#ended) {
      return "ended";
    }
    this.#open();
    this.#dabs++;
    this.#cover(at);
    this.#latest = edit;
    this.#sendIfIdle();
    return "stamped";
  }

  #sendIfIdle(): void {
    if (this.#inFlight === 0) {
      this.flush();
    }
  }

  #open(): void {
    if (!this.#begun) {
      this.#begun = true;
      this.#steps.beginStep?.();
    }
  }

  #cover(at: readonly [number, number, number]): void {
    if (this.#min === null || this.#max === null) {
      this.#min = [at[0], at[1], at[2]];
      this.#max = [at[0], at[1], at[2]];
    } else {
      for (let k = 0; k < 3; k++) {
        this.#min[k] = Math.min(this.#min[k], at[k]);
        this.#max[k] = Math.max(this.#max[k], at[k]);
      }
    }
  }

  #stamp(
    brush: SculptBrush,
    at: [number, number, number],
    share: number,
    tangent?: readonly [number, number, number],
  ): void {
    this.#last = at;
    if (this.#blocked(at, brush.radius)) {
      return;
    }
    this.#open();
    this.#dabs++;
    this.#cover(at);
    this.#queue.push(dabOperation(brush, at, share, tangent));
  }

  /**
   * Runs `work` in order with the stroke's own edits, after what is due and
   * before what comes due next (a remesh): the stroke does not close, and sends
   * nothing more, until it settles. A failure is the caller's to swallow.
   */
  pass(work: () => Promise<unknown>): Promise<void> {
    return new Promise<void>((resolve) => {
      const run = () => {
        const running = work();
        void running.then(
          () => resolve(),
          () => resolve(),
        );
        return running;
      };
      if (this.#passing) {
        this.#hold();
        this.#held.push({ run, pass: true });
        return;
      }
      this.flush();
      this.#startPass(run);
    });
  }

  #startPass(run: () => Promise<unknown>): void {
    this.#passing = true;
    this.#send(run, true);
  }

  /** Moves what is due behind the pass that is out. */
  #hold(): void {
    if (this.#queue.length > 0) {
      const ops = this.#queue;
      this.#queue = [];
      this.#held.push({ run: () => this.#apply(ops), pass: false });
    }
    if (this.#latest !== null) {
      this.#held.push({ run: this.#latest, pass: false });
      this.#latest = null;
    }
  }

  /** After a pass: what waited behind it, up to the next pass. */
  #release(): void {
    while (!this.#passing && this.#held.length > 0) {
      const next = this.#held.shift();
      if (next?.pass === true) {
        this.#startPass(next.run);
      } else if (next !== undefined) {
        this.#send(next.run);
      }
    }
  }

  /**
   * Sends what is due now, even with a dab still in flight: for a caller about
   * to send something else that has to land after it (a remesh). On its own
   * the stroke sends the next batch when the last one lands. A pass that is out
   * holds it: what is due goes when the pass settles.
   */
  flush(): void {
    if (this.#passing) {
      return;
    }
    if (this.#queue.length > 0) {
      const ops = this.#queue;
      this.#queue = [];
      this.#send(() => this.#apply(ops));
    }
    if (this.#latest !== null) {
      const edit = this.#latest;
      this.#latest = null;
      this.#send(edit);
    }
  }

  #send(run: () => Promise<unknown>, pass = false): void {
    this.#inFlight++;
    let settled: Promise<void>;
    try {
      settled = Promise.resolve(run()).then(
        () => {
          if (!pass) {
            this.#landed = true;
          }
        },
        () => {
          // A dab rejected (the mesh was removed meanwhile): the stroke
          // keeps its step, and cancels it when nothing landed.
        },
      );
    } catch {
      // The applier threw outright: a failed dab, like a rejection.
      settled = Promise.resolve();
    }
    void settled.finally(() => {
      this.#inFlight--;
      if (pass) {
        this.#passing = false;
        this.#release();
      }
      if (this.#inFlight === 0) {
        this.flush();
      }
      if (this.#inFlight === 0 && this.#ended && !this.#passing && this.#held.length === 0) {
        this.#finish();
      }
    });
  }

  /**
   * The stamped dabs' bounding sphere, grown by twice the brush radius: the
   * region a stroke-end remesh should even out. The extra margin covers
   * hold-buildup growth past the dab centers (a spike outgrows its ball).
   * `null` before the first dab.
   */
  bounds(): { center: [number, number, number]; radius: number } | null {
    if (this.#min === null || this.#max === null) {
      return null;
    }
    const center: [number, number, number] = [
      (this.#min[0] + this.#max[0]) / 2,
      (this.#min[1] + this.#max[1]) / 2,
      (this.#min[2] + this.#max[2]) / 2,
    ];
    const dx = this.#max[0] - this.#min[0];
    const dy = this.#max[1] - this.#min[1];
    const dz = this.#max[2] - this.#min[2];
    const grown = Math.sqrt(dx * dx + dy * dy + dz * dz) / 2 + 2 * this.#brush().radius;
    return { center, radius: grown };
  }

  /** Closes the stroke: its step ends (or cancels, when nothing landed), once what it sent settles. */
  end(): void {
    if (this.#ended) {
      return;
    }
    this.#ended = true;
    this.flush();
    if (this.#inFlight === 0) {
      this.#finish();
    }
  }

  #finish(): void {
    if (this.#closed) {
      return;
    }
    this.#closed = true;
    if (this.#begun) {
      if (this.#landed) {
        this.#steps.endStep?.();
      } else {
        this.#steps.cancelStep?.();
      }
    }
    this.#close();
  }
}
