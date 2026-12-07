// Headless editor-core entry point (React-free, DOM-free, Three.js-free),
// built on `fast-mesh-wasm/editor`.
export {
  CameraBridge,
  type CameraFocusBox,
  type CameraPort,
  type CleanupFn,
  CleanupRegistry,
  type EditorCore,
  EditorScene,
  type PointerHandler,
  type PointerPhase,
  PointerRouter,
  type PointerSample,
  type ToolContext,
  type ToolDefinition,
  type ToolHost,
  ToolManager,
  type ToolSelectionMode,
  type ToolSession,
  type TrackOverlayOptions,
  type ViewportRenderer,
} from "fast-mesh-wasm/editor";
export { Editor, type EditorOptions } from "./editor";
export { ShowcasePointerRouter } from "./pointer-router";
export {
  registerBuiltinTools,
  type ShowcaseToolContext,
  type ShowcaseToolDefinition,
  type ShowcaseToolManager,
} from "./tool-manager";
