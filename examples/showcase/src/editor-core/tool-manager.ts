// Single source of truth for showcase tool definitions, selection metadata,
// and teardown lifecycle over `fast-mesh-wasm/editor`'s ToolManager.
import type { ToolContext, ToolDefinition, ToolManager } from "fast-mesh-wasm/editor";
import type { ActiveToolId, AppSnapshot } from "../app/state/types";
import type { Editor } from "./editor";
import type { InteractionKind } from "./pointer-router";

export type ShowcaseToolContext = ToolContext<Editor>;
export type ShowcaseToolDefinition = ToolDefinition<ActiveToolId, Editor>;
export type ShowcaseToolManager = ToolManager<ActiveToolId, Editor>;

export type ToolTeardownHandler = (snap: AppSnapshot) => Partial<AppSnapshot> | null;

/**
 * Declarative tool-close cleanup registry shared by `AppState.setActiveTool`
 * and `ToolManager` (`registerBuiltinTools`). Each entry returns snapshot
 * fields that must be cleared when leaving that tool.
 */
export const TOOL_TEARDOWN_REGISTRY: Partial<Record<ActiveToolId, ToolTeardownHandler>> = {
  planeCut: (snap) => (snap.planeCutPreview !== null ? { planeCutPreview: null } : null),
  segmentCut: (snap) => (snap.segmentCut.armed ? { segmentCut: { ...snap.segmentCut, armed: false } } : null),
};

/**
 * Computes the combined teardown snapshot patch when transitioning
 * `activeTool` to `nextTool`.
 */
export function getToolClosePatch(snap: AppSnapshot, nextTool: ActiveToolId | null): Partial<AppSnapshot> {
  let patch: Partial<AppSnapshot> = {};
  for (const [toolId, teardown] of Object.entries(TOOL_TEARDOWN_REGISTRY) as [
    ActiveToolId,
    ToolTeardownHandler | undefined,
  ][]) {
    if (toolId === nextTool || teardown === undefined) {
      continue;
    }
    const contribution = teardown(snap);
    if (contribution !== null) {
      patch = { ...patch, ...contribution };
    }
  }
  return patch;
}

interface BuiltinToolSpec {
  readonly id: ActiveToolId;
  readonly selection: ShowcaseToolDefinition["selection"];
  /** Pointer interaction kinds disarmed when this tool is cancelled (Escape / `editor.cancelTool()`). */
  readonly cancelInteractions?: readonly InteractionKind[];
  /** Custom dispose hook run on top of `TOOL_TEARDOWN_REGISTRY` when leaving the tool. */
  readonly onDispose?: (editor: Editor) => void;
}

const BUILTIN_TOOL_SPECS: readonly BuiltinToolSpec[] = [
  {
    id: "planeCut",
    selection: "single",
    onDispose: (ed) => {
      if (ed.state.getSnapshot().planeCutPreview !== null) {
        ed.state.setPlaneCutPreview(null);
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
