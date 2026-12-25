// An engine that answers when the test says so.
import { vi } from "vitest";
import type { WorkerEditor } from "./worker-editor";

export interface Question {
  readonly args: readonly unknown[];
  readonly signal: AbortSignal;
  /** Lets the engine answer it. */
  answer(): void;
}

type Name = "fieldValues" | "geodesicDistances" | "meshDeviation" | "shortestSurfacePath" | "triangleQuality";

/** Holds each of these questions to the engine until it is answered here, or taken back. They come as they are asked. */
export function hold(w: WorkerEditor, name: Name): readonly Question[] {
  const inspect = w.scene.inspect as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  const real = inspect[name].bind(inspect);
  const asked: Question[] = [];
  vi.spyOn(inspect, name).mockImplementation(
    (...args) =>
      new Promise((resolve, reject) => {
        const last = args[args.length - 1] as { readonly signal?: AbortSignal };
        const { signal = new AbortController().signal, ...options } = last;
        signal.addEventListener("abort", () => reject(signal.reason));
        const again = last.signal === undefined ? args : [...args.slice(0, -1), options];
        asked.push({ args, signal, answer: () => resolve(real(...again)) });
      }),
  );
  return asked;
}
