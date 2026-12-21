// Standardized ToolDefinition / ToolSession lifecycle manager backed by AbortSignal.
// Decouples tool open / cancel / dispose from UI mounting.
import { reportListenerError } from "../core.js";
import type { CleanupRegistry } from "./cleanup-registry.js";
import type { InputGroup } from "./input-group.js";
import type { PointerRouter } from "./pointer-router.js";

/** Selection requirement hint declared by a tool definition. */
export type ToolSelectionMode = "none" | "single" | "multiple";

/** Minimal editor surface needed by {@link ToolManager} to supply `cleanup` and optional `pointer` to tool sessions. */
export interface ToolHost {
  readonly scene: { readonly cleanup: CleanupRegistry };
  readonly pointer?: PointerRouter<any>;
}

/** Context passed to {@link ToolDefinition.open} when a tool becomes active. */
export interface ToolContext<TEditor> {
  readonly editor: TEditor;
  /** Aborted automatically when the tool closes, switches, cancels, or the editor disposes. */
  readonly signal: AbortSignal;
  /** Shared mesh/overlay cleanup registry owned by `editor.scene.cleanup`. */
  readonly cleanup: CleanupRegistry;
}

/** Lifecycle hooks returned by an opened tool. */
export interface ToolSession {
  /** Called on explicit cancel (e.g. Escape / cancelTool) before dispose. */
  cancel?(): void;
  /** Called whenever the tool closes, switches to another tool, or the editor disposes. */
  dispose?(): void;
}

/** Declarative definition of an interactive editor tool. */
export interface ToolDefinition<TToolId extends string = string, TEditor = ToolHost> {
  readonly id: TToolId;
  readonly selection?: ToolSelectionMode;
  /** Optional InputGroup automatically attached to `editor.pointer` while this tool is active. */
  readonly input?: InputGroup<any, any>;
  open(ctx: ToolContext<TEditor>): ToolSession;
}

interface ActiveToolEntry<TToolId extends string, TEditor> {
  readonly definition: ToolDefinition<TToolId, TEditor>;
  readonly session: ToolSession;
  readonly controller: AbortController;
  readonly detachInput: (() => void) | null;
}

/** Manages registered tool definitions and the active {@link ToolSession} lifecycle. */
export class ToolManager<TToolId extends string = string, TEditor extends ToolHost = ToolHost> {
  readonly #definitions = new Map<TToolId, ToolDefinition<TToolId, TEditor>>();
  readonly #listeners = new Set<() => void>();
  #active: ActiveToolEntry<TToolId, TEditor> | null = null;
  #disposed = false;

  get activeId(): TToolId | null {
    return this.#active?.definition.id ?? null;
  }

  get activeSession(): ToolSession | null {
    return this.#active?.session ?? null;
  }

  get activeSignal(): AbortSignal | null {
    return this.#active?.controller.signal ?? null;
  }

  has(id: TToolId): boolean {
    return this.#definitions.has(id);
  }

  list(): readonly ToolDefinition<TToolId, TEditor>[] {
    return [...this.#definitions.values()];
  }

  register(definition: ToolDefinition<TToolId, TEditor>): () => void {
    this.#definitions.set(definition.id, definition);
    return () => {
      if (this.#definitions.get(definition.id) === definition) {
        if (this.#active?.definition === definition) {
          this.close();
        }
        this.#definitions.delete(definition.id);
      }
    };
  }

  syncActive(editor: TEditor, id: TToolId | null): void {
    if (this.#disposed) {
      return;
    }
    if (this.#active?.definition.id === id) {
      return;
    }
    const hadActive = this.#active !== null;
    this.#teardown(false);
    if (id === null) {
      this.#notify();
      return;
    }
    const definition = this.#definitions.get(id);
    if (definition === undefined) {
      this.#notify();
      return;
    }
    const controller = new AbortController();
    let detachInput: (() => void) | null = null;
    let session: ToolSession;
    try {
      detachInput =
        definition.input !== undefined && editor.pointer !== undefined
          ? definition.input.attach(editor.pointer, controller.signal)
          : null;
      session = definition.open({
        editor,
        signal: controller.signal,
        cleanup: editor.scene.cleanup,
      });
    } catch (err) {
      try {
        detachInput?.();
      } catch (detachErr) {
        reportListenerError(detachErr);
      }
      if (!controller.signal.aborted) {
        controller.abort();
      }
      if (hadActive) {
        this.#notify();
      }
      throw err;
    }
    this.#active = { definition, session, controller, detachInput };
    this.#notify();
  }

  cancel(): void {
    if (this.#active === null) {
      return;
    }
    this.#teardown(true);
    this.#notify();
  }

  close(): void {
    if (this.#active === null) {
      return;
    }
    this.#teardown(false);
    this.#notify();
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    this.#teardown(false);
    this.#definitions.clear();
    this.#listeners.clear();
  }

  #teardown(cancelled: boolean): void {
    const current = this.#active;
    if (current === null) {
      return;
    }
    this.#active = null;
    try {
      if (cancelled) {
        try {
          current.session.cancel?.();
        } catch (err) {
          reportListenerError(err);
        }
      }
      try {
        current.session.dispose?.();
      } catch (err) {
        reportListenerError(err);
      }
    } finally {
      try {
        current.detachInput?.();
      } catch (err) {
        reportListenerError(err);
      }
      if (!current.controller.signal.aborted) {
        current.controller.abort();
      }
    }
  }

  #notify(): void {
    for (const listener of [...this.#listeners]) {
      try {
        listener();
      } catch (err) {
        reportListenerError(err);
      }
    }
  }
}
