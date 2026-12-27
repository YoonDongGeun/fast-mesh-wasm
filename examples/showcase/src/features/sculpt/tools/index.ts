// The tools of this feature, for the toolbox. The rest imports a tool by its file.
import type { EditorToolClass } from "../../../editor-core/editor-tool";
import { DeformTool } from "./deform-tool";
import { SculptTool } from "./sculpt-tool";

export const tools: readonly EditorToolClass[] = [SculptTool, DeformTool];
