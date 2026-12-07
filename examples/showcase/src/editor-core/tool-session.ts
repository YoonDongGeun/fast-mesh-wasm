// Standardized ToolDefinition / ToolSession contract & AbortSignal-backed ToolRegistry.
// Decouples tool open/cancel/dispose lifecycles from React drawer mount/unmount so
// tools clean up deterministically via `toolLifetime` AbortSignal on switch, Escape, or dispose.
import type { ActiveToolId } from "../app/state/app-state";
import type { EditorCore } from "./editor-core";
import type { SceneResources } from "./scene-resources";

export type ToolSelectionMode = "none" | "single" | "multiple";

export interface ToolContext {
  readonly editor: EditorCore;
  /** Aborted automatically when the tool closes, switches, cancels, or the editor disposes. */
  readonly signal: AbortSignal;
  /** Shared deterministic scene resource registry for registering tool overlays. */
  readonly resources: SceneResources;
}

export interface ToolSession {
  /** Called on explicit cancel (e.g. Escape / cancelTool) prior to dispose. */
  cancel?(): void;
  /** Called whenever the tool closes, switches to another tool, or the editor disposes. */
  dispose?(): void;
}

export interface ToolDefinition {
  readonly id: ActiveToolId;
  readonly selection?: ToolSelectionMode;
  open(ctx: ToolContext): ToolSession;
}

interface ActiveToolEntry {
  readonly definition: ToolDefinition;
  readonly session: ToolSession;
  readonly controller: AbortController;
}

export class ToolRegistry {
  readonly #definitions = new Map<ActiveToolId, ToolDefinition>();
  readonly #listeners = new Set<() => void>();
  #active: ActiveToolEntry | null = null;
  #disposed = false;

  get activeId(): ActiveToolId | null {
    return this.#active?.definition.id ?? null;
  }

  get activeSession(): ToolSession | null {
    return this.#active?.session ?? null;
  }

  get activeSignal(): AbortSignal | null {
    return this.#active?.controller.signal ?? null;
  }

  has(id: ActiveToolId): boolean {
    return this.#definitions.has(id);
  }

  list(): readonly ToolDefinition[] {
    return [...this.#definitions.values()];
  }

  register(definition: ToolDefinition): () => void {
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

  /**
   * Synchronizes the active session to `id` (`null` closes the current session).
   * If `id` is registered, opens a fresh session with a fresh `AbortController`.
   * Unregistered tools simply close any prior session cleanly.
   */
  syncActive(editor: EditorCore, id: ActiveToolId | null): void {
    if (this.#disposed) {
      return;
    }
    if (this.#active?.definition.id === id) {
      return;
    }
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
    const session = definition.open({
      editor,
      signal: controller.signal,
      resources: editor.scene.resources,
    });
    this.#active = { definition, session, controller };
    this.#notify();
  }

  /** Explicitly cancels the active session (invoking `cancel()` before `dispose()` + abort). */
  cancel(): void {
    if (this.#active === null) {
      return;
    }
    this.#teardown(true);
    this.#notify();
  }

  /** Closes the active session cleanly (invoking `dispose()` + abort). */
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
    if (cancelled) {
      try {
        current.session.cancel?.();
      } catch (err) {
        console.error(`ToolSession(${current.definition.id}).cancel failed:`, err);
      }
    }
    try {
      current.session.dispose?.();
    } catch (err) {
      console.error(`ToolSession(${current.definition.id}).dispose failed:`, err);
    }
    if (!current.controller.signal.aborted) {
      current.controller.abort();
    }
  }

  #notify(): void {
    for (const listener of [...this.#listeners]) {
      listener();
    }
  }
}

/**
 * Registers standard showcase tools with declarative selection metadata and
 * deterministic teardown hooks on the editor's `ToolRegistry`.
 */
export function registerBuiltinTools(editor: EditorCore): () => void {
  const defs: readonly ToolDefinition[] = [
    {
      id: "planeCut",
      selection: "single",
      open: ({ editor: ed }) => ({
        dispose: () => {
          if (ed.state.getSnapshot().planeCutPreview !== null) {
            ed.state.setPlaneCutPreview(null);
          }
        },
      }),
    },
    {
      id: "segmentCut",
      selection: "single",
      open: ({ editor: ed }) => ({
        cancel: () => {
          if (ed.state.getSnapshot().segmentCut.armed) {
            ed.state.patchSegmentCut({ armed: false });
          }
        },
        dispose: () => {
          if (ed.state.getSnapshot().segmentCut.armed) {
            ed.state.patchSegmentCut({ armed: false });
          }
        },
      }),
    },
    {
      id: "sculpt",
      selection: "single",
      open: ({ editor: ed }) => ({
        cancel: () => {
          if (ed.state.getSnapshot().sculpt !== null) {
            ed.state.setSculpt(null);
          }
          if (ed.state.getSnapshot().maskPaint) {
            ed.state.setMaskPaint(false);
          }
        },
      }),
    },
    {
      id: "faceSelect",
      selection: "single",
      open: ({ editor: ed }) => ({
        cancel: () => ed.state.disarmWave6Tools(),
      }),
    },
    {
      id: "deform",
      selection: "single",
      open: ({ editor: ed }) => ({
        cancel: () => ed.state.disarmWave6Tools(),
      }),
    },
    {
      id: "placement",
      selection: "single",
      open: ({ editor: ed }) => ({
        cancel: () => {
          if (ed.state.getSnapshot().placementTool.pick !== null) {
            ed.state.setPlacementTool({ pick: null });
          }
        },
      }),
    },
    {
      id: "align",
      selection: "multiple",
      open: ({ editor: ed }) => ({
        cancel: () => {
          const lm = ed.state.getSnapshot().alignTool.landmarks;
          if (lm?.picking === true) {
            ed.state.setAlignTool({ landmarks: { ...lm, picking: false } });
          }
        },
      }),
    },
    {
      id: "boolean",
      selection: "multiple",
      open: () => ({}),
    },
    {
      id: "batchBoolean",
      selection: "multiple",
      open: () => ({}),
    },
    {
      id: "collision",
      selection: "multiple",
      open: () => ({}),
    },
    {
      id: "inspect",
      selection: "none",
      open: () => ({}),
    },
    {
      id: "inspectSection",
      selection: "none",
      open: () => ({}),
    },
  ];
  const offs = defs.map((def) => editor.tools.register(def));
  return () => {
    for (const off of offs) {
      off();
    }
  };
}
