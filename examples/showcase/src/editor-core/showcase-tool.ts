// What a tool of this editor adds to the SDK's `Tool`: how the viewport differs
// while it is on, the line that says what the pointer does, the mesh it works
// on, what a click meets, and which of the saved settings are its own.
import type { MeshHandle, RaycastOptions, RayHit, Scene } from "fast-mesh-wasm";
import {
  type PointerRay,
  type PointerSample,
  type ReadableStore,
  type TapSample,
  Tool,
  type ToolBox,
} from "fast-mesh-wasm/editor";
import { meshState } from "fast-mesh-wasm/store";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { raycastVisibleSurface } from "../engine/ops/surface-raycast";
import type { ShowcaseSettings } from "../shared/ux/settings";
import type { Item } from "./document/types";
import type { Editor } from "./editor";
import { Pace } from "./pace";
import { toolEntry, type ToolId, type ToolMap } from "./tool-catalog";

/** How the viewport differs from usual while a tool is on. */
export interface ToolViewport {
  /** A click on a mesh is the tool's: it selects nothing. */
  readonly takesClicks: boolean;
  readonly hidesGizmo: boolean;
  readonly crosshair: boolean;
  /** A click on nothing leaves the selection as it is. */
  readonly keepsSelection: boolean;
  /** The handles of the section and of the CT slices cannot be taken hold of. */
  readonly blocksHandles: boolean;
  /** The keys that pick the gizmo's mode (T, R, S) turn the sub-tool off. */
  readonly gizmoKeysLeave: boolean;
}

/** What a click is to meet: a mesh that `accept` takes, from the sides that `cull` leaves. */
export interface PickOptions extends Pick<RaycastOptions, "cull"> {
  readonly accept?: (mesh: MeshHandle) => boolean;
}

/** About one frame: nobody sees the pointer followed more closely. */
const FRAME_MS = 16;

export abstract class ShowcaseTool<TState extends object = object> extends Tool<TState> {
  override readonly subTools: readonly ShowcaseTool[] = [];
  /** What it leaves out stays as usual. A sub-tool that is on has the last word. */
  readonly viewport: Partial<ToolViewport> = {};
  /** For as long as the tool is on. */
  #life: AbortSignal = AbortSignal.abort();
  /** The last click was answered. */
  #answered: Promise<void> = Promise.resolve();
  /** What `follow` was last asked to go after. */
  #followed: PointerRay | null = null;
  /** For whatever goes after the pointer: once a frame, and only for where it is by then. */
  readonly pace = new Pace(FRAME_MS);

  constructor(
    readonly editor: Editor,
    initial: TState,
  ) {
    super(initial);
  }

  override onOpen(signal: AbortSignal): void {
    this.#life = signal;
  }

  /** The opening it is in, or was in last: aborted once it is left. */
  get life(): AbortSignal {
    return this.#life;
  }

  get isOn(): boolean {
    return !this.#life.aborted;
  }

  /** `mesh` has left the document: lets go of what was about it. Asked of every tool, open or not. */
  forget(_mesh: MeshHandle): void {}

  /** What the pointer does now, for the line over the viewport; `null` leaves it to the catalog. */
  hint(_coarse: boolean): string | null {
    return null;
  }

  /** The mesh whose surface it works on now: that is what the viewport shows of it, and not the volume it came from. */
  targetMesh(): MeshHandle | null {
    return null;
  }

  /** The engine, of which the store shows only the part that it needs itself. */
  protected get scene(): Scene | WorkerScene {
    return this.editor.store.scene as Scene | WorkerScene;
  }

  /** The mesh the panels are about: the selected one, or else the first. */
  protected get workItem(): Item | null {
    return this.editor.selectedItem ?? this.editor.document.getSnapshot().items[0] ?? null;
  }

  /**
   * Finds what a click meets, past hidden meshes and those not accepted, and
   * hands it to `land` (`null` for nothing), unless the tool was left by then.
   * One click after the other: each finds things as the one before left them.
   * `false` if there is no view to click in.
   */
  protected pick(
    sample: TapSample,
    land: (hit: RayHit | null, ray: PointerRay) => void | Promise<void>,
    options?: PickOptions,
  ): boolean {
    const ray = sample.ray?.() ?? null;
    if (ray === null) {
      return false;
    }
    this.ask(() => this.meets(ray, options), (hit) => land(hit, ray));
    return true;
  }

  /** Finds what a press meets, as `pick` does, for `lateDragInput`: `null` as well where the engine cannot say. */
  protected find(press: PointerSample, answer: (hit: RayHit | null) => void, options?: PickOptions): void {
    const ray = press.ray?.() ?? null;
    if (ray === null) {
      answer(null);
      return;
    }
    const question = async () => {
      try {
        return await this.meets(ray, options);
      } catch (err) {
        answer(null);
        throw err;
      }
    };
    this.ask(question, answer);
  }

  /** Asks the engine, in turn, and hands the answer to `land`, unless the tool was left by then. */
  protected ask<T>(question: () => T | Promise<T>, land: (answer: T) => void | Promise<void>): void {
    const life = this.#life;
    this.inTurn(async () => {
      if (life.aborted) {
        return;
      }
      const [answer] = await Promise.allSettled([question()]);
      if (life.aborted) {
        return;
      }
      if (answer.status === "rejected") {
        throw answer.reason;
      }
      await land(answer.value);
    });
  }

