// The tool for what happens where meshes meet.
import type { EditorToolClass } from "../../../editor-core/editor-tool";
import { CollisionTool } from "./collision-tool";

export const tools: readonly EditorToolClass[] = [CollisionTool];
