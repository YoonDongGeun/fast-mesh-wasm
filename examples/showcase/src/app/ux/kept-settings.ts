// The settings that outlast the visit. Each store saves its own when they
// change, and leaves the others' alone: their code may still be on its way.
import type { SceneStore } from "fast-mesh-wasm/store";
import { Editor, EditorView, type ShowcaseTool } from "../../editor-core";
import { loadSettings, saveSettings, settingsFromSnapshot, type ShowcaseSettings } from "../../shared/ux/settings";

/** Saves what `read` gives each time a change of `store` has changed it. */
function saveChanges(
  store: { subscribe(listener: () => void): () => void },
  read: () => Partial<ShowcaseSettings>,
): () => void {
  let saved = JSON.stringify(read());
  return store.subscribe(() => {
    const now = read();
    const text = JSON.stringify(now);
    if (text !== saved) {
      saved = text;
      saveSettings(now);
    }
  });
}

/** Gives a tool its saved settings, and saves them again as they change. */
export function keepToolSettings(tool: ShowcaseTool): () => void {
  tool.applySettings(loadSettings());
  return saveChanges(tool, () => tool.settings());
}

/** An editor with the settings of the last visit, or those `asked` for this time. It saves them again as they change. */
export function createEditor(store: SceneStore, asked: Partial<ShowcaseSettings> = {}): Editor {
  const settings = { ...loadSettings(), ...asked };
  const editor = new Editor({ store, view: new EditorView(settings) });
  const { document, view } = editor;
  document.setCollisionMode(settings.collisionMode);
  editor.onDispose(saveChanges(view, () => settingsFromSnapshot(view.getSnapshot())));
  editor.onDispose(saveChanges(document, () => ({ collisionMode: document.getSnapshot().collisionMode })));
  return editor;
}
