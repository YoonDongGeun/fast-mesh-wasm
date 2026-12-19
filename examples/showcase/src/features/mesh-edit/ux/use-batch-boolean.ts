// The multi-mesh boolean section's behaviour (#254): thin React view over
// `editor.commands.modeling.batchBoolean` and its shared parameter state.
import type { BooleanMethod, BooleanOp } from "fast-mesh-wasm";
import { useSelection } from "fast-mesh-wasm/react";
import type { SceneStore } from "fast-mesh-wasm/store";
import { type AppState, type Item, useSceneState } from "../../../app/state/app-state";
import { useCommandRunner, useEditor, useEditorStore } from "../../../editor-core/react";
import { batchBlocked, batchInputs } from "./batch-boolean";

export function useBatchBoolean(args: { app: AppState; store: SceneStore; items: readonly Item[] }) {
  const { app, items } = args;
  const editor = useEditor();
  const cmd = editor.commands.modeling;
  const m = useEditorStore(cmd.state, (s) => s);
  const runner = useCommandRunner(editor);
  const multi = useSceneState(app.scene, (s) => s.multi);
  const [primary] = useSelection();

  const inputs = batchInputs(multi, primary, items);
  const inputHandles = inputs.map((i) => i.mesh);
  const blocked = batchBlocked(inputs.length);
  const canExecute = cmd.batchBoolean.canExecute({ inputs: inputHandles });
  const busy = runner.busy && runner.activeId === "modeling:batch-boolean" ? (runner.activeLabel ?? "Running") : null;
  const report = m.report !== null && m.report.label === "Multi-mesh boolean" ? m.report : null;

  const run = async () => {
    if (!canExecute) {
      return;
    }
    await cmd.batchBoolean.execute({ inputs: inputHandles });
  };

  return {
    inputs,
    blocked,
    op: m.batchOp,
    setOp: (batchOp: BooleanOp) => cmd.patch({ batchOp }),
    method: m.batchMethod,
    setMethod: (batchMethod: BooleanMethod) => cmd.patch({ batchMethod }),
    keepInputs: m.batchKeepInputs,
    setKeepInputs: (batchKeepInputs: boolean) => cmd.patch({ batchKeepInputs }),
    busy,
    anyBusy: runner.busy,
    canExecute,
    report,
    run,
  };
}
