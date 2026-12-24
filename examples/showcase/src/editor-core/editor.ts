// Headless showcase Editor extending `BaseEditorCore` from `fast-mesh-wasm/editor`.
// Its state is `document` (the scene), `view` (the screen) and `toolbox` (the tools);
// it changes through `commands` and `edits`. `pointer` owns the declarative `InputGroup`s.
import type { MeshHandle } from "fast-mesh-wasm";
import { BaseEditorCore } from "fast-mesh-wasm/editor";
import type { SceneStore } from "fast-mesh-wasm/store";
import { selectMesh } from "../shared/domain/selection";
import { resetSettings } from "../shared/ux/settings";
import { CommandBus } from "./command-bus";
import { createShowcaseCommands, type ShowcaseCommands } from "./commands";
import { EditorDocument, type Item } from "./document/editor-document";
import { installHistoryTracker } from "./history-stack";
import type { InteractionKind } from "./interaction-controller";
import { ShowcasePointerRouter } from "./pointer-router";
import { allTools, type ShowcaseTool, type ShowcaseToolBox, type ToolViewport, toolViewport } from "./showcase-tool";
import { EditorTools } from "./state/editor-tools";
import { createViewCameraPort, EditorView } from "./state/editor-view";
import type { CameraPreset, CameraStep } from "./state/types";
import { isPanelTool, type ToolId, type ToolMap, toolEntry } from "./tool-catalog";

/** What an editor shows: the scene, the screen and the tools. Each is a store of its own. */
export interface EditorState {
  readonly document: EditorDocument;
  readonly view: EditorView;
  readonly toolbox: ShowcaseToolBox;
}

export interface EditorOptions {
  readonly store: SceneStore;
  readonly document?: EditorDocument;
  readonly view?: EditorView;
  readonly toolState?: EditorTools;
  readonly followStore?: boolean;
  readonly trackHistory?: boolean;
}

export class Editor
  extends BaseEditorCore<EditorState, ToolMap, InteractionKind, CameraPreset, CameraStep, ShowcaseTool>
{
  readonly document: EditorDocument;
  readonly state: EditorState;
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
      pointer: new ShowcasePointerRouter(toolState),
      onAfterCancel: () => doc.syncMeshes(options.store),
      runnerOptions: {
        onError: (err, opts) => view.showFailure(opts.label, err),
      },
    });
    this.view = view;
    this.toolState = toolState;
    this.document = doc;
    this.state = { document: doc, view, toolbox: this.toolbox };
    this.commandBus = new CommandBus((tool) => this.openTool(tool));

    this.onDispose(this.scene.camera.attach(createViewCameraPort(this.view)));
    if (options.followStore !== false) this.onDispose(this.document.follow(this.store));
    if (options.trackHistory !== false) this.onDispose(installHistoryTracker(this.store, this.view));

    let prevItems = this.document.getSnapshot().items;
    let prevOwner = this.pointer.activeOwner;
    this.onDispose(this.document.onItemRemoved((item) => {
      this.toolState.dropItem(item);
      for (const tool of allTools(this.toolbox)) tool.forget(item.mesh);
    }));
    this.onDispose(this.document.subscribe(() => {
      const items = this.document.getSnapshot().items;
      if (items !== prevItems) { prevItems = items; this.scene.cleanup.syncLiveMeshes(items.map((i) => i.mesh)); }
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

  /** Opens a tool, wherever it is asked for: its tab, its panel, and the tool. A dialog leaves tab and panel alone. */
  override openTool<K extends ToolId>(tool: K, subTool?: ToolMap[K] | null): void {
    this.view.showTool(toolEntry(tool).tab ?? null);
    super.openTool(tool, subTool);
  }

  /** What a tool's button does: opens it, or closes it if it is open and can be seen. */
  toggleTool(tool: ToolId): void {
    const seen = !isPanelTool(tool) || this.view.getSnapshot().rightVisible;
    if (this.toolbox.getSnapshot().tool === tool && seen) this.closeTool();
    else this.openTool(tool);
  }

  /** Turns the sub-tool off if the viewport is such while it is on: the gizmo's keys and buttons take back what it took. */
  leaveSubTool(when: (viewport: ToolViewport) => boolean): void {
    if (this.toolbox.getSnapshot().subTool !== null && when(toolViewport(this.toolbox))) this.toolbox.back();
  }

  /** Every saved setting back to its default; the stored ones too, for the tools that have yet to come. */
  resetDisplaySettings(): void {
    const defaults = resetSettings();
    this.view.applyDisplaySettings(defaults);
    this.toolState.applyDisplaySettings(defaults);
    for (const tool of allTools(this.toolbox)) tool.applySettings(defaults);
  }

  protected override onBeforeDispose(): void {
    this.commands.dispose();
    this.commandBus.dispose();
  }
}
