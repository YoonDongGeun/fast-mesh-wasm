// The tools that measure, and that cut open what is shown.
import type { ShowcaseToolClass } from "../../../editor-core/showcase-tool";
import { InspectMetrologyTool } from "./inspect-metrology-tool";
import { InspectSectionTool } from "./inspect-section-tool";
import { InspectTool } from "./inspect-tool";

export const tools: readonly ShowcaseToolClass[] = [InspectTool, InspectSectionTool, InspectMetrologyTool];
