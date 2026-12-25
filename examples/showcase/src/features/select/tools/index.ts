// The tools of this feature, for the toolbox. The rest imports a tool by its file.
import type { ShowcaseToolClass } from "../../../editor-core/showcase-tool";
import { FaceSelectTool } from "./face-select-tool";

export const tools: readonly ShowcaseToolClass[] = [FaceSelectTool];
