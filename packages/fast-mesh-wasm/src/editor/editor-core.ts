// Headless EditorCore contract connecting a SceneStore, application state,
// PointerRouter, EditorScene, ToolManager, and AbortSignal lifetime.
// Zero React, DOM, Three.js, or WebAssembly glue imports.
import { reportListenerError } from "../core.js";
import type { MeshHandle } from "../handles.js";
import type { SceneStore } from "../store/store.js";
import { CommandRunner, type CommandRunnerOptions, type EditorCommand } from "./command-runner.js";
import { Edits } from "./edits.js";
import { EditorScene } from "./editor-scene.js";
import { PointerRouter } from "./pointer-router.js";
import { ToolManager } from "./tool-manager.js";

/**
 * Headless contract implemented by application-specific editors built on
 * `fast-mesh-wasm/editor`.
 */
export interface EditorCore<
  TState = unknown,
  TToolId extends string = string,
  TPointerOwner extends string = string,
  TPreset = string,
  TStep = unknown,
> {
  readonly store: SceneStore;
  readonly state: TState;
  readonly pointer: PointerRouter<TPointerOwner>;
  readonly scene: EditorScene<TPreset, TStep>;
  readonly tools: ToolManager<TToolId, this>;
  /** Every undoable change goes through these: the drags of a tool directly, commands by the runner. */
  readonly edits: Edits;
  readonly runner?: CommandRunner;
  /** Aborted when `dispose()` runs; bind timers, listeners, and async work to this signal. */
  readonly lifetime: AbortSignal;
  readonly disposed: boolean;
  select(mesh: MeshHandle | null, additive?: boolean): void;
  clearSelection(): void;
  openTool(tool: TToolId | null): void;
  closeTool(): void;
  cancelTool(): void;
  undo(): void;
  redo(): void;
  onDispose(cleanup: () => void): void;
  dispose(): void;
}

/** Constructor options for {@link BaseEditorCore}. */
export interface BaseEditorCoreOptions<
  TPointerOwner extends string = string,
  TPreset = string,
  TStep = unknown,
> {
  readonly store: SceneStore;
  readonly pointer?: PointerRouter<TPointerOwner>;
  readonly scene?: EditorScene<TPreset, TStep>;
  readonly runnerOptions?: Omit<CommandRunnerOptions, "edits" | "lifetime">;
  /** Called after the engine took an edit back: bring what follows the scene (a mesh list) in line with it. */
  readonly onAfterCancel?: () => void;
}

/**
 * Reusable abstract base class implementing {@link EditorCore} boilerplate:
 * owns `scene`, `pointer` (with `NavigationLock` auto-attached), `tools`,
 * `edits`, `runner`, an `AbortSignal` lifetime, a command registry, `undo()`
 * and `redo()` in turn with the edits, and deterministic idempotent disposal.
 */
export abstract class BaseEditorCore<
  TState = unknown,
  TToolId extends string = string,
  TPointerOwner extends string = string,
  TPreset = string,
  TStep = unknown,
> implements EditorCore<TState, TToolId, TPointerOwner, TPreset, TStep> {
  readonly store: SceneStore;
  abstract readonly state: TState;
  readonly pointer: PointerRouter<TPointerOwner>;
  readonly scene: EditorScene<TPreset, TStep>;
  readonly tools: ToolManager<TToolId, this>;
  readonly edits: Edits;
  readonly runner: CommandRunner;

  readonly #lifetime = new AbortController();
  readonly #commands = new Map<string, EditorCommand<readonly unknown[], unknown>>();
  readonly #commandUnregisters = new Set<() => void>();
  readonly #cleanups: (() => void)[] = [];
  #disposed = false;

  constructor(options: BaseEditorCoreOptions<TPointerOwner, TPreset, TStep>) {
    this.store = options.store;
    this.scene = options.scene ?? new EditorScene<TPreset, TStep>();
    this.pointer = options.pointer ?? new PointerRouter<TPointerOwner>();
    this.pointer.attachNavigationLock(this.scene.camera.navigationLock);
    this.tools = new ToolManager<TToolId, this>();
    this.edits = new Edits({ host: this.store, onAfterCancel: options.onAfterCancel });
    this.runner = new CommandRunner({
      ...options.runnerOptions,
      edits: this.edits,
      lifetime: this.lifetime,
    });
  }

  get lifetime(): AbortSignal {
    return this.#lifetime.signal;
  }

  get disposed(): boolean {
    return this.#disposed;
  }

  get busy(): boolean {
    return this.runner.busy;
  }

  get selectedMesh(): MeshHandle | null {
    return this.store.getSnapshot().selection;
  }

  registerCommand(cmd: EditorCommand<readonly unknown[], unknown>, signal?: AbortSignal): () => void {
    if (this.#disposed || signal?.aborted) {
      return () => {};
    }
    this.#commands.set(cmd.id, cmd);
    let active = true;
    const unregister = () => {
      if (!active) {
        return;
      }
      active = false;
      this.#commandUnregisters.delete(unregister);
      signal?.removeEventListener("abort", unregister);
      if (this.#commands.get(cmd.id) === cmd) {
        this.#commands.delete(cmd.id);
      }
    };
    this.#commandUnregisters.add(unregister);
    if (signal !== undefined) {
      signal.addEventListener("abort", unregister, { once: true });
    }
    return unregister;
  }

  getCommand(id: string): EditorCommand<readonly unknown[], unknown> | undefined {
    return this.#commands.get(id);
  }

  /** Undoes the latest edit, once those that land are in the history; ignored while one is open or a command runs. */
  undo(): void {
    this.#travel(() => this.store.undo());
  }

  /** Redoes the latest undone edit, in turn as {@link undo}. */
  redo(): void {
    this.#travel(() => this.store.redo());
  }

  #travel(go: () => void): void {
    if (!this.runner.busy) {
      this.pointer.afterStroke(() => {
        if (!this.runner.busy && !this.#disposed) {
          this.edits.whenIdle(go);
        }
      });
    }
  }

  onDispose(cleanup: () => void): void {
    if (this.#disposed) {
      try {
        cleanup();
      } catch (err) {
        reportListenerError(err);
      }
    } else {
      this.#cleanups.push(cleanup);
    }
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    this.runner.dispose();
    this.edits.dispose();
    this.tools.dispose();
    try {
      this.onBeforeDispose();
    } catch (err) {
      reportListenerError(err);
    }
    if (!this.#lifetime.signal.aborted) {
      this.#lifetime.abort();
    }
    for (const fn of this.#cleanups.splice(0).reverse()) {
      try {
        fn();
      } catch (err) {
        reportListenerError(err);
      }
    }
    for (const unregister of [...this.#commandUnregisters]) {
      unregister();
    }
    this.scene.dispose();
    this.pointer.dispose();
    this.#commands.clear();
  }

  /** Optional hook called inside `dispose()` after runner/tools stop and before `lifetime` aborts. */
  protected onBeforeDispose(): void {}

  abstract select(mesh: MeshHandle | null, additive?: boolean): void;
  abstract clearSelection(): void;
  abstract openTool(tool: TToolId | null): void;
  abstract closeTool(): void;
  abstract cancelTool(): void;
}
