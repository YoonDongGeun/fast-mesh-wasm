// Undoable scene mesh lifecycle commands (`duplicate`, `mirror`, `remove`).
import type { MeshHandle } from "fast-mesh-wasm";
import { duplicateMesh, type MirrorAxis, mirrorMesh, type MirrorPlane } from "../../../engine/workbench-ops";
import { liveVertexIds } from "../../../shared/domain/mesh-verts";
import type { Item } from "../../document/editor-document";
import {
  type AsyncEditorCommand,
  type CommandContext,
  defineAsyncCommand,
  defineSyncCommand,
  type SyncEditorCommand,
} from "../define-command";

interface SceneLifecycleDeps {
  readonly host: Pick<CommandContext, "store" | "document" | "runner">;
  resolveItem(mesh?: MeshHandle): Item | null;
  resolveItems(meshes?: readonly MeshHandle[]): Item[];
}

export interface SceneLifecycleCommands {
  readonly duplicate: SyncEditorCommand<[mesh?: MeshHandle], Item | undefined>;
  readonly mirror: AsyncEditorCommand<[across: MirrorAxis | MirrorPlane, mesh?: MeshHandle], boolean | undefined>;
  readonly remove: SyncEditorCommand<[meshes?: readonly MeshHandle[]], void>;
}

export function createSceneLifecycleCommands(deps: SceneLifecycleDeps): SceneLifecycleCommands {
  const { host, resolveItem, resolveItems } = deps;

  return {
    duplicate: defineSyncCommand({
      id: "scene:duplicate",
      label: "Duplicate Mesh",
      canExecute: (mesh) => !host.runner.busy && resolveItem(mesh) !== null,
      execute: (mesh) => {
        const target = resolveItem(mesh);
        return host.runner.runSync({ id: "scene:duplicate", label: "Duplicate Mesh", detail: target?.name }, (ctx) => {
          const item = target === null ? undefined : host.document.itemOf(target.mesh);
          if (item === undefined) {
            ctx.markNoOp();
            return undefined;
          }
          return duplicateMesh(host.store, host.document, item) as Item;
        });
      },
    }),

    mirror: defineAsyncCommand({
      id: "scene:mirror",
      label: "Mirror Mesh",
      canExecute: (_across, mesh) => {
        const target = resolveItem(mesh);
        return !host.runner.busy && target !== null && !target.locked;
      },
      execute: async (across, mesh) => {
        const target = resolveItem(mesh);
        if (host.runner.busy || target === null || target.locked) {
          return undefined;
        }
        return host.runner.run({ id: "scene:mirror", label: "Mirror Mesh", detail: target.name }, async (ctx) => {
          const views = host.store.scene.views(target.mesh);
          if (liveVertexIds(Math.floor(views.positions().length / 3), views.indices()).length === 0) {
            ctx.markNoOp();
            return undefined;
          }
          await mirrorMesh(host.store, target.mesh, across);
          return ctx.signal.aborted ? undefined : true;
        });
      },
    }),

    remove: defineSyncCommand({
      id: "scene:remove",
      label: "Remove Mesh",
      canExecute: (meshes) => !host.runner.busy && resolveItems(meshes).some((item) => !item.locked),
      execute: (meshes) => {
        const unlocked = resolveItems(meshes).filter((item) => !item.locked);
        if (host.runner.busy || unlocked.length === 0) {
          return;
        }
        const label = unlocked.length === 1 ? "Remove Mesh" : `Remove ${unlocked.length} Meshes`;
        const detail = unlocked.length === 1 ? unlocked[0].name : `${unlocked.length} items`;
        host.runner.runSync({ id: "scene:remove", label, detail }, () => {
          for (const { mesh } of unlocked) {
            const item = host.document.itemOf(mesh);
            if (item !== undefined && !item.locked) {
              host.document.removeMesh(host.store, item, { undoable: true });
            }
          }
        });
      },
    }),
  };
}
