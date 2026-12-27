// The commands that belong to no tool: they are about the meshes as objects, whichever
// tool is open. Their names, colours, locks and groups, whether they show, copying,
// mirroring and removing them; and removing polylines. A tool has its own in its class.
import type { MeshHandle } from "fast-mesh-wasm";
import type { MirrorAxis, MirrorPlane } from "../../engine/workbench-ops";
import type { Item } from "../document/editor-document";
import type { DiagnosticShadingMode } from "../state/types";
import type { AsyncEditorCommand, CommandContext, SyncEditorCommand } from "./define-command";
import { createSceneGroupCommands } from "./groups";
import { createSceneLifecycleCommands } from "./lifecycle";
import { createSceneMetadataCommands } from "./metadata";
import { createScenePolylineCommands } from "./polylines";
import { createSceneVisibilityCommands } from "./visibility";

/** Narrow structural host satisfied by `Editor`. */
export type SceneCommandHost = Pick<
  CommandContext,
  "store" | "document" | "runner" | "selectedMesh" | "selectedItem" | "selectedItems" | "select"
>;

export class SceneCommands {
  readonly rename: SyncEditorCommand<[name: string, mesh?: MeshHandle], void>;
  readonly setLocked: SyncEditorCommand<[locked: boolean, meshes?: readonly MeshHandle[]], void>;
  readonly setColor: SyncEditorCommand<[color: number, mesh?: MeshHandle], void>;
  readonly setShadingOverride: SyncEditorCommand<[mode: DiagnosticShadingMode | null, mesh?: MeshHandle], void>;
  readonly duplicate: SyncEditorCommand<[mesh?: MeshHandle], Item | undefined>;
  readonly mirror: AsyncEditorCommand<[across: MirrorAxis | MirrorPlane, mesh?: MeshHandle], boolean | undefined>;
  readonly remove: SyncEditorCommand<[meshes?: readonly MeshHandle[]], readonly Item[] | undefined>;
  readonly createGroup: SyncEditorCommand<[name: string, members: readonly MeshHandle[]], void>;
  readonly createAnalyzeGroup: SyncEditorCommand<[members: readonly MeshHandle[]], string | undefined>;
  readonly addToGroup: SyncEditorCommand<[id: number, members: readonly MeshHandle[]], void>;
  readonly renameGroup: SyncEditorCommand<[id: number, name: string], void>;
  readonly removeGroup: SyncEditorCommand<[id: number], void>;
  readonly toggleVisible: SyncEditorCommand<[mesh?: MeshHandle], void>;
  readonly isolate: SyncEditorCommand<[meshes?: readonly MeshHandle[]], void>;
  readonly showAll: SyncEditorCommand<[], void>;
  readonly removePolylines: SyncEditorCommand<[ids: readonly number[]], void>;

  constructor(host: SceneCommandHost) {
    const deps = {
      host,
      resolveItem: (mesh?: MeshHandle): Item | null => {
        if (mesh !== undefined) {
          return host.document.getSnapshot().items.find((i) => i.mesh === mesh) ?? null;
        }
        return host.selectedItem;
      },
      resolveItems: (meshes?: readonly MeshHandle[]): Item[] => {
        if (meshes === undefined) {
          return [...host.selectedItems];
        }
        if (meshes.length === 0) {
          return [];
        }
        const byMesh = new Map<MeshHandle, Item>();
        for (const item of host.document.getSnapshot().items) {
          byMesh.set(item.mesh, item);
        }
        const out: Item[] = [];
        const seen = new Set<MeshHandle>();
        for (const handle of meshes) {
          if (seen.has(handle)) {
            continue;
          }
          const item = byMesh.get(handle);
          if (item !== undefined) {
            seen.add(handle);
            out.push(item);
          }
        }
        return out;
      },
    };

    const metadata = createSceneMetadataCommands(deps);
    const lifecycle = createSceneLifecycleCommands(deps);
    const groups = createSceneGroupCommands(deps);
    const visibility = createSceneVisibilityCommands(deps);

    this.rename = metadata.rename;
    this.setLocked = metadata.setLocked;
    this.setColor = metadata.setColor;
    this.setShadingOverride = metadata.setShadingOverride;
    this.duplicate = lifecycle.duplicate;
    this.mirror = lifecycle.mirror;
    this.remove = lifecycle.remove;
    this.createGroup = groups.createGroup;
    this.createAnalyzeGroup = groups.createAnalyzeGroup;
    this.addToGroup = groups.addToGroup;
    this.renameGroup = groups.renameGroup;
    this.removeGroup = groups.removeGroup;
    this.toggleVisible = visibility.toggleVisible;
    this.isolate = visibility.isolate;
    this.showAll = visibility.showAll;
    this.removePolylines = createScenePolylineCommands(host).removePolylines;
  }
}
