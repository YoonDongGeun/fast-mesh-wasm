// Showcase tool types & builtin tool registrations over `fast-mesh-wasm/editor`'s ToolManager.
import type { ToolContext, ToolDefinition, ToolManager } from "fast-mesh-wasm/editor";
import type { ActiveToolId } from "../app/state/app-state";
import type { Editor } from "./editor";

export type ShowcaseToolContext = ToolContext<Editor>;
export type ShowcaseToolDefinition = ToolDefinition<ActiveToolId, Editor>;
export type ShowcaseToolManager = ToolManager<ActiveToolId, Editor>;

/** Registers standard showcase tool definitions and teardown hooks on `editor.tools`. */
export function registerBuiltinTools(editor: Editor): () => void {
  const defs: readonly ShowcaseToolDefinition[] = [
    {
      id: "planeCut",
      selection: "single",
      open: ({ editor: ed }) => ({
        dispose: () => {
          if (ed.state.getSnapshot().planeCutPreview !== null) {
            ed.state.setPlaneCutPreview(null);
          }
        },
      }),
    },
    {
      id: "segmentCut",
      selection: "single",
      open: ({ editor: ed }) => ({
        cancel: () => {
          if (ed.state.getSnapshot().segmentCut.armed) {
            ed.state.patchSegmentCut({ armed: false });
          }
        },
        dispose: () => {
          if (ed.state.getSnapshot().segmentCut.armed) {
            ed.state.patchSegmentCut({ armed: false });
          }
        },
      }),
    },
    {
      id: "sculpt",
      selection: "single",
      open: ({ editor: ed }) => ({
        cancel: () => {
          if (ed.state.getSnapshot().sculpt !== null) {
            ed.state.setSculpt(null);
          }
          if (ed.state.getSnapshot().maskPaint) {
            ed.state.setMaskPaint(false);
          }
        },
      }),
    },
    {
      id: "faceSelect",
      selection: "single",
      open: ({ editor: ed }) => ({
        cancel: () => ed.state.disarmWave6Tools(),
      }),
    },
    {
      id: "deform",
      selection: "single",
      open: ({ editor: ed }) => ({
        cancel: () => ed.state.disarmWave6Tools(),
      }),
    },
    {
      id: "placement",
      selection: "single",
      open: ({ editor: ed }) => ({
        cancel: () => {
          if (ed.state.getSnapshot().placementTool.pick !== null) {
            ed.state.setPlacementTool({ pick: null });
          }
        },
      }),
    },
    {
      id: "align",
      selection: "multiple",
      open: ({ editor: ed }) => ({
        cancel: () => {
          const lm = ed.state.getSnapshot().alignTool.landmarks;
          if (lm?.picking === true) {
            ed.state.setAlignTool({ landmarks: { ...lm, picking: false } });
          }
        },
      }),
    },
    { id: "boolean", selection: "multiple", open: () => ({}) },
    { id: "batchBoolean", selection: "multiple", open: () => ({}) },
    { id: "collision", selection: "multiple", open: () => ({}) },
    { id: "inspect", selection: "none", open: () => ({}) },
    { id: "inspectSection", selection: "none", open: () => ({}) },
  ];
  const offs = defs.map((def) => editor.tools.register(def));
  return () => {
    for (const off of offs) {
      off();
    }
  };
}
