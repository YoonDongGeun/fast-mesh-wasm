// Headless EditorCore contract connecting a SceneStore, application state,
// PointerRouter, EditorScene, ToolManager, and AbortSignal lifetime.
// Zero React, DOM, Three.js, or WebAssembly glue imports.
import type { MeshHandle } from "../handles.js";
import type { SceneStore } from "../store/store.js";
import type { CommandRunner } from "./command-runner.js";
import type { EditorScene } from "./editor-scene.js";
import type { PointerRouter } from "./pointer-router.js";
import type { ToolManager } from "./tool-manager.js";

/**
 * Headless contract implemented by application-specific editors built on
 * `fast-mesh-wasm/editor`.
 */
export interface EditorCore<
  TState = unknown,
  TToolId extends string = string,
  TPointerOwner extends string = string,
  TPreset = string,
  TStep = unknown,
> {
  readonly store: SceneStore;
  readonly state: TState;
  readonly pointer: PointerRouter<TPointerOwner>;
  readonly scene: EditorScene<TPreset, TStep>;
  readonly tools: ToolManager<TToolId, this>;
  readonly runner?: CommandRunner;
  /** Aborted when `dispose()` runs; bind timers, listeners, and async work to this signal. */
  readonly lifetime: AbortSignal;
  readonly disposed: boolean;
  select(mesh: MeshHandle | null, additive?: boolean): void;
  clearSelection(): void;
  openTool(tool: TToolId | null): void;
  closeTool(): void;
  cancelTool(): void;
  undo(): void;
  redo(): void;
  onDispose(cleanup: () => void): void;
  dispose(): void;
}
