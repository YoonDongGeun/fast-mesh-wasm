// Saving and reopening the session as a project file (issue #126): saving
// writes the session (meshes + placements + coloring/section state) through
// the File System Access picker where available, else a download; opening
// reads one back and replaces the session, once the last transaction has landed. A
// failure is kept as the panel's message and shown as a toast; cancelling
// stays silent.
import { useState } from "react";
import { createProjectPort } from "../../../editor-core/io-adapters";
import { useEditor } from "../../../editor-core/react";
import {
  collectProject,
  openProjectFile,
  parseProjectDoc,
  type ProjectDoc,
  projectFileName,
  restoreProject,
  saveProjectFile,
} from "../../../io/project";

/** The project actions and the last one's error (`null` after a success). */
export function useProjectFile(): { message: string | null; save: () => void; open: () => void } {
  const editor = useEditor();
  const [message, setMessage] = useState<string | null>(null);

  const fail = (what: string, error: unknown): void => {
    const text = `Could not ${what} the project: ${error instanceof Error ? error.message : String(error)}`;
    setMessage(text);
    // The menu that shows the message closed with the click.
    editor.view.showToast(text, "warn");
  };

  const save = async (): Promise<void> => {
    try {
      const text = JSON.stringify(collectProject(editor.store, createProjectPort(editor)));
      await saveProjectFile(text, projectFileName());
      setMessage(null);
    } catch (error) {
      fail("save", error);
    }
  };

  const replaceSession = (doc: ProjectDoc): void => {
    try {
      restoreProject(editor.store, createProjectPort(editor), doc);
      setMessage(null);
    } catch (error) {
      fail("open", error);
    }
  };

  const open = async (): Promise<void> => {
    try {
      const file = await openProjectFile();
      if (file === null) {
        return;
      }
      const doc = parseProjectDoc(await file.text());
      if (!editor.transactions.whenIdle(() => replaceSession(doc))) {
        throw new Error("an edit is in progress");
      }
    } catch (error) {
      fail("open", error);
    }
  };

  return { message, save: () => void save(), open: () => void open() };
}
