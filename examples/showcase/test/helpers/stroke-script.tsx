// Plays scripted pointer movements to the brushes and writes down what they
// send to the engine. The engine is the real one, in this process, answering
// on a made-up clock: a list of dabs takes `dabMs` each, so what a brush sends
// while it waits depends on the script only and not on the computer.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { context } from "@react-three/fiber";
import { SceneProvider } from "fast-mesh-wasm/react";
import { createSceneStore, type SceneStore } from "fast-mesh-wasm/store";
import { createWorkerScene, type WorkerLike, type WorkerScene } from "fast-mesh-wasm/worker";
import { act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import * as THREE from "three";
import type { TrackballControls } from "three/addons/controls/TrackballControls.js";
import { vi } from "vitest";
import { init } from "../../../../packages/fast-mesh-wasm/dist/web.js";
import { serveEngine } from "../../../../packages/fast-mesh-wasm/dist/worker-engine.js";
import { Editor } from "../../src/editor-core";
import type { Item } from "../../src/editor-core/document/types";
import { EditorProvider, useDocument, useToolState } from "../../src/editor-core/react";
import { MaskLayer, SculptLayer } from "../../src/features/sculpt/ui/BrushLayers";
import { DEFAULT_STRENGTHS, sculptBrush, type BrushId } from "../../src/features/sculpt/ux/sculpt";
import { useMaskPaintDisarm, useMaskTracker } from "../../src/features/sculpt/ux/use-mask-tracker";
import { ThreeViewportAdapter } from "../../src/viewport/ux/three-viewport-adapter";
import { ViewportRuntimeProvider } from "../../src/viewport/ux/viewport-runtime";
import { ALL_TOOLS, addTools } from "./tools";

const WIDTH = 400;
const HEIGHT = 300;
/** How long a message is on its way, and what a request costs the engine besides its dabs. */
const MESSAGE_MS = 1;

type Sent = { kind: string; id?: number; name?: string; payload?: unknown; args?: unknown } & Dyntopo;
type Dyntopo = { dab?: object; options?: object };
type Point = readonly [x: number, y: number];
export type Modifiers = { alt?: boolean; ctrl?: boolean; pointerId?: number; touch?: boolean };

export interface StrokeRig {
  readonly editor: Editor;
  readonly store: SceneStore;
  readonly scene: WorkerScene;
  /** Two balls of radius 1 side by side: `a` around page point (130, 150), `b` around (270, 150). */
  readonly a: Item;
  readonly b: Item;
  /** Arms a brush as the sculpt panel does. */
  arm(tool: BrushId, over?: { mesh?: Item; radius?: number; strength?: number }): void;
  disarm(): void;
  /** Lets `ms` pass on the made-up clock, frames and answers included. */
  wait(ms: number): Promise<void>;
  move(at: Point, mods?: Modifiers): Promise<void>;
  press(at: Point, mods?: Modifiers): Promise<void>;
  release(at: Point, mods?: Modifiers): Promise<void>;
  /** The browser takes the pointer away. */
  cancel(mods?: Modifiers): Promise<void>;
  wheel(at: Point, deltaY: number, mods?: Modifiers): Promise<void>;
  /** Moves through `points`, one every 8 ms, as a hand would. */
  through(points: readonly Point[], mods?: Modifiers): Promise<void>;
  /** Press, move through the points, release at the last. */
  drag(points: readonly Point[], mods?: Modifiers): Promise<void>;
  /** Writes a line of its own between the operations. */
  note(line: string): void;
}

/** `n + 1` points from `from` to `to`, sagging by `bend` in the middle. */
export function line(from: Point, to: Point, n = 10, bend = 0): Point[] {
  return Array.from({ length: n + 1 }, (_, k) => {
    const u = k / n;
    return [from[0] + (to[0] - from[0]) * u, from[1] + (to[1] - from[1]) * u + bend * Math.sin(Math.PI * u)];
  });
}

/** A UV ball of radius 1, `2 * SEGMENTS * (RINGS - 1)` triangles. */
export function ball() {
  const SEGMENTS = 32;
  const RINGS = 20;
  const positions = [0, 0, 1];
  const indices: number[] = [];
  for (let i = 1; i < RINGS; i++) {
    for (let j = 0; j < SEGMENTS; j++) {
      const [p, t] = [(Math.PI * i) / RINGS, (2 * Math.PI * j) / SEGMENTS];
      positions.push(Math.sin(p) * Math.cos(t), Math.sin(p) * Math.sin(t), Math.cos(p));
    }
  }
  positions.push(0, 0, -1);
  const last = positions.length / 3 - 1;
  const at = (i: number, j: number) => 1 + (i - 1) * SEGMENTS + (j % SEGMENTS);
  for (let j = 0; j < SEGMENTS; j++) {
    indices.push(0, at(1, j), at(1, j + 1), last, at(RINGS - 1, j + 1), at(RINGS - 1, j));
    for (let i = 1; i < RINGS - 1; i++) {
      indices.push(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j), at(i + 1, j + 1), at(i, j + 1));
    }
  }
  return { positions: Float64Array.from(positions), indices: Uint32Array.from(indices) };
}

