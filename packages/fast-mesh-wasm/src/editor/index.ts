// `fast-mesh-wasm/editor`: headless editor orchestration primitives
// (CleanupRegistry, EditorScene, CameraBridge, PointerRouter, ToolManager, EditorCore).
// Free of React, DOM, three.js, and the WebAssembly glue.
export { type CleanupFn, CleanupRegistry, type TrackOverlayOptions } from "./cleanup-registry.js";
export type { EditorCore } from "./editor-core.js";
export {
  CameraBridge,
  type CameraFocusBox,
  type CameraPort,
  EditorScene,
  type ViewportRenderer,
} from "./editor-scene.js";
export { type PointerHandler, type PointerPhase, PointerRouter, type PointerSample } from "./pointer-router.js";
export {
  type ToolContext,
  type ToolDefinition,
  type ToolHost,
  ToolManager,
  type ToolSelectionMode,
  type ToolSession,
} from "./tool-manager.js";
