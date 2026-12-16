// Headless showcase Editor implementing `EditorCore` from `fast-mesh-wasm/editor`.
// Owns store, AppState, ShowcasePointerRouter, EditorScene, ToolManager, and a
// single AbortSignal lifetime for deterministic cleanup. Zero React, DOM, or Three.js imports.
import type { MeshHandle } from "fast-mesh-wasm";
import { type EditorCore, EditorScene, ToolManager } from "fast-mesh-wasm/editor";
import type { SceneStore } from "fast-mesh-wasm/store";
import type {
  ActiveToolId,
  AppState,
  SceneState,
  ToolState,
  ViewState,
  WorkspaceState,
} from "../app/state/app-state";
import type { CameraPreset, CameraStep } from "../app/state/types";
import { installHistoryTracker } from "./history-stack";
import type { InteractionKind } from "./interaction-controller";
import { selectMesh } from "../shared/domain/selection";
import { CommandBus } from "./command-bus";
import { ShowcasePointerRouter } from "./pointer-router";
import { registerBuiltinTools } from "./tool-manager";

export interface EditorOptions {
  readonly store: SceneStore;
  readonly state: AppState;
  /** Automatically wire `state.follow(store)` (default: `true`). */
  readonly followStore?: boolean;
  /** Automatically wire `installHistoryTracker(store, state)` (default: `true`). */
  readonly trackHistory?: boolean;
  /** Automatically register standard showcase tools (default: `true`). */
  readonly registerBuiltinTools?: boolean;
}

export class Editor implements EditorCore<AppState, ActiveToolId, InteractionKind, CameraPreset, CameraStep> {
  readonly store: SceneStore;
  readonly state: AppState;
  readonly pointer: ShowcasePointerRouter;
  readonly scene: EditorScene<CameraPreset, CameraStep>;
  readonly tools: ToolManager<ActiveToolId, Editor>;
  readonly commands: CommandBus;

  readonly #lifetime = new AbortController();
  readonly #cleanups: (() => void)[] = [];
  #disposed = false;

  constructor(options: EditorOptions) {
    this.store = options.store;
    this.state = options.state;
    this.scene = new EditorScene<CameraPreset, CameraStep>();
    this.pointer = new ShowcasePointerRouter(this.state);
    this.pointer.attachNavigationLock(this.scene.camera.navigationLock);
    this.tools = new ToolManager<ActiveToolId, Editor>();
    this.commands = new CommandBus((tool) => this.openTool(tool));

    // Headless default camera port backed directly by AppState camera requests.
    // A custom renderer or test can still override it via `editor.scene.camera.attach(...)`.
    this.#cleanups.push(
      this.scene.camera.attach({
        focusOn: (mesh, dir) => this.state.requestFocus(mesh, dir),
        focusBox: (box, dir) => this.state.requestFocus(null, dir, box),
        resetView: () => this.state.requestResetView(),
        requestPreset: (preset) => this.state.requestCameraPreset(preset),
        requestDirection: (dir, up) => this.state.requestCameraDirection(dir, up),
        requestStep: (step) => this.state.requestCameraStep(step),
      }),
    );

    if (options.followStore !== false) {
      this.#cleanups.push(this.state.follow(this.store));
    }
    if (options.trackHistory !== false) {
      this.#cleanups.push(installHistoryTracker(this.store, this.state));
    }
    if (options.registerBuiltinTools !== false) {
      this.#cleanups.push(registerBuiltinTools(this));
    }

    let prevItems = this.state.getSnapshot().items;
    let prevTool = this.state.getSnapshot().activeTool;
    let prevOwner = this.pointer.activeOwner;
    if (prevTool !== null) {
      this.tools.syncActive(this, prevTool);
    }
    this.#cleanups.push(
      this.state.subscribe(() => {
        const snap = this.state.getSnapshot();
        if (snap.items !== prevItems) {
          prevItems = snap.items;
          this.scene.cleanup.syncLiveMeshes(snap.items.map((i) => i.mesh));
        }
        if (snap.activeTool !== prevTool) {
          prevTool = snap.activeTool;
          this.tools.syncActive(this, snap.activeTool);
        }
        const nextOwner = this.pointer.activeOwner;
        if (nextOwner !== prevOwner) {
          prevOwner = nextOwner;
          this.pointer.cancelActiveCapture("owner-changed");
        }
      }),
    );
  }

  /** Scene/document metadata store (`items`, `meshGroups`, `multi`, `polylines`). */
  get sceneState(): SceneState {
    return this.state.scene;
  }

  /** Viewport & display preferences store (`theme`, `wireframe`, `gizmoMode`, camera requests, `units`). */
  get view(): ViewState {
    return this.state.view;
  }

  /** Workspace shell store (`activeEditor`, `activeTab`, `activeTool`, `toast`, `jobs`, `historyStack`). */
  get workspace(): WorkspaceState {
    return this.state.workspace;
  }

  /** Ephemeral interactive tool session store (`sculpt`, `wave6`, `segmentCut`, `inspect`, `align`, etc.). */
  get toolState(): ToolState {
    return this.state.tools;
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

  openTool(tool: ActiveToolId | null): void {
    this.state.setActiveTool(tool);
  }

  toggleTool(tool: ActiveToolId): void {
    this.state.toggleActiveTool(tool);
  }

  closeTool(): void {
    this.state.setActiveTool(null);
  }

  cancelTool(): void {
    this.tools.cancel();
    if (this.state.getSnapshot().activeTool !== null) {
      this.state.setActiveTool(null);
    }
  }

  undo(): void {
    this.pointer.afterStroke(() => this.store.undo());
  }

  redo(): void {
    this.pointer.afterStroke(() => this.store.redo());
  }

  onDispose(cleanup: () => void): void {
    if (this.#disposed) {
      cleanup();
      return;
    }
    this.#cleanups.push(cleanup);
  }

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
        console.error("Editor cleanup failed:", err);
      }
    }
    this.scene.dispose();
    this.pointer.dispose();
    this.commands.dispose();
  }
}
