// Standardized ToolDefinition / ToolSession lifecycle manager backed by AbortSignal.
// Decouples tool open / cancel / dispose from React drawer mounting.
import type { ActiveToolId } from "../app/state/app-state";
import type { CleanupRegistry } from "./cleanup-registry";
import type { Editor } from "./editor";

export type ToolSelectionMode = "none" | "single" | "multiple";

export interface ToolContext {
  readonly editor: Editor;
  /** Aborted automatically when the tool closes, switches, cancels, or the editor disposes. */
  readonly signal: AbortSignal;
  /** Shared mesh/overlay cleanup registry owned by `editor.viewport.cleanup`. */
  readonly cleanup: CleanupRegistry;
}

export interface ToolSession {
  /** Called on explicit cancel (e.g. Escape / cancelTool) before dispose. */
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

export class ToolManager {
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

  syncActive(editor: Editor, id: ActiveToolId | null): void {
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
      cleanup: editor.viewport.cleanup,
    });
    this.#active = { definition, session, controller };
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

/** Registers standard showcase tool definitions and teardown hooks on `editor.tools`. */
export function registerBuiltinTools(editor: Editor): () => void {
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
    { id: "boolean", selection: "multiple", open: () => ({}) },
    { id: "batchBoolean", selection: "multiple", open: () => ({}) },
    { id: "collision", selection: "multiple", open: () => ({}) },
    { id: "inspect", selection: "none", open: () => ({}) },
    { id: "inspectSection", selection: "none", open: () => ({}) },
  ];
  const offs = defs.map((def) => editor.tools.register(def));
  return () => {
    for (const off of offs) {
      off();
    }
  };
}
