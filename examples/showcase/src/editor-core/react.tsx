// Thin React context bridge for `Editor`.
import { createContext, type ReactNode, useContext } from "react";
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
