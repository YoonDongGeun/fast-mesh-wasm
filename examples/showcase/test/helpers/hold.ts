// An engine that answers when the test says so.
import { vi } from "vitest";
import type { WorkerEditor } from "./worker-editor";

export interface Question {
  readonly args: readonly unknown[];
  readonly signal: AbortSignal;
  /** Lets the engine answer it. */
  answer(): void;
}

/** Holds each of these questions to the engine until it is answered here, or taken back. They come in as they are asked. */
export function hold(w: WorkerEditor, name: "geodesicDistances" | "shortestSurfacePath"): readonly Question[] {
  const inspect = w.scene.inspect as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  const real = inspect[name].bind(inspect);
  const asked: Question[] = [];
  vi.spyOn(inspect, name).mockImplementation(
    (...args) =>
      new Promise((resolve, reject) => {
        const { signal, ...options } = args[args.length - 1] as { signal: AbortSignal };
        signal.addEventListener("abort", () => reject(signal.reason));
        asked.push({ args, signal, answer: () => resolve(real(...args.slice(0, -1), options)) });
      }),
  );
  return asked;
}
