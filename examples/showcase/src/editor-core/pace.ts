// A pace for what follows the pointer, which moves more often than the engine
// can be asked about it.

/** What is done for one place of the pointer. */
export type Step = () => void | Promise<unknown>;

/**
 * Takes one step at a time, and the next no sooner than `period` ms after it
 * began the last. Where more were asked for meanwhile, only the latest counts.
 */
export class Pace {
  #next: Step | null = null;
  #begun = -Infinity;
  #isBusy = false;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly period: number) {}

  take(step: Step): void {
    this.#next = step;
    this.#go();
  }

  #go(): void {
    if (this.#next === null || this.#isBusy) {
      return;
    }
    const wait = this.#begun + this.period - performance.now();
    if (wait > 0) {
      this.#timer ??= setTimeout(() => {
        this.#timer = undefined;
        this.#go();
      }, wait);
      return;
    }
    const step = this.#next;
    this.#next = null;
    this.#isBusy = true;
    const goOn = () => {
      this.#isBusy = false;
      this.#go();
    };
    // One that fails is over: the next goes by what is there then.
    (async () => step())().then(goOn, goOn);
    // From when that has done what it does at once: a step that takes the page
    // longer than a period leaves it time to breathe, instead of piling up.
    this.#begun = performance.now();
  }
}