/** The engine as a `WorkerLike`: one batch after another, each as long as its dabs take. */
class ClockedEngine implements WorkerLike {
  readonly #sent: (request: Sent) => void;
  readonly #dabMs: number;
  readonly #message: ((e: { data: unknown }) => void)[] = [];
  #deliver: ((data: unknown) => void) | undefined;
  #busyUntil = 0;

  constructor(dabMs: number, sent: (request: Sent) => void) {
    this.#dabMs = dabMs;
    this.#sent = sent;
    serveEngine(
      {
        post: (msg) => {
          const copy = structuredClone(msg);
          setTimeout(
            () => {
              for (const cb of this.#message) {
                cb({ data: copy });
              }
            },
            Math.max(0, this.#busyUntil - performance.now()) + MESSAGE_MS,
          );
        },
        onMessage: (cb) => {
          this.#deliver = cb;
        },
      },
      Promise.resolve(),
    );
  }

  postMessage(msg: unknown): void {
    const copy = structuredClone(msg);
    let cost = 0;
    if (Array.isArray(copy)) {
      for (const request of copy as Sent[]) {
        this.#sent(request);
        const dabs = request.kind === "repair" && Array.isArray(request.payload) ? request.payload.length : 1;
        cost += request.kind === "repair" || request.kind === "dyntopoDab" ? dabs * this.#dabMs : 0;
      }
    }
    const start = Math.max(performance.now() + MESSAGE_MS, this.#busyUntil);
    this.#busyUntil = start + cost;
    setTimeout(() => this.#deliver?.(copy), start - performance.now());
  }

  addEventListener(type: "message" | "error", cb: (e: never) => void): void {
    if (type === "message") {
      this.#message.push(cb as (e: unknown) => void);
    }
  }

  terminate(): void {}
}

/** A value in one line: numbers to 4 decimals, long arrays as their length and a hash. */
function short(value: unknown): string {
  if (typeof value === "number") {
    return String(Math.round(value * 1e4) / 1e4 + 0);
  }
  if (ArrayBuffer.isView(value) || (Array.isArray(value) && value.length > 8)) {
    let hash = 7;
    for (const x of value as unknown as Iterable<number>) {
      hash = (hash * 31 + Math.round(x * 1e4)) >>> 0;
    }
    return `${(value as { length: number }).length}#${hash.toString(16)}`;
  }
  if (Array.isArray(value)) {
    return `[${value.map(short).join(" ")}]`;
  }
  if (typeof value === "object" && value !== null) {
    return Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `${k}=${short(v)}`)
      .join(" ");
  }
  return String(value);
}

let wasm: Promise<unknown> | undefined;
const immediate = globalThis.setImmediate ?? ((run: () => void) => setTimeout(run, 0));
const settled = () => new Promise<void>((done) => immediate(done));

/** The brushes as the viewport mounts them. */
export function Brushes({ scene, store }: { scene: WorkerScene; store: SceneStore }): ReactElement | null {
  const { sculpt, sculptRemesh, sculptLiveRemesh, maskPaint } = useToolState((s) => s);
  const items = useDocument((s) => s.items);
  useMaskPaintDisarm({ maskPaint, selection: store.getSnapshot().selection, items, hasEligibleMesh: true });
  const maskTracker = useMaskTracker(scene, store);
  if (sculpt !== null) {
    const remeshing = { remesh: sculptRemesh, liveRemesh: sculptLiveRemesh };
    return <SculptLayer scene={scene} sculpt={sculpt} maskTracker={maskTracker} {...remeshing} />;
  }
  return maskPaint ? <MaskLayer scene={scene} maskTracker={maskTracker} /> : null;
}

/**
 * Plays `script` and returns what was sent to the engine meanwhile, a line per
 * operation: when (ms from the start), on which mesh, and what. Raycasts and
 * the ends of history steps are left out.
 */
export async function recordStroke(
  script: (rig: StrokeRig) => Promise<void>,
  { dabMs = 3 }: { dabMs?: number } = {},
): Promise<string[]> {
  wasm ??= Promise.resolve(
    init(readFileSync(resolve(__dirname, "../../../../packages/fast-mesh-wasm/dist/wasm/fast_mesh_wasm_bg.wasm"))),
  );
  await wasm;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date"],
    now: 0,
  });
  const lines: string[] = [];
  let start = -1;
  const names = new Map<number, string>();
  /** The last operation's settings: written again only when they change. */
  let settings = "";
  const note = (text: string) => lines.push(`${String(Math.round(performance.now() - start)).padStart(5)} ${text}`);
  const sent = ({ kind, id, name, payload, args, dab, options }: Sent) => {
    if (start < 0 || kind === "step" || (kind === "query" && name === "raycast")) {
      return;
    }
    const on = names.get(id ?? (args as { mesh?: number } | undefined)?.mesh ?? -1) ?? "";
    const one = payload ?? (dab === undefined ? args : { ...dab, ...options });
    for (const what of Array.isArray(one) ? one : [one]) {
      const { op, center, direction, mesh: _, ...rest } = (what ?? {}) as Record<string, unknown>;
      const now = short(rest);
      const parts = [name ?? kind, on, op, short({ center, direction }), now === settings ? "" : now];
      note(parts.filter((part) => part !== undefined && part !== "").join(" "));
      settings = now;
    }
  };
  const wait = async (ms: number) => {
    for (let k = 0; k < ms; k++) {
      await act(async () => {
        vi.advanceTimersByTime(1);
        await settled();
        await settled();
      });
    }
  };

