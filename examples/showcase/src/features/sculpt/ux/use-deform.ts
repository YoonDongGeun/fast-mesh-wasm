// What the deform panel and its sections show: the tool with its settings, the
// mesh to work on, and what is set up on that.
import { useCommandRunner, useTool, useToolPanel, useWorkItem } from "../../../editor-core/react";
import { DeformTool } from "../tools/deform-tool";
import { NO_RIG } from "./deform-rig";

export function useDeform() {
  const tool = useTool(DeformTool);
  const settings = useToolPanel(tool);
  const item = useWorkItem();
  const { busy } = useCommandRunner();
  const rig = (item === null ? undefined : settings.rigs.get(item.mesh)) ?? NO_RIG;
  return { tool, commands: tool.commands, settings, item, rig, busy };
}
