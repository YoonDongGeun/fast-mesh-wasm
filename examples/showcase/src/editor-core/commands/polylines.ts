// Removing polylines, undoable. It is a command of the scene, as removing meshes
// is: the list has a button for it on the first screen. What else is done to
// them belongs to the polyline tool.
import { type CommandContext, defineSyncCommand, type SyncEditorCommand } from "./define-command";

export interface ScenePolylineCommands {
  readonly removePolylines: SyncEditorCommand<[ids: readonly number[]], void>;
}

export function createScenePolylineCommands(
  host: Pick<CommandContext, "store" | "document" | "runner">,
): ScenePolylineCommands {
  const there = (ids: readonly number[]) =>
    host.document.getSnapshot().polylines.filter((polyline) => ids.includes(polyline.id));

  return {
    removePolylines: defineSyncCommand({
      id: "scene:remove-polylines",
      label: "Remove Polylines",
      canExecute: (ids) => !host.runner.busy && there(ids).length > 0,
      execute: (ids) => {
        const targets = there(ids);
        if (targets.length === 0) {
          return;
        }
        const detail = targets.length === 1 ? targets[0].name : `${targets.length} polylines`;
        host.runner.runSync({ id: "scene:remove-polylines", label: "Remove Polylines", detail, changes: [] }, () =>
          host.document.removePolylines(host.store, ids),
        );
      },
    }),
  };
}
