// Headless EditorCore contract connecting a SceneStore, application state,
// PointerRouter, EditorScene, ToolBox, and AbortSignal lifetime.
// Zero React, DOM, Three.js, or WebAssembly glue imports.
import { reportListenerError } from "../core.js";
import type { MeshHandle } from "../handles.js";
import type { SceneStore } from "../store/store.js";
import { CommandRunner, type CommandRunnerOptions, type EditorCommand } from "./command-runner.js";
import { TransactionManager, type TransactionManagerOptions } from "./transaction-manager.js";
import { EditorScene } from "./editor-scene.js";
import { PointerRouter } from "./pointer-router.js";
import type { Tool } from "./tool.js";
import { ToolBox } from "./toolbox.js";

/**
 * Headless contract implemented by application-specific editors built on
 * `fast-mesh-wasm/editor`. `TTools` names the tools with their sub-tools (see {@link ToolBox}).
 */
export interface EditorCore<
  TState = unknown,
  TTools extends object = Record<string, string>,
  TPreset = string,
  TStep = unknown,
  TTool extends Tool = Tool,
> {
  readonly store: SceneStore;
  readonly state: TState;
  readonly pointer: PointerRouter;
  readonly scene: EditorScene<TPreset, TStep>;
  /** Which tool is open. */
  readonly toolbox: ToolBox<TTools, TTool>;
  /** Every undoable change goes through these: the drags of a tool directly, commands by the runner. */
  readonly transactions: TransactionManager;
  readonly runner?: CommandRunner;
  /** Aborted when `dispose()` runs; bind timers, listeners, and async work to this signal. */
  readonly lifetime: AbortSignal;
  readonly disposed: boolean;
  select(mesh: MeshHandle | null, additive?: boolean): void;
  clearSelection(): void;
  openTool<K extends keyof TTools & string>(tool: K, subTool?: (TTools[K] & string) | null): void;
  closeTool(): void;
  undo(): void;
  redo(): void;
  onDispose(cleanup: () => void): void;
  dispose(): void;
}

/** Constructor options for {@link BaseEditorCore}. */
export interface BaseEditorCoreOptions<TPreset = string, TStep = unknown> {
  readonly store: SceneStore;
  readonly pointer?: PointerRouter;
  readonly scene?: EditorScene<TPreset, TStep>;
  readonly runnerOptions?: Omit<CommandRunnerOptions, "transactions" | "lifetime">;
  /** Called after the engine took a transaction back: bring what follows the scene (a mesh list) in line with it. */
  readonly onAfterCancel?: () => void;
  /** Asked before anything undoable changes: see {@link TransactionManagerOptions.mayEdit}. */
  readonly mayEdit?: TransactionManagerOptions["mayEdit"];
}

/**
 * Reusable abstract base class implementing {@link EditorCore} boilerplate:
 * owns `scene`, `pointer` (with `NavigationLock` auto-attached), `toolbox`,
 * `transactions`, `runner`, an `AbortSignal` lifetime, a command registry, `undo()`
 * and `redo()` in turn with the transactions, and deterministic idempotent disposal.
 */
export abstract class BaseEditorCore<
  TState = unknown,
  TTools extends object = Record<string, string>,
  TPreset = string,
  TStep = unknown,
  TTool extends Tool = Tool,
> implements EditorCore<TState, TTools, TPreset, TStep, TTool> {
  readonly store: SceneStore;
  abstract readonly state: TState;
  readonly pointer: PointerRouter;
  readonly scene: EditorScene<TPreset, TStep>;
  readonly toolbox: ToolBox<TTools, TTool>;
  readonly transactions: TransactionManager;
  readonly runner: CommandRunner;

  readonly #lifetime = new AbortController();
  readonly #commands = new Map<string, EditorCommand<readonly unknown[], unknown>>();
  readonly #commandUnregisters = new Set<() => void>();
  readonly #cleanups: (() => void)[] = [];
  #disposed = false;

  constructor(options: BaseEditorCoreOptions<TPreset, TStep>) {
    this.store = options.store;
    this.scene = options.scene ?? new EditorScene<TPreset, TStep>();
    this.pointer = options.pointer ?? new PointerRouter();
    this.pointer.attachNavigationLock(this.scene.camera.navigationLock);
    this.toolbox = new ToolBox<TTools, TTool>({ pointer: this.pointer });
    this.transactions = new TransactionManager({
      host: this.store,
      onAfterCancel: options.onAfterCancel,
      mayEdit: options.mayEdit,
    });
    this.runner = new CommandRunner({
      ...options.runnerOptions,
      transactions: this.transactions,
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

  /**
   * Undoes the latest transaction, once those that land are in the history;
   * ignored while one is open or a command runs.
   */
  undo(): void {
    this.#travel(() => this.store.undo());
  }

  /** Redoes the latest undone transaction, in turn as {@link undo}. */
  redo(): void {
    this.#travel(() => this.store.redo());
  }

  #travel(go: () => void): void {
    if (!this.runner.busy) {
      this.transactions.whenIdle(go);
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
    // As when it is closed, a tool may keep what it is in the middle of.
    this.toolbox.dispose();
    this.transactions.dispose();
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

  openTool<K extends keyof TTools & string>(tool: K, subTool?: (TTools[K] & string) | null): void {
    this.toolbox.open(tool, subTool);
  }

  closeTool(): void {
    this.toolbox.close();
  }

  abstract select(mesh: MeshHandle | null, additive?: boolean): void;
  abstract clearSelection(): void;
}
