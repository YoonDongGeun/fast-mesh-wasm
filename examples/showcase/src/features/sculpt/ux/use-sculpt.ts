// What the sculpt panel and its parts show: the tool with its settings, which
// of its brushes is on, and the mesh to work on.
import {
  useCommandRunner,
  useDocument,
  useStoreSlice,
  useSubTool,
  useTool,
  useView,
} from "../../../editor-core/react";
import { SculptTool } from "../tools/sculpt-tool";

export function useSculpt() {
  const tool = useTool(SculptTool);
  const settings = useStoreSlice(tool, (state) => state);
  const on = useSubTool("sculpt");
  const item = useDocument(({ items }) => items.find(({ mesh }) => mesh === settings.target) ?? null);
  const units = useView((view) => view.units);
  const { busy } = useCommandRunner();
  /** Of the mesh, or of any if there is none. */
  const meshRadius = tool.meshRadius(settings.target);
  return { tool, settings, on, item, meshRadius, units, busy };
}
