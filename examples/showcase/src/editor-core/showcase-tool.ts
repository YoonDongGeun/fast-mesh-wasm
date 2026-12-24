// What a tool of this editor adds to the SDK's `Tool`: how the viewport differs
// while it is on, the line that says what the pointer does, the mesh it works
// on, and which of the saved settings are its own.
import type { MeshHandle } from "fast-mesh-wasm";
import { Tool, type ToolBox } from "fast-mesh-wasm/editor";
import type { ShowcaseSettings } from "../shared/ux/settings";
import type { Editor } from "./editor";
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

export abstract class ShowcaseTool<TState extends object = object> extends Tool<TState> {
  override readonly subTools: readonly ShowcaseTool[] = [];
  /** What it leaves out stays as usual. A sub-tool that is on has the last word. */
  readonly viewport: Partial<ToolViewport> = {};

  constructor(
    readonly editor: Editor,
    initial: TState,
  ) {
    super(initial);
  }

  /** What the pointer does now, for the line over the viewport; `null` leaves it to the catalog. */
  hint(_coarse: boolean): string | null {
    return null;
  }

  /** The mesh it works on. */
  targetMesh(): MeshHandle | null {
    return null;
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
