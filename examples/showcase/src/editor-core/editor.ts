// Headless showcase Editor implementing `EditorCore` from `fast-mesh-wasm/editor`.
// Owns `document`, `view`, `workspace`, `toolState`, `store`, `pointer`, `scene`,
// `tools`, `runner`, `commandBus`, `commands`, and a single AbortSignal lifetime.
import type { MeshHandle } from "fast-mesh-wasm";
import { CommandRunner, type EditorCommand, type EditorCore, EditorScene, ToolManager } from "fast-mesh-wasm/editor";
import type { SceneStore } from "fast-mesh-wasm/store";
import { AppState } from "../app/state/app-state";
import { selectMesh } from "../shared/domain/selection";
import { CommandBus } from "./command-bus";
import { createShowcaseCommands, type ShowcaseCommands } from "./commands";
import { EditorDocument, type Item } from "./document/editor-document";
import { installHistoryTracker } from "./history-stack";
import type { InteractionKind } from "./interaction-controller";
import { ShowcasePointerRouter } from "./pointer-router";
import { EditorTools } from "./state/editor-tools";
import { EditorView } from "./state/editor-view";
import { EditorWorkspace } from "./state/editor-workspace";
import type { ActiveToolId, CameraPreset, CameraStep } from "./state/types";
import { registerBuiltinTools } from "./tool-manager";

export interface EditorOptions {
  readonly store: SceneStore;
  readonly document?: EditorDocument;
  readonly view?: EditorView;
  readonly workspace?: EditorWorkspace;
  readonly toolState?: EditorTools;
  /** Temporary legacy bridge injection (removed in Task 10). */
  readonly state?: AppState;
  readonly followStore?: boolean;
  readonly trackHistory?: boolean;
  readonly registerBuiltinTools?: boolean;
}

export class Editor implements EditorCore<AppState, ActiveToolId, InteractionKind, CameraPreset, CameraStep> {
  readonly store: SceneStore;
  readonly document: EditorDocument;
  readonly view: EditorView;
  readonly workspace: EditorWorkspace;
  readonly toolState: EditorTools;
  /** Temporary strangler bridge alias (removed in Task 10). */
  readonly state: AppState;
  readonly pointer: ShowcasePointerRouter;
  readonly scene = new EditorScene<CameraPreset, CameraStep>();
  readonly tools = new ToolManager<ActiveToolId, Editor>();
  readonly commandBus: CommandBus;
  readonly runner: CommandRunner;
  readonly commands: ShowcaseCommands;

  readonly #lifetime = new AbortController();
  readonly #commands = new Map<string, EditorCommand<readonly unknown[], unknown>>();
  readonly #commandUnregisters = new Set<() => void>();
  readonly #cleanups: (() => void)[] = [];
  #disposed = false;

  constructor(options: EditorOptions) {
    this.store = options.store;
    const state = options.state;
    this.view = options.view ?? state?.view ?? new EditorView();
    this.workspace = options.workspace ?? state?.workspace ?? new EditorWorkspace();
    this.toolState = options.toolState ?? state?.tools ?? new EditorTools();
    this.document = options.document ?? state?.document ?? new EditorDocument({
      onHistoryNotice: (text) => this.workspace.setHistoryNotice(text),
      getCollisionMode: () => this.toolState.getSnapshot().collisionMode,
    });
    const sharedMatch =
      state !== undefined &&
      state.document === this.document &&
      state.view === this.view &&
      state.workspace === this.workspace &&
      state.tools === this.toolState;
    this.state = sharedMatch
      ? state
      : AppState.fromStores({
          document: this.document, view: this.view, workspace: this.workspace, tools: this.toolState,
        });

    this.pointer = new ShowcasePointerRouter(this.toolState, this.workspace);
    this.pointer.attachNavigationLock(this.scene.camera.navigationLock);
    this.commandBus = new CommandBus((tool) => this.openTool(tool));
    this.runner = new CommandRunner({
      host: this.store,
      lifetime: this.lifetime,
      onAfterCancel: () => this.state.syncMeshes(this.store),
      onError: (err, opts) => {
        const msg = err instanceof Error ? err.message : String(err);
        this.workspace.showToast(`${opts.label} failed: ${msg}`, "warn");
      },
    });

    this.#cleanups.push(
      this.scene.camera.attach({
        focusOn: (mesh, dir) => this.view.requestFocus(mesh, dir),
        focusBox: (box, dir) => this.view.requestFocus(null, dir, box),
        resetView: () => this.view.requestResetView(),
        requestPreset: (preset) => this.view.requestCameraPreset(preset),
        requestDirection: (dir, up) => this.view.requestCameraDirection(dir, up),
        requestStep: (step) => this.view.requestCameraStep(step),
      }),
    );

