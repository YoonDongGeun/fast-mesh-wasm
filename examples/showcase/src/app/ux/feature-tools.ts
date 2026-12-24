// The tools come with the code of their features (`tools` in each
// `features/<area>/ui/<area>-chunk.ts`): each goes into the editor's toolbox as
// soon as its code is here, set as it was left the last time.
import type { Editor, ShowcaseTool, ShowcaseToolClass } from "../../editor-core";
import type { LazyChunk } from "../../shared/ux/lazy-chunk";
import { loadSettings, saveSettings } from "../../shared/ux/settings";
import { featureChunks } from "./feature-chunks";

/** What a feature's chunk may bring besides panels and layers. */
interface FeatureModule {
  readonly tools?: readonly ShowcaseToolClass[];
}

/** Gives a tool its saved settings, and saves them again as they change: its own only, the rest may be on its way. */
function keepSettings(tool: ShowcaseTool): () => void {
  tool.applySettings(loadSettings());
  let saved = JSON.stringify(tool.settings());
  return tool.subscribe(() => {
    const now = tool.settings();
    const text = JSON.stringify(now);
    if (text !== saved) {
      saved = text;
      saveSettings(now);
    }
  });
}

/** Puts a tool into the editor. */
export function addTool(editor: Editor, Tool: ShowcaseToolClass): void {
  const tool = new Tool(editor);
  for (const each of [tool, ...tool.subTools]) {
    editor.onDispose(keepSettings(each));
  }
  editor.toolbox.add(tool);
}

/**
 * Puts the features' tools into the editor, now and as their code arrives.
 * Call it before the page is drawn: then a feature's tool is there before its
 * panel shows for the first time.
 */
export function installFeatureTools(
  editor: Editor,
  chunks: Iterable<LazyChunk> = Object.values<LazyChunk>(featureChunks),
): void {
  for (const chunk of chunks) {
    const install = () => {
      const state = chunk.getSnapshot();
      if (state.status !== "ready" || editor.disposed) {
        return;
      }
      off();
      for (const Tool of (state.module as FeatureModule).tools ?? []) {
        addTool(editor, Tool);
      }
    };
    const off = chunk.subscribe(install);
    editor.onDispose(off);
    install();
  }
}
