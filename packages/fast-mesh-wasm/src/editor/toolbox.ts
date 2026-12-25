// Which tool of an editor is on, and which of its sub-tools. Nothing else turns
// a tool on or off, so two can never be on at the same time.
// Zero React, DOM, Three.js, or WebAssembly glue imports.
import { reportListenerError } from "../core.js";
import type { ReadableStore } from "./external-store.js";
import type { InteractionHandler } from "./pointer-router.js";
import type { Tool } from "./tool.js";

/** The names of what is on. */
export interface ToolBoxState<TToolId extends string = string> {
  readonly tool: TToolId | null;
  readonly subTool: string | null;
}

/** The class of a tool, to find the tool by. */
export type ToolClass<T extends Tool> = abstract new (...args: never[]) => T;

/** What the box needs of the editor's `PointerRouter`. */
export interface ToolBoxPointer {
  readonly dragging: boolean;
  readonly multiTouch: boolean;
  /** What a pointer holds, or `null`. */
  readonly activeCapture: object | null;
  register(handler: InteractionHandler): () => void;
}

export interface ToolBoxOptions {
  /** Where the tools get the pointer from; without it they get none. */
  readonly pointer?: ToolBoxPointer;
}

/** A tool, or a sub-tool, that is on. */
interface Running<T extends Tool> {
  readonly tool: T;
  readonly life: AbortController;
  detach: () => void;
}

/**
 * The tools of an editor, of which one is open at a time.
 *
 * `TMap` names them with their sub-tools: `{ sculpt: "inflate" | "grab"; hollow: never }`.
 * A tool is open by its name. Its class may come later (code that is loaded on
 * demand), and starts then; a tool that is only a panel has none.
 */
