// The tools that measure, that colour a mesh by what they find, and that cut
// open what is shown.
import type { EditorToolClass } from "../../../editor-core/editor-tool";
import { InspectMapsTool } from "./inspect-maps-tool";
import { InspectMetrologyTool } from "./inspect-metrology-tool";
import { InspectSectionTool } from "./inspect-section-tool";
import { InspectTool } from "./inspect-tool";

export const tools: readonly EditorToolClass[] = [
  InspectTool,
  InspectSectionTool,
  InspectMapsTool,
  InspectMetrologyTool,
];
