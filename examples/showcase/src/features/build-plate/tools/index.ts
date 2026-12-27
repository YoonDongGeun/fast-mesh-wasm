// The tool for the plate that parts are printed on.
import type { EditorToolClass } from "../../../editor-core/editor-tool";
import { BuildPlateTool } from "./build-plate-tool";

export const tools: readonly EditorToolClass[] = [BuildPlateTool];