  const connecting = createWorkerScene({ createWorker: () => new ClockedEngine(dabMs, sent) });
  await wait(10);
  const scene = await connecting;
  const store = createSceneStore(scene);
  const editor = new Editor({ store });
  addTools(editor, ...ALL_TOOLS);
  const frames = setInterval(() => store.commitFrame(), 8);
  const shape = ball();
  const [a, b] = (["A", "B"] as const).map((name, k) =>
    editor.document.addMesh(store, {
      name,
      positions: shape.positions.map((v, i) => (i % 3 === 0 ? v + (k === 0 ? -1.2 : 1.2) : v)),
      indices: shape.indices,
      center: [k === 0 ? -1.2 : 1.2, 0, 0],
      radius: 1,
      volumeId: null,
      preset: null,
    }),
  );
  names.set(1, "A").set(2, "B");
  store.select(a.mesh);

  const canvas = document.createElement("canvas");
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, WIDTH, HEIGHT);
  Object.defineProperty(canvas, "clientHeight", { value: HEIGHT });
  document.body.appendChild(canvas);
  const camera = new THREE.PerspectiveCamera(45, WIDTH / HEIGHT, 0.1, 100);
  camera.position.set(0, 0, 6.2);
  camera.updateMatrixWorld();
  const adapter = new ThreeViewportAdapter({ editor });
  const detach = editor.scene.attach(adapter);
  const orbit = { enabled: true } as TrackballControls;
  const unbind = adapter.bindViewport({ canvas, getCamera: () => camera, orbit });
  adapter.runtime.camera = camera;
  adapter.runtime.canvas = canvas;
  adapter.runtime.bindings = new Map([a, b].map((i) => [i.mesh, { object: new THREE.Mesh() } as never]));

  const three = { camera, gl: { domElement: canvas } };
  const useThreeStore = ((selector: (s: typeof three) => unknown = (s) => s) => selector(three)) as never;
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <context.Provider value={useThreeStore}>
        <SceneProvider store={store}>
          <EditorProvider editor={editor}>
            <ViewportRuntimeProvider runtime={adapter.runtime}>
              <Brushes scene={scene} store={store} />
            </ViewportRuntimeProvider>
          </EditorProvider>
        </SceneProvider>
      </context.Provider>,
    );
  });
  await wait(100);

  const event = async (type: string, [x, y]: Point, buttons: number, mods: Modifiers = {}) => {
    const where = { clientX: x, clientY: y, button: 0, buttons };
    const keys = { altKey: mods.alt, ctrlKey: mods.ctrl };
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, ...where, ...keys });
    Object.defineProperty(e, "pointerId", { value: mods.pointerId ?? 1 });
    Object.defineProperty(e, "pointerType", { value: mods.touch === true ? "touch" : "mouse" });
    Object.defineProperty(e, "isPrimary", { value: (mods.pointerId ?? 1) === 1 });
    await act(async () => {
      canvas.dispatchEvent(e);
    });
  };
  let held = 0;
  const rig: StrokeRig = {
    editor,
    store,
    scene,
    a,
    b,
    arm: (tool, { mesh = a, radius = 0.3, strength = DEFAULT_STRENGTHS[tool] } = {}) => {
      const s = editor.toolState.getSnapshot();
      const brush = sculptBrush(tool, mesh.mesh, radius, strength, "smooth", {
        methods: s.sculptMethods,
        grabPoisson: s.sculptGrabPoisson,
        filter: s.sculptFilter,
        symmetry: s.sculptSymmetry,
      });
      act(() => editor.toolState.setSculpt(brush));
    },
    disarm: () => act(() => editor.toolState.setSculpt(null)),
    wait,
    move: (at, mods) => event("pointermove", at, held, mods),
    press: (at, mods) => {
      held = 1;
      return event("pointerdown", at, 1, mods);
    },
    release: (at, mods) => {
      held = 0;
      return event("pointerup", at, 0, mods);
    },
    cancel: (mods) => {
      held = 0;
      return event("pointercancel", [0, 0], 0, mods);
    },
    wheel: async ([x, y], deltaY, mods = {}) => {
      const at = { clientX: x, clientY: y, deltaY, ctrlKey: mods.ctrl };
      await act(async () => {
        canvas.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ...at }));
      });
    },
    through: async (points, mods) => {
      for (const at of points) {
        await wait(8);
        await event("pointermove", at, held, mods);
      }
    },
    drag: async (points, mods) => {
      await rig.press(points[0], mods);
      await rig.through(points.slice(1), mods);
      await wait(8);
      await rig.release(points[points.length - 1], mods);
    },
    note,
  };
  try {
    start = performance.now();
    await script(rig);
    // Everything still out lands, and is written down too.
    await wait(400 + 40 * dabMs);
    return lines;
  } finally {
    start = -1;
    await act(async () => root.unmount());
    clearInterval(frames);
    unbind();
    detach();
    canvas.remove();
    editor.dispose();
    store.dispose();
    scene.terminate();
    vi.useRealTimers();
  }
}
