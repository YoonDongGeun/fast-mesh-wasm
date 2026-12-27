// The tools that put meshes where they belong.
import type { EditorToolClass } from "../../../editor-core/editor-tool";
import { AlignTool } from "./align-tool";
import { PlacementTool } from "./placement-tool";
import { TransformTool } from "./transform-tool";

export const tools: readonly EditorToolClass[] = [TransformTool, PlacementTool, AlignTool];
