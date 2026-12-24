// The tools that change meshes as a whole.
import type { ShowcaseToolClass } from "../../../editor-core/showcase-tool";
import { PlaneCutTool } from "./plane-cut-tool";
import { SegmentCutTool } from "./segment-cut-tool";

export const tools: readonly ShowcaseToolClass[] = [SegmentCutTool, PlaneCutTool];