export class ToolBox<TMap extends object = Record<string, string>, TTool extends Tool = Tool>
  implements ReadableStore<ToolBoxState<keyof TMap & string>>
{
  readonly #pointer: ToolBoxPointer | null;
  readonly #tools = new Map<string, TTool>();
  /** The sub-tool that was on when a tool was left. */
  readonly #last = new Map<string, string | null>();
  readonly #listeners = new Set<() => void>();
  #state: ToolBoxState<keyof TMap & string> = { tool: null, subTool: null };
  #tool: Running<TTool> | null = null;
  #subTool: Running<TTool> | null = null;
  /** The open tool has yet to come, and nobody but it can say which sub-tool to start with. */
  #undecided = false;
  /** One tool is giving way to another. */
  #moving = false;
  #disposed = false;

  constructor(options: ToolBoxOptions = {}) {
    this.#pointer = options.pointer ?? null;
  }

  getSnapshot = (): ToolBoxState<keyof TMap & string> => this.#state;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** The open tool; `null` as well while its code is on its way, and for one that is only a panel. */
  get activeTool(): TTool | null {
    return this.#tool?.tool ?? null;
  }

  get activeSubTool(): TTool | null {
    return this.#subTool?.tool ?? null;
  }

  /** The tool of this class, or `null` while its code has not come. */
  get<T extends TTool>(type: ToolClass<T>): T | null {
    for (const tool of this.#tools.values()) {
      if (tool instanceof type) {
        return tool;
      }
    }
    return null;
  }

  /** The tools whose code is here. */
  list(): readonly TTool[] {
    return [...this.#tools.values()];
  }

  /** Takes in a tool. If it is the open one, it starts now. */
  add(tool: TTool): void {
    this.#assertStill("add");
    if (this.#disposed) {
      return;
    }
    if (this.#tools.has(tool.id)) {
      throw new Error(`the tool "${tool.id}" is in the box already`);
    }
    this.#tools.set(tool.id, tool);
    const { tool: open, subTool } = this.#state;
    if (open === null || open !== tool.id) {
      return;
    }
    const start = this.#undecided ? tool.initialSubTool(this.lastSubTool(open)) : subTool;
    this.#undecided = false;
    this.#move({ tool: open, subTool: start });
  }

  /**
   * Opens `tool` with this sub-tool on, or with none for `null`. Named without
   * one, a tool that is open stays as it is, and another starts with the one
   * it chooses ({@link Tool.initialSubTool}).
   */
  open<K extends keyof TMap & string>(tool: K, subTool?: (TMap[K] & string) | null): void {
    this.#assertStill("open");
    if (this.#disposed) {
      return;
    }
    const code = this.#tools.get(tool);
    const isOpen = tool === this.#state.tool;
    if (subTool === undefined) {
      if (!isOpen) {
        const start = code?.initialSubTool(this.lastSubTool(tool)) ?? null;
        this.#leaveFor({ tool, subTool: start }, code === undefined);
      }
      return;
    }
    if (code !== undefined && subTool !== null) {
      subToolOf(code, subTool);
    }
    if (isOpen && subTool === this.#state.subTool) {
      this.#undecided = false;
      return;
    }
    this.#leaveFor({ tool, subTool });
  }

  /** The sub-tool that was on when `tool` was left, or that is on now. */
  lastSubTool<K extends keyof TMap & string>(tool: K): (TMap[K] & string) | null {
    const now = tool === this.#state.tool && !this.#undecided;
    return ((now ? this.#state.subTool : this.#last.get(tool)) ?? null) as (TMap[K] & string) | null;
  }

  /** One step back: turns the sub-tool off, or else closes the tool. `false` if there was nothing to do. */
  back(): boolean {
    const { tool, subTool } = this.#state;
    if (tool === null) {
      return false;
    }
    this.#assertStill("back");
    this.#leaveFor({ tool: subTool === null ? null : tool, subTool: null });
    return true;
  }

  close(): void {
    this.#assertStill("close");
    if (this.#state.tool !== null) {
      this.#leaveFor({ tool: null, subTool: null });
    }
  }

  /** Closes what is open, and opens nothing any more. */
  dispose(): void {
    if (this.#disposed) {
      return;
    }
    try {
      this.close();
    } catch (err) {
      reportListenerError(err);
    }
    this.#disposed = true;
    this.#listeners.clear();
    this.#tools.clear();
  }

  /** From what is on to `next`. `undecided`: the tool will say which sub-tool it starts with once it is there. */
  #leaveFor(next: ToolBoxState<keyof TMap & string>, undecided = false): void {
    const { tool } = this.#state;
    if (tool !== null && tool !== next.tool) {
      this.#last.set(tool, this.lastSubTool(tool));
    }
    this.#undecided = undecided;
    this.#move(next);
  }

  /**
   * The order matters: input goes first, so that a stroke in progress ends
   * while its tool is still on; then what is left is turned off, sub-tool before
   * tool; only then does the next come, tool before sub-tool. The listeners
   * hear of it once, at the end.
   */
  #move(next: ToolBoxState<keyof TMap & string>): void {
    const errors: unknown[] = [];
    const stays = next.tool === this.#state.tool;
    this.#moving = true;
    this.#subTool?.detach();
    if (!stays || next.subTool === null) {
      this.#tool?.detach();
    }
    this.#subTool = turnOff(this.#subTool, errors);
    if (!stays) {
      this.#tool = turnOff(this.#tool, errors);
    }
    this.#state = next;
    const code = next.tool === null ? undefined : this.#tools.get(next.tool);
    if (code !== undefined) {
      try {
        this.#tool ??= turnOn(code);
        if (next.subTool !== null) {
          this.#subTool = turnOn(subToolOf(code, next.subTool));
        }
        this.#attach(this.#subTool, `${code.id}/${next.subTool}`, 1);
        if (code.subTools.length === 0 || next.subTool !== null) {
          this.#attach(this.#tool, code.id, 0);
        }
      } catch (err) {
        errors.unshift(err);
        this.#subTool = turnOff(this.#subTool, errors);
        this.#tool = turnOff(this.#tool, errors);
        this.#state = { tool: null, subTool: null };
      }
    }
    this.#moving = false;
    for (const listener of this.#listeners) {
      try {
        listener();
      } catch (err) {
        reportListenerError(err);
      }
    }
    if (errors.length > 0) {
      const [first, ...others] = errors;
      others.forEach(reportListenerError);
      throw first;
    }
  }

  /** Gives the pointer to a tool that is on, before everything that is always there. */
  #attach(running: Running<TTool> | null, id: string, priority: number): void {
    const pointer = this.#pointer;
    const input = running?.tool.input ?? null;
    if (running === null || input === null || pointer === null || running.detach !== nothing) {
      return;
    }
    const { onPointer } = input;
    const unregister = pointer.register({
      ...input,
      // What a pointer holds is not for the others: those are nobody's until it lets go.
      onPointer: (sample, ctx) =>
        ctx.isCaptured || pointer.activeCapture === null ? onPointer?.call(input, sample, ctx) : "pass",
      id,
      layer: "modal",
      priority,
      // While a gizmo is dragged or two fingers move the camera, no tool starts anything.
      enabled: () => !pointer.dragging && !pointer.multiTouch && (input.enabled?.() ?? true),
    });
    running.detach = () => {
      running.detach = nothing;
      unregister();
    };
  }

  #assertStill(what: string): void {
    if (this.#moving) {
      throw new Error(`ToolBox.${what}() was called from a tool's onOpen or onClose`);
    }
  }
}

const nothing = () => {};

function subToolOf<T extends Tool>(tool: T, id: string): T {
  const found = tool.subTools.find((t) => t.id === id);
  if (found === undefined) {
    throw new Error(`the tool "${tool.id}" has no sub-tool "${id}"`);
  }
  return found as T;
}

function turnOn<T extends Tool>(tool: T): Running<T> {
  const life = new AbortController();
  try {
    tool.onOpen(life.signal);
  } catch (err) {
    life.abort();
    throw err;
  }
  return { tool, life, detach: nothing };
}

function turnOff<T extends Tool>(running: Running<T> | null, errors: unknown[]): null {
  if (running !== null) {
    running.detach();
    running.life.abort();
    try {
      running.tool.onClose();
    } catch (err) {
      errors.push(err);
    }
  }
  return null;
}
