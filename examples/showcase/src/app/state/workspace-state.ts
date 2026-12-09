// Independent external store for app shell & workspace UI state:
// active editor/tab/tool, toasts, command palette, load jobs, and history timeline UI.
import { ExternalStore, useStoreSlice } from "./external-store";
import {
  dropJobInMeta,
  moveHistoryCursorInMeta,
  pushHistoryStepInMeta,
  upsertJobInMeta,
} from "./scene-meta-slice";
import type { ActiveToolId, HistoryStackState, Job, WorkbenchTab } from "./types";

export interface WorkspaceStateSnapshot {
  readonly activeEditor: string;
  readonly activeTab: WorkbenchTab;
  readonly activeTool: ActiveToolId | null;
  readonly toast: { id: number; message: string; kind: "info" | "success" | "warn" } | null;
  readonly commandPaletteOpen: boolean;
  readonly jobs: readonly Job[];
  readonly historyStack: HistoryStackState;
  readonly historyOpen: boolean;
  readonly historyNotice: { readonly text: string } | null;
}

export function createInitialWorkspaceState(): WorkspaceStateSnapshot {
  return {
    activeEditor: "mesh",
    activeTab: "home",
    activeTool: null,
    toast: null,
    commandPaletteOpen: false,
    jobs: [],
    historyStack: { steps: [], cursor: 0 },
    historyOpen: false,
    historyNotice: null,
  };
}

export class WorkspaceState extends ExternalStore<WorkspaceStateSnapshot> {
  #nextHistoryStep = 1;
  #pendingHistoryLabel: { label: string; detail?: string } | null = null;

  constructor(initial: WorkspaceStateSnapshot = createInitialWorkspaceState()) {
    super(initial);
  }

  /** Switches the active editor workspace ("mesh", "voxel", or registered custom editors). */
  setActiveEditor(activeEditor: string): void {
    if (this.getSnapshot().activeEditor !== activeEditor) {
      this.patch({ activeEditor });
    }
  }

  /** Sets the active workspace ribbon tab (#228). */
  setActiveTab(activeTab: WorkbenchTab): void {
    if (this.getSnapshot().activeTab !== activeTab) {
      this.patch({ activeTab });
    }
  }

  /** Updates the active single-tool drawer id in the Mesh Editor (`null` when collapsed). */
  setActiveTool(activeTool: ActiveToolId | null): void {
    if (this.getSnapshot().activeTool !== activeTool) {
      this.patch({ activeTool });
    }
  }

  /** Displays a transient bottom-left action toast in the workspace. */
  showToast(message: string, kind: "info" | "success" | "warn" = "info"): void {
    const id = (this.getSnapshot().toast?.id ?? 0) + 1;
    this.patch({ toast: { id, message, kind } });
  }

  /** Dismisses the active action toast (optionally only if its id matches). */
  clearToast(id?: number): void {
    const cur = this.getSnapshot().toast;
    if (cur === null) {
      return;
    }
    if (id !== undefined && cur.id !== id) {
      return;
    }
    this.patch({ toast: null });
  }

  /** Opens or closes the Ctrl+K command search palette (#235). */
  setCommandPaletteOpen(commandPaletteOpen: boolean): void {
    if (this.getSnapshot().commandPaletteOpen !== commandPaletteOpen) {
      this.patch({ commandPaletteOpen });
    }
  }

  setJob(job: Job): void {
    this.patch({ jobs: upsertJobInMeta(this.getSnapshot().jobs, job) });
  }

  dropJob(id: number): void {
    this.patch({ jobs: dropJobInMeta(this.getSnapshot().jobs, id) });
  }

  /** Appends a labeled step to the history timeline, truncating any undone redo branch. */
  pushHistoryStep(label: string, detail?: string): void {
    this.patch({
      historyStack: pushHistoryStepInMeta(this.getSnapshot().historyStack, this.#nextHistoryStep++, label, detail),
    });
  }

  /** Moves the history timeline cursor by `delta` (`-1` on undo, `+1` on redo). */
  moveHistoryCursor(delta: number): void {
    const next = moveHistoryCursorInMeta(this.getSnapshot().historyStack, delta);
    if (next !== null) {
      this.patch({ historyStack: next });
    }
  }

  /** Clears the history timeline (e.g. when a new project resets scene history). */
  resetHistoryStack(): void {
    this.#pendingHistoryLabel = null;
    const { steps, cursor } = this.getSnapshot().historyStack;
    if (steps.length > 0 || cursor !== 0) {
      this.patch({ historyStack: { steps: [], cursor: 0 } });
    }
  }

  /** Registers an explicit label/detail override for the currently closing coalesced history step. */
  setPendingHistoryLabel(label: string, detail?: string): void {
    this.#pendingHistoryLabel = detail === undefined ? { label } : { label, detail };
  }

  /** Reads and clears any pending coalesced history step label override. */
  consumePendingHistoryLabel(): { label: string; detail?: string } | null {
    const pending = this.#pendingHistoryLabel;
    this.#pendingHistoryLabel = null;
    return pending;
  }

  /** Expands or collapses the bottom history stack tray. */
  setHistoryOpen(historyOpen: boolean): void {
    if (this.getSnapshot().historyOpen !== historyOpen) {
      this.patch({ historyOpen });
    }
  }

  /** Sets the notice of an action that cannot be undone; `null` dismisses it (#281). */
  setHistoryNotice(text: string | null): void {
    this.patch({ historyNotice: text === null ? null : { text } });
  }
}

export function useWorkspaceState<T>(store: WorkspaceState, select: (snap: WorkspaceStateSnapshot) => T): T {
  return useStoreSlice(store, select);
}
