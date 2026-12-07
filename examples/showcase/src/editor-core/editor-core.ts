// Central headless EditorCore orchestrator for the showcase.
// Owns the 5 core subsystems (`store`, `state`, `input`, `scene`, `tools`) and
// a deterministic `AbortController` lifetime so mounting/unmounting or switching
// workspaces tears down subscriptions, tool sessions, and GPU resources in one call.
// 100% framework-agnostic: zero React, DOM, or Three.js imports.
import type { MeshHandle } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { ActiveToolId, AppState } from "../app/state/app-state";
import { installHistoryTracker } from "../app/ux/history-stack";
import { selectMesh } from "../features/select/ux/selection";
import { EditorInput } from "./editor-input";
import { EditorScene } from "./editor-scene";
import { registerBuiltinTools, ToolRegistry } from "./tool-session";

export interface EditorCoreOptions {
  readonly store: SceneStore;
  readonly state: AppState;
  /** Automatically wire `state.follow(store)` (default: `true`). */
  readonly followStore?: boolean;
  /** Automatically wire `installHistoryTracker(store, state)` (default: `true`). */
  readonly trackHistory?: boolean;
  /** Automatically register standard showcase tools (default: `true`). */
  readonly registerBuiltinTools?: boolean;
}

export class EditorCore {
  readonly store: SceneStore;
  readonly state: AppState;
  readonly input: EditorInput;
  readonly scene: EditorScene;
  readonly tools: ToolRegistry;

  readonly #lifetime = new AbortController();
  readonly #cleanups: (() => void)[] = [];
  #disposed = false;

  constructor(options: EditorCoreOptions) {
    this.store = options.store;
    this.state = options.state;
    this.input = new EditorInput(this.state);
    this.scene = new EditorScene();
    this.tools = new ToolRegistry();

    if (options.followStore !== false) {
      this.#cleanups.push(this.state.follow(this.store));
    }
    if (options.trackHistory !== false) {
      this.#cleanups.push(installHistoryTracker(this.store, this.state));
    }
    if (options.registerBuiltinTools !== false) {
      this.#cleanups.push(registerBuiltinTools(this));
    }

    // Keep ToolRegistry sessions and SceneResources synchronized with AppState.
    let prevItems = this.state.getSnapshot().items;
    let prevTool = this.state.getSnapshot().activeTool;
    if (prevTool !== null) {
      this.tools.syncActive(this, prevTool);
    }
    this.#cleanups.push(
      this.state.subscribe(() => {
        const snap = this.state.getSnapshot();
        if (snap.items !== prevItems) {
          prevItems = snap.items;
          this.scene.resources.retainModels(snap.items.map((i) => i.mesh));
        }
        if (snap.activeTool !== prevTool) {
          prevTool = snap.activeTool;
          this.tools.syncActive(this, snap.activeTool);
        }
      }),
    );
  }

  /** Aborted when `dispose()` runs; bind timers, listeners, and async work to this signal. */
  get lifetime(): AbortSignal {
    return this.#lifetime.signal;
  }

  get disposed(): boolean {
    return this.#disposed;
  }

  /** Selects a mesh (or clears with `null`), keeping `SceneStore.selection` and `AppState.multi` in sync. */
  select(mesh: MeshHandle | null, additive = false): void {
    const primary = this.store.getSnapshot().selection;
    selectMesh(this.state, (m) => this.store.select(m), primary, mesh, additive);
  }

  clearSelection(): void {
    this.select(null, false);
  }

  /** Opens a tool drawer and activates its `ToolSession` (if registered). */
  openTool(tool: ActiveToolId | null): void {
    this.state.setActiveTool(tool);
  }

  toggleTool(tool: ActiveToolId): void {
    this.state.toggleActiveTool(tool);
  }

  closeTool(): void {
    this.state.setActiveTool(null);
  }

  /** Cancels the active tool session (invoking `cancel()` + `dispose()`) and closes the drawer. */
  cancelTool(): void {
    this.tools.cancel();
    if (this.state.getSnapshot().activeTool !== null) {
      this.state.setActiveTool(null);
    }
  }

  /** Undoes through `SceneStore`, respecting in-flight sculpt strokes via `input.afterStroke`. */
  undo(): void {
    this.input.afterStroke(() => this.store.undo());
  }

  /** Redoes through `SceneStore`, respecting in-flight sculpt strokes via `input.afterStroke`. */
  redo(): void {
    this.input.afterStroke(() => this.store.redo());
  }

  /**
   * Registers an additional cleanup callback tied to this editor's lifetime
   * (e.g. settings persistence in `main.tsx`).
   */
  onDispose(cleanup: () => void): void {
    if (this.#disposed) {
      cleanup();
      return;
    }
    this.#cleanups.push(cleanup);
  }

  /**
   * Deterministic teardown cascade:
   * 1. Aborts `lifetime` signal (cancelling async tasks & signal-bound resources)
   * 2. Closes active tool session (aborting `toolLifetime`)
   * 3. Unsubscribes store/history/state listeners
   * 4. Detaches renderer & releases SceneResources (overlays LIFO → models)
   * 5. Clears input bindings
   */
  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    this.tools.dispose();
    if (!this.#lifetime.signal.aborted) {
      this.#lifetime.abort();
    }
    const cleanups = this.#cleanups.splice(0, this.#cleanups.length).reverse();
    for (const fn of cleanups) {
      try {
        fn();
      } catch (err) {
        console.error("EditorCore cleanup failed:", err);
      }
    }
    this.scene.dispose();
    this.input.dispose();
  }
}