  /** Runs `run` after the clicks before it, and the clicks after it once it is done. */
  protected inTurn(run: () => void | Promise<void>): void {
    const { toolbox, view } = this.editor;
    const { tool } = toolbox.getSnapshot();
    this.#answered = this.#answered.then(run).catch((err: unknown) => {
      // A mesh that has just been removed was not there to be clicked.
      if (tool !== null && (err as { code?: unknown } | null)?.code !== "UNKNOWN_MESH") {
        view.showFailure(toolEntry(tool).title, err);
      }
    });
  }

  /** Tells `show` what the pointer is over, and `null` while it is away or something is pressed. */
  protected hover(sample: PointerSample, show: (hit: RayHit | null) => void, options?: PickOptions): void {
    if (sample.phase === "move" || sample.phase === "leave") {
      const isFree = sample.phase === "move" && !sample.isExtraFinger && (sample.buttons ?? 0) === 0;
      this.follow(isFree ? sample : null, show, options);
    } else {
      // Pressed: that is where it is now.
      this.#followed = null;
    }
  }

  /**
   * Goes after the pointer, pressed or not: tells `show` what a click would meet
   * there, `null` for nothing, and at once for no `sample`. It goes on once
   * `show` is done, to where the pointer is by then.
   */
  protected follow(
    sample: PointerSample | null,
    show: (hit: RayHit | null) => void | Promise<unknown>,
    options?: PickOptions,
  ): void {
    const ray = sample?.ray?.() ?? null;
    this.#followed = ray;
    if (ray === null) {
      show(null);
      return;
    }
    const life = this.#life;
    const isLost = () => life.aborted || this.#followed === null;
    this.pace.take(async () => {
      if (isLost()) {
        return;
      }
      // A mesh may go away meanwhile.
      const hit = await this.meets(ray, options).catch(() => null);
      if (!isLost()) {
        await show(hit);
      }
    });
  }

  /** The first surface in the way of a ray, past hidden meshes and those not accepted. */
  protected meets({ origin, direction }: PointerRay, { accept, ...options }: PickOptions = {}): Promise<RayHit | null> {
    const { store } = this.editor;
    const shows = (mesh: MeshHandle) =>
      meshState(store.getSnapshot(), mesh).desired.visible && (accept === undefined || accept(mesh));
    return raycastVisibleSurface(this.scene, origin, direction, shows, options);
  }

  /** Those of the saved settings that are this tool's. */
  settings(): Partial<ShowcaseSettings> {
    return {};
  }

  /** Takes its own out of the saved settings. */
  applySettings(_settings: ShowcaseSettings): void {}
}

export type ShowcaseToolClass = new (editor: Editor) => ShowcaseTool;

export type ShowcaseToolBox = ToolBox<ToolMap, ShowcaseTool>;

/** The tools whose code is here, with their sub-tools. */
export function allTools(toolbox: ShowcaseToolBox): readonly ShowcaseTool[] {
  return toolbox.list().flatMap((tool) => [tool, ...tool.subTools]);
}

/** Runs `run` whenever one of the stores changes, until the signal aborts. */
export function watch(
  signal: AbortSignal,
  stores: readonly Pick<ReadableStore<unknown>, "subscribe">[],
  run: () => void,
): void {
  // A store may still tell a listener that has just left.
  const hear = () => {
    if (!signal.aborted) {
      run();
    }
  };
  for (const store of stores) {
    signal.addEventListener("abort", store.subscribe(hear), { once: true });
  }
}

const AS_USUAL: ToolViewport = {
  takesClicks: false,
  hidesGizmo: false,
  crosshair: false,
  keepsSelection: false,
  blocksHandles: false,
  gizmoKeysLeave: false,
};

/** How the viewport differs now. */
export function toolViewport({ activeTool, activeSubTool }: ShowcaseToolBox): ToolViewport {
  return { ...AS_USUAL, ...activeTool?.viewport, ...activeSubTool?.viewport };
}

/** What the pointer does now, as the tool that is on says it; `null` when none is on or it says nothing. */
export function toolHint(toolbox: ShowcaseToolBox, coarse: boolean): string | null {
  const { tool } = toolbox.getSnapshot();
  const own = toolbox.activeSubTool?.hint(coarse) ?? toolbox.activeTool?.hint(coarse);
  return own ?? (tool === null ? null : (toolEntry(tool).hint ?? null));
}

/** The mesh whose surface the tool that is on works on; `null` when none is on or it has none. */
export function toolTarget({ activeTool, activeSubTool }: ShowcaseToolBox): MeshHandle | null {
  return activeSubTool?.targetMesh() ?? activeTool?.targetMesh() ?? null;
}

/**
 * Opens a tool and hands it something to start with (a shape, a dropped image),
 * as soon as its code is here; not if another tool was opened meanwhile. `T` is
 * the tool's class, imported as a type: the caller may be on the first screen.
 */
export function openToolWith<T extends ShowcaseTool>(editor: Editor, tool: ToolId, start: (tool: T) => void): void {
  const { toolbox } = editor;
  editor.openTool(tool);
  if (toolbox.activeTool !== null) {
    start(toolbox.activeTool as T);
    return;
  }
  const off = toolbox.subscribe(() => {
    const isOpen = toolbox.getSnapshot().tool === tool;
    if (!isOpen || toolbox.activeTool !== null) {
      off();
    }
    if (isOpen && toolbox.activeTool !== null) {
      start(toolbox.activeTool as T);
    }
  });
}
