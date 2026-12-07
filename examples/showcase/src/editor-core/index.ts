// Headless EditorCore public entry point (React-free, DOM-free, Three.js-free).
export { EditorCore, type EditorCoreOptions } from "./editor-core";
export { EditorInput, type EditorPointerSample, type PointerHandler, type PointerPhase } from "./editor-input";
export { type CameraViewport, EditorCamera, type EditorRenderer, EditorScene } from "./editor-scene";
export { type OwnResourceOptions, type ResourceRelease, SceneResources } from "./scene-resources";
export {
  registerBuiltinTools,
  type ToolContext,
  type ToolDefinition,
  ToolRegistry,
  type ToolSelectionMode,
  type ToolSession,
} from "./tool-session";
