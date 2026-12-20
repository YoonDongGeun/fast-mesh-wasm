// Single source of truth for showcase tool definitions, selection metadata,
// and teardown lifecycle over `fast-mesh-wasm/editor`'s ToolManager.
import type { ToolContext, ToolDefinition, ToolManager } from "fast-mesh-wasm/editor";
import type { Editor } from "./editor";
import type { InteractionKind } from "./pointer-router";
import type { ActiveToolId } from "./state/types";

export type ShowcaseToolContext = ToolContext<Editor>;
export type ShowcaseToolDefinition = ToolDefinition<ActiveToolId, Editor>;
export type ShowcaseToolManager = ToolManager<ActiveToolId, Editor>;

interface BuiltinToolSpec {
  readonly id: ActiveToolId;
  readonly selection: ShowcaseToolDefinition["selection"];
  /** Pointer interaction kinds disarmed when this tool is cancelled (Escape / `editor.cancelTool()`). */
  readonly cancelInteractions?: readonly InteractionKind[];
  /** Custom dispose hook run on leaving, switching, or disposing the tool. */
  readonly onDispose?: (editor: Editor) => void;
}

const BUILTIN_TOOL_SPECS: readonly BuiltinToolSpec[] = [
  {
    id: "planeCut",
    selection: "single",
    onDispose: (ed) => {
      if (ed.toolState.getSnapshot().planeCutPreview !== null) {
        ed.toolState.setPlaneCutPreview(null);
      }
    },
  },
  {
    id: "segmentCut",
    selection: "single",
    cancelInteractions: ["segmentCut"],
    onDispose: (ed) => {
      ed.pointer.dismissKind("segmentCut");
    },
  },
  { id: "sculpt", selection: "single", cancelInteractions: ["sculpt", "maskPaint"] },
  { id: "faceSelect", selection: "single", cancelInteractions: ["wave6Select"] },
  { id: "deform", selection: "single", cancelInteractions: ["wave6Deform"] },
  { id: "placement", selection: "single", cancelInteractions: ["placementPick"] },
  { id: "align", selection: "multiple", cancelInteractions: ["alignLandmarkPick"] },
  { id: "boolean", selection: "multiple" },
  { id: "batchBoolean", selection: "multiple" },
  { id: "collision", selection: "multiple" },
  { id: "inspect", selection: "none" },
  { id: "inspectSection", selection: "none" },
];

/** Registers standard showcase tool definitions and teardown hooks on `editor.tools`. */
export function registerBuiltinTools(editor: Editor): () => void {
  const offs = BUILTIN_TOOL_SPECS.map((spec) => {
    const def: ShowcaseToolDefinition = {
      id: spec.id,
      selection: spec.selection,
      open: ({ editor: ed }) => ({
        cancel:
          spec.cancelInteractions !== undefined
            ? () => {
                for (const kind of spec.cancelInteractions!) {
                  ed.pointer.dismissKind(kind);
                }
              }
            : undefined,
        dispose: spec.onDispose !== undefined ? () => spec.onDispose!(ed) : undefined,
      }),
    };
    return editor.tools.register(def);
  });
  return () => {
    for (const off of offs) {
      off();
    }
  };
}
