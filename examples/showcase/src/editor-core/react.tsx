// Thin React context bridge for `Editor`.
import { createContext, type ReactNode, useContext, useEffect, useRef } from "react";
import type { Editor } from "./editor";

const EditorContext = createContext<Editor | null>(null);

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

/**
 * Registers command handlers onto `editor.commands` for the lifetime of this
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
      editor.commands.register(id, () => latestRef.current[id]?.(), ac.signal);
    }
    return () => ac.abort();
  }, [editor, key]);
}
