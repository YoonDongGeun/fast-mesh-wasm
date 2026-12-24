// `fast-mesh-wasm/editor`: headless editor orchestration primitives
// (Edits, CommandRunner, ToolBox, Tool, CleanupRegistry, NavigationLock, EditorScene, CameraBridge, PointerRouter,
// EditorCore).
// Free of React, DOM, three.js, and the WebAssembly glue.
export { type CleanupFn, CleanupRegistry, type TrackOverlayOptions } from "./cleanup-registry.js";
export {
  type CommandRunContext,
  CommandRunner,
  type CommandRunnerOptions,
  type CommandRunnerSnapshot,
  type CommandRunOptions,
  type EditorCommand,
} from "./command-runner.js";
export { type Edit, type EditOptions, type EditOutcome, Edits, type EditsOptions, type StepHost } from "./edits.js";
export { BaseEditorCore, type BaseEditorCoreOptions, type EditorCore } from "./editor-core.js";
export {
  CameraBridge,
  type CameraFocusBox,
  type CameraPort,
  type CameraPose,
  EditorScene,
  type ViewportRenderer,
} from "./editor-scene.js";
export {
  InputGroup,
  type InputGroupOptions,
  type SlotInteractionHandler,
} from "./input-group.js";
export { ExternalStore, type ReadableStore } from "./external-store.js";
export { NavigationLock, type ReleaseLock } from "./navigation-lock.js";
export {
  type CaptureLostReason,
  type ContextMenuSample,
  type InteractionHandler,
  type InteractionLayer,
  type PointerCaptureInfo,
  type PointerDecision,
  type PointerDispatchContext,
  type PointerHandler,
  type PointerPhase,
  type PointerRay,
  PointerRouter,
  type PointerSample,
  type TapSample,
  type ViewportRect,
  type WheelSample,
} from "./pointer-router.js";
export { Tool, type ToolInput } from "./tool.js";
export { ToolBox, type ToolBoxOptions, type ToolBoxPointer, type ToolBoxState, type ToolClass } from "./toolbox.js";
