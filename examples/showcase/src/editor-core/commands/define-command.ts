// Lightweight headless command definition helpers and narrow `CommandContext`
// shared across all `editor-core/commands/` domain modules (zero legacy monolithic state).
import type { MeshHandle } from "fast-mesh-wasm";
import type { CommandRunner, EditorCommand } from "fast-mesh-wasm/editor";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { EditorDocument, Item } from "../document/editor-document";
import type { EditorTools } from "../state/editor-tools";
import type { EditorView } from "../state/editor-view";
import type { EditorWorkspace } from "../state/editor-workspace";

/** Narrow editor contract consumed by headless domain command modules. */
export interface CommandContext {
  readonly store: SceneStore;
  readonly document: EditorDocument;
  readonly view: EditorView;
  readonly workspace: EditorWorkspace;
  readonly toolState: EditorTools;
  readonly runner: CommandRunner;
  readonly lifetime: AbortSignal;
  readonly selectedMesh: MeshHandle | null;
  readonly selectedItem: Item | null;
  readonly selectedItems: readonly Item[];
  select(mesh: MeshHandle | null, additive?: boolean): void;
}

/** Synchronous specialization of `EditorCommand`, strictly assignable to `EditorCommand`. */
export interface SyncEditorCommand<TArgs extends readonly unknown[] = [], TResult = void>
  extends EditorCommand<TArgs, TResult> {
  execute(...args: TArgs): TResult;
}

/** Asynchronous specialization of `EditorCommand`, strictly assignable to `EditorCommand`. */
export interface AsyncEditorCommand<TArgs extends readonly unknown[] = [], TResult = void>
  extends EditorCommand<TArgs, TResult> {
  execute(...args: TArgs): Promise<TResult>;
}

/** Declares a strongly-typed synchronous editor command. */
export function defineSyncCommand<TArgs extends readonly unknown[] = [], TResult = void>(
  command: SyncEditorCommand<TArgs, TResult>,
): SyncEditorCommand<TArgs, TResult> {
  return command;
}

/** Declares a strongly-typed asynchronous editor command. */
export function defineAsyncCommand<TArgs extends readonly unknown[] = [], TResult = void>(
  command: AsyncEditorCommand<TArgs, TResult>,
): AsyncEditorCommand<TArgs, TResult> {
  return command;
}
