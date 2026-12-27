// The tools that reshape a mesh, cut it or put something on it, and those that
// make a new one: of others, from text or from an image.
import type { EditorToolClass } from "../../../editor-core/editor-tool";
import { BatchBooleanTool } from "./batch-boolean-tool";
import { BooleanTool } from "./boolean-tool";
import { ConvexHullTool } from "./convex-hull-tool";
import { DrainTool } from "./drain-tool";
import { ExtrudeTool } from "./extrude-tool";
import { HollowTool } from "./hollow-tool";
import { LatticeTool } from "./lattice-tool";
import { OffsetTool } from "./offset-tool";
import { PlaneCutTool } from "./plane-cut-tool";
import { ReliefTool } from "./relief-tool";
import { RemeshTool } from "./remesh-tool";
import { SegmentCutTool } from "./segment-cut-tool";
import { SimplifyTool } from "./simplify-tool";
import { StampTool } from "./stamp-tool";
import { TextTool } from "./text-tool";

export const tools: readonly EditorToolClass[] = [
  BooleanTool,
  BatchBooleanTool,
  SegmentCutTool,
  PlaneCutTool,
  OffsetTool,
  SimplifyTool,
  RemeshTool,
  ExtrudeTool,
  ConvexHullTool,
  HollowTool,
  LatticeTool,
  DrainTool,
  StampTool,
  TextTool,
  ReliefTool,
];
