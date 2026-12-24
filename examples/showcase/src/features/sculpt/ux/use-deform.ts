// What the deform panel and its sections show: the tool with its settings, the
// mesh to work on, and what is set up on that.
import { useCommandRunner, useDocument, useEditor, useStoreSlice, useTool } from "../../../editor-core/react";
import { DeformTool } from "../tools/deform-tool";
import { NO_RIG } from "./deform-rig";

export function useDeform() {
  const tool = useTool(DeformTool);
  const settings = useStoreSlice(tool, (state) => state);
  const selection = useStoreSlice(useEditor().store, (state) => state.selection);
  const item = useDocument(({ items }) => items.find(({ mesh }) => mesh === selection) ?? items[0] ?? null);
  const { busy } = useCommandRunner();
  const rig = (item === null ? undefined : settings.rigs.get(item.mesh)) ?? NO_RIG;
  return { tool, settings, item, rig, busy };
}
