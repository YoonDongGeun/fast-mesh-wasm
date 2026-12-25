// The tools come with the code of their features (`tools` in each
// `features/<area>/ui/<area>-chunk.ts`): each goes into the editor's toolbox as
// soon as its code is here, set as it was left the last time.
import type { Editor, ShowcaseToolClass } from "../../editor-core";
import type { LazyChunk } from "../../shared/ux/lazy-chunk";
import { featureChunks } from "./feature-chunks";
import { keepToolSettings } from "./kept-settings";

/** What a feature's chunk may bring besides panels and layers. */
interface FeatureModule {
  readonly tools?: readonly ShowcaseToolClass[];
}

/** Puts a tool into the editor. */
export function addTool(editor: Editor, Tool: ShowcaseToolClass): void {
  const tool = new Tool(editor);
  for (const each of [tool, ...tool.subTools]) {
    editor.onDispose(keepToolSettings(each));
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
