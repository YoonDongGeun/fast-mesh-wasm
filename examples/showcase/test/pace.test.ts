// What follows the pointer goes to the engine at a pace: one question at a time,
// none sooner than a period after the last, and only for the last place asked for.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Pace } from "../src/editor-core/pace";

let pace: Pace;
let log: string[];
let start: number;

beforeEach(() => {
  vi.useFakeTimers();
  // The page has been open for a while.
  vi.advanceTimersByTime(1000);
  start = performance.now();
  pace = new Pace(16);
  log = [];
});

afterEach(() => {
  vi.useRealTimers();
});

const note = (what: string) => log.push(`${performance.now() - start} ${what}`);
const step = (what: string) => () => void note(what);

describe("a pace of 16 ms", () => {
  it("takes the first step at once, and then the last one asked for in each period", async () => {
    pace.take(step("a"));
    expect(log).toEqual(["0 a"]);
    pace.take(step("b"));
    await vi.advanceTimersByTimeAsync(10);
    pace.take(step("c"));
    await vi.advanceTimersByTimeAsync(5);
    expect(log).toEqual(["0 a"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(log).toEqual(["0 a", "16 c"]);
    await vi.advanceTimersByTimeAsync(100);
    expect(log).toHaveLength(2);
    pace.take(step("d"));
    expect(log).toEqual(["0 a", "16 c", "116 d"]);
  });

  it("waits for a step that takes longer, and goes on as soon as it is done", async () => {
    let done!: () => void;
    pace.take(() => {
      note("a");
      return new Promise<void>((resolve) => (done = resolve));
    });
    pace.take(step("b"));
    await vi.advanceTimersByTimeAsync(40);
    pace.take(step("c"));
    expect(log).toEqual(["0 a"]);
    done();
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toEqual(["0 a", "40 c"]);
  });

  it("leaves the page a period to breathe after a step that held it up", async () => {
    pace.take(() => {
      note("a");
      vi.advanceTimersByTime(50);
    });
    pace.take(step("b"));
    await vi.advanceTimersByTimeAsync(15);
    expect(log).toEqual(["0 a"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(log).toEqual(["0 a", "66 b"]);
  });

  it.each([
    ["throws", () => { throw new Error("no"); }],
    ["is refused by the engine", () => Promise.reject(new Error("no"))],
  ])("goes on after a step that %s", async (_, fails) => {
    pace.take(fails);
    pace.take(step("b"));
    await vi.advanceTimersByTimeAsync(16);
    expect(log).toEqual(["16 b"]);
  });
});
