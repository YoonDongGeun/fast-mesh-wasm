// The tools that cut meshes, and those that make one from text or an image.
import type { ShowcaseToolClass } from "../../../editor-core/showcase-tool";
import { PlaneCutTool } from "./plane-cut-tool";
import { ReliefTool } from "./relief-tool";
import { SegmentCutTool } from "./segment-cut-tool";
import { TextTool } from "./text-tool";

export const tools: readonly ShowcaseToolClass[] = [SegmentCutTool, PlaneCutTool, TextTool, ReliefTool];
