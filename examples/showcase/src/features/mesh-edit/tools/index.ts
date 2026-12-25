// The tools that cut meshes or put something on them, and those that make one
// from text or an image.
import type { ShowcaseToolClass } from "../../../editor-core/showcase-tool";
import { DrainTool } from "./drain-tool";
import { PlaneCutTool } from "./plane-cut-tool";
import { ReliefTool } from "./relief-tool";
import { SegmentCutTool } from "./segment-cut-tool";
import { StampTool } from "./stamp-tool";
import { TextTool } from "./text-tool";

export const tools: readonly ShowcaseToolClass[] = [
  SegmentCutTool,
  PlaneCutTool,
  DrainTool,
  StampTool,
  TextTool,
  ReliefTool,
];
