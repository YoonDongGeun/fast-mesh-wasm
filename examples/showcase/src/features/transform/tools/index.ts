// The tools that put meshes where they belong.
import type { ShowcaseToolClass } from "../../../editor-core/showcase-tool";
import { AlignTool } from "./align-tool";
import { PlacementTool } from "./placement-tool";

export const tools: readonly ShowcaseToolClass[] = [PlacementTool, AlignTool];
