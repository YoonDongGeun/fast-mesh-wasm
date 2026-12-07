// Headless editor-core entry point (React-free, DOM-free, Three.js-free).
export { type CleanupFn, CleanupRegistry, type TrackOverlayOptions } from "./cleanup-registry";
export { Editor, type EditorOptions } from "./editor";
export { type PointerHandler, type PointerPhase, PointerRouter, type PointerSample } from "./pointer-router";
export {
  registerBuiltinTools,
  type ToolContext,
  type ToolDefinition,
  ToolManager,
  type ToolSelectionMode,
  type ToolSession,
} from "./tool-manager";
export { CameraBridge, type CameraPort, ViewportBridge, type ViewportRenderer } from "./viewport-bridge";
