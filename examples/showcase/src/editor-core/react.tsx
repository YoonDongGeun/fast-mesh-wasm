// Thin React context bridge for `Editor`.
import type { CommandRunnerSnapshot } from "fast-mesh-wasm/editor";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useSyncExternalStore } from "react";
import { type ReadableStore, useStoreSlice } from "../app/state/external-store";
import type { Editor } from "./editor";

const EditorContext = createContext<Editor | null>(null);

const IDLE_RUNNER_SNAPSHOT: CommandRunnerSnapshot = Object.freeze({
  busy: false,
  activeId: null,
  activeLabel: null,
  lastError: null,
});

const noopSubscribe = () => () => {};

export function EditorProvider(props: { editor: Editor; children?: ReactNode }) {
  return <EditorContext.Provider value={props.editor}>{props.children}</EditorContext.Provider>;
}

/** Returns the active `Editor`, or `null` when rendered standalone in isolated component tests. */
export function useOptionalEditor(): Editor | null {
  return useContext(EditorContext);
}

/** Returns the active `Editor`, throwing if called outside `<EditorProvider>`. */
export function useEditor(): Editor {
  const editor = useContext(EditorContext);
  if (editor === null) {
    throw new Error("useEditor must be used within an <EditorProvider>");
  }
  return editor;
}

/** Subscribes to `editor.runner` state (falling back to idle when `editor` is absent). */
export function useCommandRunner(editor?: Editor | null): CommandRunnerSnapshot {
  const contextEditor = useOptionalEditor();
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

/** Subscribes a React component to a selected slice of any `ReadableStore`. */
export function useEditorStore<T, S>(store: ReadableStore<T>, select: (snap: T) => S): S {
  return useStoreSlice(store, select);
}

/**
 * Registers command handlers onto `editor.commandBus` for the lifetime of this
 * component while keeping the latest closures via ref (no re-registration churn).
 */
export function useRegisterCommands(handlers: Readonly<Record<string, () => void>>): void {
  const editor = useOptionalEditor();
  const latestRef = useRef(handlers);
  latestRef.current = handlers;
  const key = Object.keys(handlers).sort().join("|");
  useEffect(() => {
    if (editor === null || editor === undefined || key.length === 0) {
      return;
    }
    const ac = new AbortController();
    for (const id of Object.keys(latestRef.current)) {
      editor.commandBus.register(id, () => latestRef.current[id]?.(), ac.signal);
    }
    return () => ac.abort();
  }, [editor, key]);
}
