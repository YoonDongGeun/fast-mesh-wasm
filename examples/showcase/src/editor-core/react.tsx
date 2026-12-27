// Thin React context bridge for `Editor` and its headless domain stores.
import type { MeshHandle } from "fast-mesh-wasm";
import type { CommandRunnerSnapshot, ReadableStore, ToolClass } from "fast-mesh-wasm/editor";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import type { EditorDocumentSnapshot, Item } from "./document/types";
import type { Editor } from "./editor";
import {
  type EditorTool,
  type EditorToolBox,
  toolHint,
  toolTarget,
  type ToolViewport,
  toolViewport,
} from "./editor-tool";
import type { EditorViewSnapshot } from "./state/editor-view";
import type { ToolId, ToolMap } from "./tool-catalog";

const EditorContext = createContext<Editor | null>(null);

const IDLE_RUNNER_SNAPSHOT: CommandRunnerSnapshot = Object.freeze({
  busy: false,
  activeId: null,
  activeLabel: null,
  lastError: null,
});

const noopSubscribe = () => () => {};

/** Subscribes a React component to a selected slice of any `ReadableStore`. */
export function useStoreSlice<T, S>(store: ReadableStore<T>, select: (snap: T) => S): S {
  const getSlice = () => select(store.getSnapshot());
  return useSyncExternalStore(store.subscribe, getSlice, getSlice);
}

export function EditorProvider(props: { editor: Editor; children?: ReactNode }) {
  return <EditorContext.Provider value={props.editor}>{props.children}</EditorContext.Provider>;
}

/** Returns the active `Editor`, throwing if called outside `<EditorProvider>`. */
export function useEditor(): Editor {
  const editor = useContext(EditorContext);
  if (editor === null) {
    throw new Error("useEditor must be used within an <EditorProvider>");
  }
  return editor;
}

/** Subscribes to a selected slice of `editor.document`. */
export function useDocument<S>(select: (snap: EditorDocumentSnapshot) => S): S {
  return useStoreSlice(useEditor().document, select);
}

/** Subscribes to a selected slice of `editor.view`. */
export function useView<S>(select: (snap: EditorViewSnapshot) => S): S {
  return useStoreSlice(useEditor().view, select);
}

/** The selected mesh. */
export function useSelectedItem(): Item | null {
  const mesh = useStoreSlice(useEditor().store, (s) => s.selection);
  return useDocument(({ items }) => items.find((item) => item.mesh === mesh) ?? null);
}

/** The mesh the panels are about: the selected one, or else the first. */
export function useWorkItem(): Item | null {
  const first = useDocument(({ items }) => items[0] ?? null);
  return useSelectedItem() ?? first;
}

/**
 * The tool of this class. For the panel and the layers of a tool it is always
 * there: they come with the same code. Its panel follows it by `useToolPanel`,
 * a layer by `useStoreSlice(tool, …)`.
 */
export function useTool<T extends EditorTool>(type: ToolClass<T>): T {
  const tool = useEditor().toolbox.get(type);
  if (tool === null) {
    throw new Error(`the tool of ${type.name} is not in the editor's toolbox`);
  }
  return tool;
}

/**
 * The state of a tool, for the panel of it. That is drawn again also when the
 * document, the selection or the runner changes: those are what the tool goes
 * by when it says what it works on, and whether its commands are of use.
 */
export function useToolPanel<S>(tool: ReadableStore<S>): S {
  const editor = useEditor();
  useDocument((s) => s);
  useStoreSlice(editor.store, (s) => s.selection);
  useCommandRunner(editor);
  return useStoreSlice(tool, (s) => s);
}

/** Which sub-tool of `tool` is on; `null` for none, and while another tool is open. */
export function useSubTool<K extends ToolId>(tool: K): ToolMap[K] | null {
  return useStoreSlice(useEditor().toolbox, (s) => (s.tool === tool ? (s.subTool as ToolMap[K] | null) : null));
}

/** How the viewport differs from usual while the present tool is on. */
export function useToolViewport(): ToolViewport {
  const { toolbox } = useEditor();
  const on = useStoreSlice(toolbox, (s) => s);
  return useMemo(() => toolViewport(toolbox), [toolbox, on]);
}

/** What the pointer does now, as the present tool says it; `null` when it says nothing. */
export function useToolHint(coarse: boolean): string | null {
  return usePresentTool((toolbox) => toolHint(toolbox, coarse));
}

/** The mesh whose surface the present tool works on; `null` when it has none. */
export function useToolTarget(): MeshHandle | null {
  return usePresentTool(toolTarget);
}

/** What the present tool says, as it says it now: `read` must return the same for as long as nothing changed. */
function usePresentTool<S>(read: (toolbox: EditorToolBox) => S): S {
  const { document, store, toolbox } = useEditor();
  const on = useStoreSlice(toolbox, (s) => s);
  const subscribe = useCallback(
    (listener: () => void) => {
      // It may go by what is selected.
      const off = [toolbox.activeTool, toolbox.activeSubTool, document, store].map((from) => from?.subscribe(listener));
      return () => off.forEach((stop) => stop?.());
    },
    [document, store, toolbox, on],
  );
  const getSaid = () => read(toolbox);
  return useSyncExternalStore(subscribe, getSaid, getSaid);
}

/** Unlocks a mesh: what a `LockedNote` offers. `null` while a command runs, for none can come of it then. */
export function useUnlock(): ((item: Item) => void) | null {
  const editor = useEditor();
  const { busy } = useCommandRunner(editor);
  return busy ? null : (item) => editor.commands.setLocked.execute(false, [item.mesh]);
}

/** Subscribes to `editor.runner` state (falling back to idle when `editor` is absent). */
export function useCommandRunner(editor?: Editor | null): CommandRunnerSnapshot {
  const contextEditor = useContext(EditorContext);
  const target = editor !== undefined ? editor : contextEditor;
  const subscribe = useCallback(
    (listener: () => void) => (target ? target.runner.subscribe(listener) : noopSubscribe()),
    [target],
  );
  const getSnapshot = useCallback(
    () => (target ? target.runner.getSnapshot() : IDLE_RUNNER_SNAPSHOT),
    [target],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * Registers command handlers onto `editor.commandBus` for the lifetime of this
 * component while keeping the latest closures via ref (no re-registration churn).
 */
export function useRegisterCommands(handlers: Readonly<Record<string, () => void>>): void {
  const editor = useEditor();
  const latestRef = useRef(handlers);
  latestRef.current = handlers;
  const key = Object.keys(handlers).sort().join("|");
  useEffect(() => {
    if (key.length === 0) {
      return;
    }
    const ac = new AbortController();
    for (const id of Object.keys(latestRef.current)) {
      editor.commandBus.register(id, () => latestRef.current[id]?.(), ac.signal);
    }
    return () => ac.abort();
  }, [editor, key]);
}
