// Press-and-hold sculpt stroke scheduler: dab interpolation, and the order of what goes to the engine.
import type { RepairOp } from "fast-mesh-wasm";
import { dabOperation, type SculptBrush } from "./sculpt-brush";
import { DAB_SHARE, dabSpacing, TELEPORT_RADII } from "./sculpt-math";

/** What a stroke may be given besides its brush and the engine. */
export interface StrokeOptions {
  /** Says no to a dab (the mask): it is left out, and the path goes on past it. */
  blocked?: (at: readonly [number, number, number], radius: number) => boolean;
  /** Once aborted the stroke asks nothing more of the engine; what was due counts as failed. */
  signal?: AbortSignal;
}

/**
 * One press-and-hold stroke: dabs through `apply`, in order. It knows nothing
 * of the history: the edit it belongs to commits with `done`.
 *
 * The dabs lie every spacing along the pointer's path, whatever its event rate
 * and however long a dab takes: those that come due while one is in flight
 * wait, and go together when it lands, so a slow scene lags but leaves no gaps.
 */
export class SculptStroke {
  readonly #brush: () => SculptBrush;
  readonly #apply: (ops: readonly RepairOp[]) => Promise<unknown>;
  readonly #blocked: (at: readonly [number, number, number], radius: number) => boolean;
  readonly #signal: AbortSignal | undefined;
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
  #landed = false;
  #ended = false;
  #dabs = 0;
  #settle!: { resolve(): void; reject(reason: Error): void };
  /**
   * Ends once the stroke is ended and all it sent has settled. Rejects when
   * nothing of it landed: no dab and no move, or all of them failed.
   */
  readonly done: Promise<void>;

  /**
   * `brush` is read live, per dab: pass a getter and the brush inputs stay
   * adjustable mid-stroke (a plain brush is read as-is). `apply` gets the dabs
   * that came due, in order, one or more at a time.
   */
  constructor(
    brush: SculptBrush | (() => SculptBrush),
    apply: (ops: readonly RepairOp[]) => Promise<unknown>,
    { blocked = () => false, signal }: StrokeOptions = {},
  ) {
    this.#brush = typeof brush === "function" ? brush : () => brush;
    this.#apply = apply;
    this.#blocked = blocked;
    this.#signal = signal;
    this.done = new Promise<void>((resolve, reject) => {
      this.#settle = { resolve, reject };
    });
    // Not everyone who draws asks how it went.
    this.done.catch(() => {});
  }

  /** Dabs attempted so far. */
  get dabs(): number {
    return this.#dabs;
  }

  /** Whether a dab or a move has landed yet. */
  get landed(): boolean {
    return this.#landed;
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
    this.#dabs++;
    this.#cover(at);
    this.#queue.push(dabOperation(brush, at, share, tangent));
  }

  /**
   * Runs `work` in order with the stroke's own edits, after what is due and
   * before what comes due next (a remesh): the stroke does not end, and sends
   * nothing more, until it settles. A failure is the caller's to swallow.
   */
  pass(work: () => Promise<unknown>): Promise<void> {
    return new Promise<void>((resolve) => {
      const run = () => {
        const running = this.#ask(work);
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
      this.#held.push({ run: () => this.#ask(() => this.#apply(ops)), pass: false });
    }
    if (this.#latest !== null) {
      const edit = this.#latest;
      this.#held.push({ run: () => this.#ask(edit), pass: false });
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
      this.#send(() => this.#ask(() => this.#apply(ops)));
    }
    if (this.#latest !== null) {
      const edit = this.#latest;
      this.#latest = null;
      this.#send(() => this.#ask(edit));
    }
  }

  #ask(work: () => Promise<unknown>): Promise<unknown> {
    return this.#signal?.aborted === true ? Promise.reject(new Error("the stroke was called off")) : work();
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
          // A dab rejected (the mesh was removed meanwhile): what landed before it stays.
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

  /** Ends the stroke: what is due still goes, and `done` ends once all of it has settled. */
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
    if (this.#landed) {
      this.#settle.resolve();
    } else {
      this.#settle.reject(new Error("nothing of the stroke landed"));
    }
  }
}
