// How the palette, a menu or a key asks something of a panel: by the name the
// panel gave it. If the panel is not there yet, its tool is opened, and the
// panel does it once it is. No React, Three.js, or DOM.
import type { ToolId } from "./tool-catalog";

/** Shared palette command item descriptor consumable by features without importing shell/. */
export interface CommandPaletteItem {
  id: string;
  title: string;
  category: "Tab" | "Tool" | "Shading" | "Camera" | "Object" | "Action";
  keywords: string;
  shortcut?: string;
  disabled?: boolean;
  run: () => void;
}

export interface DispatchCommandOptions {
  /** Drawer tool to open when the command handler is not yet mounted. */
  readonly openTool?: ToolId;
  /** Maximum time in ms to wait for delayed handler registration (default: 5000). */
  readonly timeoutMs?: number;
}

const DEFAULT_DEFER_TIMEOUT_MS = 5000;

interface PendingCommand {
  readonly id: string;
  readonly timer: ReturnType<typeof setTimeout>;
}

/**
 * Per-Editor command dispatch bus supporting immediate execution as well as
 * one-shot deferred execution when a target drawer/panel mounts asynchronously.
 */
export class CommandBus {
  readonly #openTool?: (tool: ToolId) => void;
  readonly #handlers = new Map<string, () => void>();
  readonly #abortCleanups = new Map<() => void, () => void>();
  #pending: PendingCommand | null = null;
  #disposed = false;

  constructor(openTool?: (tool: ToolId) => void) {
    this.#openTool = openTool;
  }

  /** Registers a handler for `id` and fires immediately if `id` is currently pending. */
  register(id: string, handler: () => void, signal?: AbortSignal): () => void {
    if (this.#disposed || signal?.aborted) {
      return () => {};
    }
    this.#handlers.set(id, handler);

    let removed = false;
    const unregister = () => {
      if (removed) {
        return;
      }
      removed = true;
      if (this.#handlers.get(id) === handler) {
        this.#handlers.delete(id);
      }
      const detachAbort = this.#abortCleanups.get(unregister);
      if (detachAbort !== undefined) {
        detachAbort();
        this.#abortCleanups.delete(unregister);
      }
    };

    if (signal !== undefined) {
      const onAbort = () => unregister();
      signal.addEventListener("abort", onAbort, { once: true });
      this.#abortCleanups.set(unregister, () => signal.removeEventListener("abort", onAbort));
    }

    if (this.#pending !== null && this.#pending.id === id) {
      const pending = this.#pending;
      this.#pending = null;
      clearTimeout(pending.timer);
      handler();
    }

    return unregister;
  }

  /**
   * Dispatches `id` immediately if registered, or opens `options.openTool` and
   * queues one-shot deferred execution until registration or `timeoutMs` expiry.
   */
  dispatch(id: string, options?: DispatchCommandOptions): boolean {
    if (this.#disposed) {
      return false;
    }
    this.clearPending();

    const existing = this.#handlers.get(id);
    if (existing !== undefined) {
      existing();
      return true;
    }

    if (options === undefined || (options.openTool === undefined && options.timeoutMs === undefined)) {
      return false;
    }

    if (options.openTool !== undefined) {
      this.#openTool?.(options.openTool);
    }

    const timeoutMs = options.timeoutMs ?? DEFAULT_DEFER_TIMEOUT_MS;
    const timer = setTimeout(() => {
      if (this.#pending?.id === id && this.#pending.timer === timer) {
        this.#pending = null;
      }
    }, timeoutMs);
    this.#pending = { id, timer };
    return true;
  }

  has(id: string): boolean {
    return this.#handlers.has(id);
  }

  clearPending(): void {
    if (this.#pending !== null) {
      clearTimeout(this.#pending.timer);
      this.#pending = null;
    }
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    this.clearPending();
    for (const detach of this.#abortCleanups.values()) {
      detach();
    }
    this.#abortCleanups.clear();
    this.#handlers.clear();
  }
}
