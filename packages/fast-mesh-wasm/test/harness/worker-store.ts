// A SceneStore over a real Worker engine (Node `worker_threads`) for tests that
// care when the Worker's answers arrive: `hold` keeps them back until `release`.
import { Worker } from "node:worker_threads";
import { createSceneStore, type HistoryEvent, type SceneStore } from "../../src/store/index.js";
import { createWorkerScene, type WorkerLike, type WorkerScene } from "../../src/worker/index.js";

export class HeldWorker implements WorkerLike {
  readonly worker: Worker;
  readonly #message: ((e: { data: unknown }) => void)[] = [];
  readonly #error: ((e: unknown) => void)[] = [];
  readonly #held: unknown[] = [];
  #hold = false;

  constructor(workerData: Record<string, unknown> = {}) {
    this.worker = new Worker(new URL("./node-worker.mjs", import.meta.url), {
      workerData: { serve: true, ...workerData },
    });
    this.worker.on("message", (data: unknown) => {
      if (this.#hold && typeof data === "object" && data !== null && !("kind" in data)) {
        this.#held.push(data);
        return;
      }
      this.#deliver(data);
    });
    this.worker.on("error", (e) => {
      for (const cb of this.#error) {
        cb(e);
      }
    });
  }

  #deliver(data: unknown): void {
    for (const cb of [...this.#message]) {
      cb({ data });
    }
  }

  /** Keeps the engine's answers back from now on. */
  hold(): void {
    this.#hold = true;
  }

  /** Delivers what was kept back, in order, and holds nothing more. */
  release(): void {
    this.#hold = false;
    for (const data of this.#held.splice(0)) {
      this.#deliver(data);
    }
  }

  postMessage(msg: unknown, transfer?: Transferable[]): void {
    this.worker.postMessage(msg, transfer as never);
  }

  addEventListener(type: "message" | "error", cb: (e: never) => void): void {
    (type === "message" ? this.#message : this.#error).push(cb as never);
  }

  terminate(): void {
    void this.worker.terminate();
  }
}

export interface WorkerStore {
  readonly store: SceneStore;
  readonly scene: WorkerScene;
  /** The Worker in use: a restart makes a new one. */
  readonly worker: () => HeldWorker;
  readonly events: HistoryEvent[];
  readonly dispose: () => void;
}

export async function startWorkerStore(workerData?: Record<string, unknown>): Promise<WorkerStore> {
  let worker!: HeldWorker;
  const scene = await createWorkerScene({
    createWorker: () => {
      worker = new HeldWorker(workerData);
      return worker;
    },
  });
  const store = createSceneStore(scene);
  const events: HistoryEvent[] = [];
  store.onHistory((e) => events.push(e));
  return {
    store,
    scene,
    worker: () => worker,
    events,
    dispose: () => {
      store.dispose();
      scene.terminate();
    },
  };
}

/** Commits frames until nothing is computing any more. */
export async function settleStore(store: SceneStore): Promise<void> {
  for (let k = 0; k < 2000; k++) {
    store.commitFrame();
    if (store.mode === "local") {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 2));
    if (store.getSnapshot().status !== "computing") {
      store.commitFrame();
      return;
    }
  }
  throw new Error("the store did not settle");
}

export function tetra(dx = 0): { positions: Float64Array; indices: Uint32Array } {
  return {
    positions: Float64Array.from([dx, 0, 0, dx + 1, 0, 0, dx, 1, 0, dx, 0, 1]),
    indices: Uint32Array.from([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]),
  };
}

export const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];
