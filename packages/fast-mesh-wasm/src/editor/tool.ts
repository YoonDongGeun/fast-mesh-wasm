// A tool of an editor: what it is set to, the sub-tools it has, what it does
// with the pointer while it is on, and its commands. The `ToolBox` turns it on
// and off.
// Zero React, DOM, Three.js, or WebAssembly glue imports.
import type { EditorCommand } from "./command-runner.js";
import { ExternalStore } from "./external-store.js";
import type { InteractionHandler } from "./pointer-router.js";

/** What a tool says about the pointer. Its place among the other handlers is the `ToolBox`'s to give. */
export type ToolInput = Pick<
  InteractionHandler,
  "enabled" | "locksNavigation" | "onPointer" | "onTap" | "onWheel" | "onContextMenu" | "onCaptureLost"
>;

/**
 * Lives as long as the editor does, so what it is set to outlasts its being
 * closed: a store of its own settings that views may follow.
 */
export abstract class Tool<TState extends object = object> extends ExternalStore<TState> {
  abstract readonly id: string;
  /** Of these at most one is on, and only while this tool is. They have none of their own. */
  readonly subTools: readonly Tool[] = [];
  /**
   * What it does with the pointer while it is on; `"pass"` hands an event on.
   * With sub-tools, the pointer comes here only while one of them is on, and to that one first.
   */
  readonly input: ToolInput | null = null;
  /** What it does when it is told to, by name: for its panel's buttons, and for whoever goes through the tools. */
  readonly commands: Readonly<Record<string, EditorCommand<never[], unknown>>> = {};

  /** Which sub-tool to start with. `last` was on when the tool was left the last time. */
  initialSubTool(last: string | null): string | null {
    return last;
  }

  /** The tool has been turned on. `signal` aborts when it is turned off: late answers have nobody to go to then. */
  onOpen(_signal: AbortSignal): void {}

  /** The tool has been turned off; its input is gone and its signal aborted. */
  onClose(): void {}
}
