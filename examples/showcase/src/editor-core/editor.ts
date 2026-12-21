// Headless showcase Editor extending `BaseEditorCore` from `fast-mesh-wasm/editor`.
// Adds domain state (`document`, `view`, `toolState`),
// `CommandBus`, and `ShowcaseCommands`. `pointer` owns the declarative `InputGroup`s.
import type { MeshHandle } from "fast-mesh-wasm";
import { BaseEditorCore } from "fast-mesh-wasm/editor";
import type { SceneStore } from "fast-mesh-wasm/store";
import { selectMesh } from "../shared/domain/selection";
import { defaultSettings } from "../shared/ux/settings";
import { CommandBus } from "./command-bus";
import { createShowcaseCommands, type ShowcaseCommands } from "./commands";
import { EditorDocument, type Item } from "./document/editor-document";
import { installHistoryTracker } from "./history-stack";
import type { InteractionKind } from "./interaction-controller";
import { ShowcasePointerRouter } from "./pointer-router";
import { EditorTools } from "./state/editor-tools";
import { createViewCameraPort, EditorView } from "./state/editor-view";
import type { ActiveToolId, CameraPreset, CameraStep } from "./state/types";
import { registerBuiltinTools } from "./tool-manager";

export interface EditorOptions {
  readonly store: SceneStore;
  readonly document?: EditorDocument;
  readonly view?: EditorView;
  readonly toolState?: EditorTools;
  readonly followStore?: boolean;
  readonly trackHistory?: boolean;
  readonly registerBuiltinTools?: boolean;
}

export class Editor extends BaseEditorCore<EditorDocument, ActiveToolId, InteractionKind, CameraPreset, CameraStep> {
  readonly document: EditorDocument;
  readonly state: EditorDocument;
  readonly view: EditorView;
  readonly toolState: EditorTools;
  declare readonly pointer: ShowcasePointerRouter;
  readonly commandBus: CommandBus;
  readonly commands: ShowcaseCommands;

  constructor(options: EditorOptions) {
    const view = options.view ?? new EditorView();
    const toolState = options.toolState ?? new EditorTools();
    const doc = options.document ?? new EditorDocument({
      onHistoryNotice: (text) => view.setHistoryNotice(text),
      getCollisionMode: () => toolState.getSnapshot().collisionMode,
    });
    super({
      store: options.store,
      pointer: new ShowcasePointerRouter(toolState, view),
      runnerOptions: {
        onAfterCancel: () => doc.syncMeshes(options.store),
        onError: (err, opts) =>
          view.showToast(`${opts.label} failed: ${err instanceof Error ? err.message : String(err)}`, "warn"),
      },
    });
    this.view = view;
    this.toolState = toolState;
    this.document = doc;
    this.state = doc;
    this.commandBus = new CommandBus((tool) => this.openTool(tool));

    this.onDispose(this.scene.camera.attach(createViewCameraPort(this.view)));
    if (options.followStore !== false) this.onDispose(this.document.follow(this.store));
    if (options.trackHistory !== false) {
      this.onDispose(installHistoryTracker(this.store, { document: this.document, view: this.view }));
    }
    if (options.registerBuiltinTools !== false) this.onDispose(registerBuiltinTools(this));

    let prevItems = this.document.getSnapshot().items;
    let prevTool = this.view.getSnapshot().activeTool;
    let prevOwner = this.pointer.activeOwner;
    if (prevTool !== null) this.tools.syncActive(this, prevTool);
    this.onDispose(this.document.onItemRemoved((item) => this.toolState.dropItem(item)));
    this.onDispose(this.document.subscribe(() => {
      const items = this.document.getSnapshot().items;
      if (items !== prevItems) { prevItems = items; this.scene.cleanup.syncLiveMeshes(items.map((i) => i.mesh)); }
    }));
    this.onDispose(this.view.subscribe(() => {
      const tool = this.view.getSnapshot().activeTool;
      if (tool !== prevTool) { prevTool = tool; this.tools.syncActive(this, tool); }
    }));
    this.onDispose(this.toolState.subscribe(() => {
      const nextOwner = this.pointer.activeOwner;
      if (nextOwner !== prevOwner) { prevOwner = nextOwner; this.pointer.cancelActiveCapture("owner-changed"); }
    }));
    this.commands = createShowcaseCommands(this);
  }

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

  select(mesh: MeshHandle | null, additive = false): void {
    selectMesh(this.document, (m) => this.store.select(m), this.store.getSnapshot().selection, mesh, additive);
  }
  clearSelection(): void { this.select(null, false); }

  openTool(tool: ActiveToolId | null): void {
    this.view.openTool(tool);
  }
  toggleTool(tool: ActiveToolId): void {
    const { activeTool, rightVisible } = this.view.getSnapshot();
    this.openTool(activeTool === tool && rightVisible ? null : tool);
  }
  closeTool(): void { this.openTool(null); }
  cancelTool(): void {
    this.tools.cancel();
    if (this.view.getSnapshot().activeTool !== null) this.openTool(null);
  }

  resetDisplaySettings(): void {
    const defaults = defaultSettings();
    this.view.applyDisplaySettings(defaults);
    this.toolState.applyDisplaySettings(defaults);
  }

  protected override onBeforeDispose(): void {
    this.commands.dispose();
    this.commandBus.dispose();
  }
}
