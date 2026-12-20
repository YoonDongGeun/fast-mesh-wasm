// Saving and reopening the session as a project file (issue #126): saving
// writes the session (meshes + placements + coloring/section state) through
// the File System Access picker where available, else a download; opening
// reads one back and replaces the session. A failure is kept as the panel's
// message; cancelling stays silent.
import { useScene } from "fast-mesh-wasm/react";
import { useState } from "react";
import { useEditor } from "../../../editor-core/react";
import type { ProjectAppPort } from "../../../io/ports";
import {
  collectProject,
  openProjectFile,
  parseProjectDoc,
  projectFileName,
  restoreProject,
  saveProjectFile,
} from "../../../io/project";

/** The project actions and the last one's error (`null` after a success). */
export function useProjectFile(): { message: string | null; save: () => void; open: () => void } {
  const { document, view } = useEditor();
  const store = useScene();
  const [message, setMessage] = useState<string | null>(null);

  const projectPort = (): ProjectAppPort => ({
    getSnapshot: () => {
      const d = document.getSnapshot();
      const v = view.getSnapshot();
      return {
        items: d.items,
        wireframe: v.wireframe,
        edgeSoftness: v.edgeSoftness,
        units: v.units,
        polylines: d.polylines,
      };
    },
    addMesh: (s, loaded, opts) => document.addMesh(s, loaded, opts),
    removeMesh: (s, item, opts) => document.removeMesh(s, item, opts),
    setItemColor: (m, c) => document.setItemColor(m, c),
    setMulti: (m) => document.setMulti(m),
    setWireframe: (on) => view.setWireframe(on),
    setEdgeSoftness: (w) => view.setEdgeSoftness(w),
    setProjectUnits: (u) => view.setProjectUnits(u),
    resetPolylines: (p) => document.resetPolylines(p),
    newPolylineId: () => document.newPolylineId(),
  });

  const save = (): void => {
    void (async () => {
      try {
        const text = JSON.stringify(collectProject(store, projectPort()));
        await saveProjectFile(text, projectFileName());
        setMessage(null);
      } catch (error) {
        setMessage(`Could not save the project: ${error instanceof Error ? error.message : String(error)}`);
      }
    })();
  };

  const open = (): void => {
    void (async () => {
      try {
        const file = await openProjectFile();
        if (file === null) {
          return;
        }
        restoreProject(store, projectPort(), parseProjectDoc(await file.text()));
        setMessage(null);
      } catch (error) {
        setMessage(`Could not open the project: ${error instanceof Error ? error.message : String(error)}`);
      }
    })();
  };

  return { message, save, open };
}