    if (options.followStore !== false) this.#cleanups.push(this.document.follow(this.store));
    if (options.trackHistory !== false) {
      this.#cleanups.push(installHistoryTracker(this.store, { document: this.document, workspace: this.workspace }));
    }
    if (options.registerBuiltinTools !== false) this.#cleanups.push(registerBuiltinTools(this));

    let prevItems = this.document.getSnapshot().items;
    let prevTool = this.workspace.getSnapshot().activeTool;
    let prevOwner = this.pointer.activeOwner;
    if (prevTool !== null) this.tools.syncActive(this, prevTool);
    this.#cleanups.push(
      this.document.subscribe(() => {
        const items = this.document.getSnapshot().items;
        if (items !== prevItems) { prevItems = items; this.scene.cleanup.syncLiveMeshes(items.map((i) => i.mesh)); }
      }),
      this.workspace.subscribe(() => {
        const tool = this.workspace.getSnapshot().activeTool;
        if (tool !== prevTool) { prevTool = tool; this.tools.syncActive(this, tool); }
      }),
      this.toolState.subscribe(() => {
        const nextOwner = this.pointer.activeOwner;
        if (nextOwner !== prevOwner) { prevOwner = nextOwner; this.pointer.cancelActiveCapture("owner-changed"); }
      }),
    );
    this.commands = createShowcaseCommands(this);
  }

  /** Temporary alias for `document` (removed in Task 10). */
  get sceneState(): EditorDocument { return this.document; }
  get lifetime(): AbortSignal { return this.#lifetime.signal; }
  get disposed(): boolean { return this.#disposed; }
  get busy(): boolean { return this.runner.busy; }
  get selectedMesh(): MeshHandle | null { return this.store.getSnapshot().selection; }
  get selectedItem(): Item | null {
    const mesh = this.selectedMesh;
    return mesh === null ? null : (this.document.getSnapshot().items.find((i) => i.mesh === mesh) ?? null);
  }
  get selectedItems(): readonly Item[] {
    const { items, multi } = this.document.getSnapshot();
    const primary = this.selectedMesh;
    if (primary === null) return [];
    const byMesh = new Map(items.map((i) => [i.mesh, i]));
    const unique = [...new Set(multi[0] !== primary ? [primary] : multi)];
    return unique.flatMap((h) => { const item = byMesh.get(h); return item ? [item] : []; });
  }

  registerCommand(cmd: EditorCommand<readonly unknown[], unknown>, signal?: AbortSignal): () => void {
    if (this.#disposed || signal?.aborted) return () => {};
    this.#commands.set(cmd.id, cmd);
    let active = true;
    const unregister = () => {
      if (!active) return;
      active = false;
      this.#commandUnregisters.delete(unregister);
      signal?.removeEventListener("abort", unregister);
      if (this.#commands.get(cmd.id) === cmd) this.#commands.delete(cmd.id);
    };
    this.#commandUnregisters.add(unregister);
    if (signal !== undefined) signal.addEventListener("abort", unregister, { once: true });
    return unregister;
  }

  getCommand(id: string): EditorCommand<readonly unknown[], unknown> | undefined { return this.#commands.get(id); }

  select(mesh: MeshHandle | null, additive = false): void {
    selectMesh(this.document, (m) => this.store.select(m), this.store.getSnapshot().selection, mesh, additive);
  }

  clearSelection(): void { this.select(null, false); }

  openTool(tool: ActiveToolId | null): void {
    const needReveal = tool !== null && !this.view.getSnapshot().rightVisible;
    this.workspace.setActiveTool(tool);
    if (needReveal) this.view.setRightVisible(true);
  }

  toggleTool(tool: ActiveToolId): void {
    const open = this.workspace.getSnapshot().activeTool === tool && this.view.getSnapshot().rightVisible;
    this.openTool(open ? null : tool);
  }

  closeTool(): void { this.openTool(null); }

  cancelTool(): void {
    this.tools.cancel();
    if (this.workspace.getSnapshot().activeTool !== null) this.openTool(null);
  }

  undo(): void { if (!this.runner.busy) this.pointer.afterStroke(() => this.store.undo()); }
  redo(): void { if (!this.runner.busy) this.pointer.afterStroke(() => this.store.redo()); }
  onDispose(cleanup: () => void): void { if (this.#disposed) cleanup(); else this.#cleanups.push(cleanup); }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.runner.dispose();
    this.tools.dispose();
    this.commands.dispose();
    if (!this.#lifetime.signal.aborted) this.#lifetime.abort();
    for (const fn of this.#cleanups.splice(0).reverse()) {
      try { fn(); } catch (err) { console.error("Editor cleanup failed:", err); }
    }
    for (const unregister of [...this.#commandUnregisters]) unregister();
    this.scene.dispose();
    this.pointer.dispose();
    this.commandBus.dispose();
    this.#commands.clear();
  }
}
