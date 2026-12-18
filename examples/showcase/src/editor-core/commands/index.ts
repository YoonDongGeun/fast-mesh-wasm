// Container wiring headless domain command modules onto `Editor` without
// creating runtime or type import cycles back to `../editor`.
import type { MeshHandle } from "fast-mesh-wasm";
import type { CommandRunner } from "fast-mesh-wasm/editor";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { AppState, Item } from "../../app/state/app-state";
import { SceneCommands } from "./scene-commands";

/** Narrow editor contract consumed by domain command modules. */
export interface CommandEditorContext {
  readonly store: SceneStore;
  readonly state: AppState;
  readonly runner: CommandRunner;
  readonly lifetime: AbortSignal;
  readonly selectedMesh: MeshHandle | null;
  readonly selectedItem: Item | null;
  readonly selectedItems: readonly Item[];
  select(mesh: MeshHandle | null, additive?: boolean): void;
}

/** Typed collection of domain command modules attached as `editor.commands`. */
export interface ShowcaseCommands {
  readonly scene: SceneCommands;
  dispose(): void;
}

/** Constructs all showcase domain command modules bound to `editor`. */
export function createShowcaseCommands(editor: CommandEditorContext): ShowcaseCommands {
  const scene = new SceneCommands(editor);
  return {
    scene,
    dispose() {
      scene.dispose();
    },
  };
}

export { SceneCommands, type SceneCommandHost } from "./scene-commands";
