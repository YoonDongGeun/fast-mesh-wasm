// Undoable scene mesh lifecycle commands (`duplicate`, `mirror`, `remove`).
import type { MeshHandle } from "fast-mesh-wasm";
import { duplicateMesh, type MirrorAxis, mirrorMesh, type MirrorPlane } from "../../../engine/workbench-ops";
import { liveVertexIds } from "../../../shared/domain/mesh-verts";
import type { Item } from "../../document/editor-document";
import { mayChange } from "../../lock-guard";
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
  /** Removes those of the meshes that are not locked, and returns them. */
  readonly remove: SyncEditorCommand<[meshes?: readonly MeshHandle[]], readonly Item[] | undefined>;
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
        const step = { id: "scene:duplicate", label: "Duplicate Mesh", detail: target?.name };
        return host.runner.runSync({ ...step, changes: [] }, (ctx) => {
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
      canExecute: (_across, mesh) => !host.runner.busy && mayChange(resolveItem(mesh)),
      execute: async (across, mesh) => {
        const target = resolveItem(mesh);
        if (host.runner.busy || target === null) {
          return undefined;
        }
        const step = { id: "scene:mirror", label: "Mirror Mesh", detail: target.name };
        return host.runner.run({ ...step, changes: [target.mesh] }, async (ctx) => {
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
        const items = resolveItems(meshes);
        const unlocked = items.filter((item) => !item.locked);
        // When all are locked it is asked for them all, and refused with the reason.
        const targets = unlocked.length > 0 ? unlocked : items;
        if (host.runner.busy || targets.length === 0) {
          return undefined;
        }
        const label = targets.length === 1 ? "Remove Mesh" : `Remove ${targets.length} Meshes`;
        const detail = targets.length === 1 ? targets[0].name : `${targets.length} items`;
        const changes = targets.map((item) => item.mesh);
        return host.runner.runSync({ id: "scene:remove", label, detail, changes }, () => {
          // What was asked for before this command may have taken some already.
          const removed = changes.flatMap((mesh) => host.document.itemOf(mesh) ?? []);
          for (const item of removed) {
            host.document.removeMesh(host.store, item, { undoable: true });
          }
          return removed;
        });
      },
    }),
  };
}
