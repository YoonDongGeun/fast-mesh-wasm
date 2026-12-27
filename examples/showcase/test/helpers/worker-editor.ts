// An editor over the real engine in a real Worker, for tests that count undo
// steps and History rows: a fake store would agree with whatever the code does.
import { resolve } from "node:path";
import { Worker } from "node:worker_threads";
import type { MeshHandle } from "fast-mesh-wasm";
import { createSceneStore, type SceneStore } from "fast-mesh-wasm/store";
import { createWorkerScene, type WorkerLike, type WorkerScene } from "fast-mesh-wasm/worker";
import { Editor, type EditorToolClass } from "../../src/editor-core";
import type { Item } from "../../src/editor-core/document/editor-document";
import { historyMistake } from "../../src/editor-core/history-watch";
import { ALL_TOOLS, addTools } from "./tools";

/** The engine Worker of the SDK's own tests, on `worker_threads`. */
export class NodeWorker implements WorkerLike {
  // A path, not a URL: that of jsdom is none for Node.
  readonly worker = new Worker(
    resolve(__dirname, "../../../../packages/fast-mesh-wasm/test/harness/node-worker.mjs"),
    { workerData: { serve: true } },
  );
  readonly #message: ((e: { data: unknown }) => void)[] = [];
  readonly #error: ((e: unknown) => void)[] = [];

  constructor() {
    this.worker.on("message", (data: unknown) => {
      for (const cb of this.#message) {
        cb({ data });
      }
    });
    this.worker.on("error", (e) => {
      for (const cb of this.#error) {
        cb(e);
      }
    });
  }

  postMessage(msg: unknown, transfer?: Transferable[]): void {
    this.worker.postMessage(msg, transfer as never);
  }

  addEventListener(type: "message" | "error", cb: (e: never) => void): void {
    (type === "message" ? this.#message : this.#error).push(cb as (e: unknown) => void);
  }

  terminate(): void {
    void this.worker.terminate();
  }
}

/** What the engine and the History panel each say. */
export interface Counts {
  readonly undo: number;
  readonly redo: number;
  /** The labels of the panel's rows, and how many of them are done. */
  readonly rows: readonly string[];
  readonly cursor: number;
}

export interface WorkerEditor {
  readonly editor: Editor;
  readonly store: SceneStore;
  readonly scene: WorkerScene;
  /** Adds a cube of half size `s` around `center`, not undoable, as an opened file is. */
  addCube(name: string, s?: number, center?: readonly [number, number, number]): Item;
  counts(): Counts;
  /**
   * Until no transaction is open, waiting or landing, and the engine answered
   * everything: History must then agree with it.
   */
  settle(): Promise<void>;
  dispose(): void;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function cube(s = 1, [x, y, z]: readonly [number, number, number] = [0, 0, 0]) {
  const corners = [
    [-s, -s, -s], [s, -s, -s], [s, s, -s], [-s, s, -s],
    [-s, -s, s], [s, -s, s], [s, s, s], [-s, s, s],
  ];
  return {
    positions: Float64Array.from(corners.flatMap(([a, b, c]) => [a + x, b + y, c + z])),
    indices: Uint32Array.from([
      0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4,
      2, 3, 7, 2, 7, 6, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5,
    ]),
  };
}

/** The engine's undo steps and the History rows of an editor. */
export function countsOf(editor: Editor): Counts {
  const { undoCount, redoCount } = editor.store.getSnapshot();
  const { steps, cursor } = editor.view.getSnapshot().historyStack;
  return { undo: undoCount, redo: redoCount, rows: steps.map((s) => s.label), cursor };
}

export async function createWorkerEditor(tools: readonly EditorToolClass[] = ALL_TOOLS): Promise<WorkerEditor> {
  const scene = await createWorkerScene({ createWorker: () => new NodeWorker() });
  const store = createSceneStore(scene);
  const editor = new Editor({ store });
  addTools(editor, ...tools);
  const frames = setInterval(() => store.commitFrame(), 8);
  const busy = () =>
    editor.transactions.current !== null ||
    editor.transactions.pending ||
    editor.runner.busy ||
    store.stepPending ||
    store.getSnapshot().status === "computing";
  return {
    editor,
    store,
    scene,
    addCube: (name, s = 1, center = [0, 0, 0]) =>
      editor.document.addMesh(store, {
        name,
        ...cube(s, center),
        center: [...center],
        radius: s * Math.sqrt(3),
        volumeId: null,
        preset: null,
      }),
    counts: () => countsOf(editor),
    settle: async () => {
      for (let k = 0; k < 2500; k++) {
        await wait(4);
        if (!busy()) {
          // Once more: what just ended may have started something.
          await scene.generatePrimitive({ kind: "box" });
          await wait(10);
          if (!busy()) {
            const mistake = historyMistake(editor);
            if (mistake !== null) {
              throw new Error(mistake);
            }
            return;
          }
        }
      }
      throw new Error(
        `not settled: open=${editor.transactions.current?.label ?? "none"}, waiting=${editor.transactions.pending}, ` +
          `running=${editor.runner.getSnapshot().activeLabel ?? "none"}, store=${store.getSnapshot().status}`,
      );
    },
    dispose: () => {
      clearInterval(frames);
      editor.dispose();
      store.dispose();
      scene.terminate();
    },
  };
}

/** The engine's x of a mesh's placement. */
export function placementX(store: SceneStore, mesh: MeshHandle): number {
  return store.scene.placement(mesh).translation[0];
}

/** `counts()` of a list whose rows are the engine's steps, all done. */
export function allDone(...rows: string[]): Counts {
  return { undo: rows.length, redo: 0, rows, cursor: rows.length };
}
