// Thin React context bridge for EditorCore.
import { createContext, type ReactNode, useContext } from "react";
import type { EditorCore } from "./editor-core";

const EditorContext = createContext<EditorCore | null>(null);

export function EditorProvider(props: { editor: EditorCore; children: ReactNode }) {
  return <EditorContext.Provider value={props.editor}>{props.children}</EditorContext.Provider>;
}

/** Returns the active `EditorCore`, or `null` when rendered standalone in isolated component tests. */
export function useOptionalEditor(): EditorCore | null {
  return useContext(EditorContext);
}

/** Returns the active `EditorCore`, throwing if called outside `<EditorProvider>`. */
export function useEditor(): EditorCore {
  const editor = useContext(EditorContext);
  if (editor === null) {
    throw new Error("useEditor must be used within an <EditorProvider>");
  }
  return editor;
}
