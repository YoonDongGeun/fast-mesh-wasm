// The tools of this feature, for the toolbox. The rest imports a tool by its file.
import type { EditorToolClass } from "../../../editor-core/editor-tool";
import { PointsTool } from "./points-tool";

export const tools: readonly EditorToolClass[] = [PointsTool];
