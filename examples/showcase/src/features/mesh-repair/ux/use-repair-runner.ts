// Thin React bridge over `editor.runner` and `editor.commands.repair.state`
// for the repair panel's busy label, report line, Mesh Healer delta, and
// external-change invalidation. Undo/redo and mesh removal are cleared
// directly by `RepairCommands`; this hook tracks `repair:*` runner activity
// synchronously so a command's own triangle/vertex notifications keep its report.
import type { MeshHandle } from "fast-mesh-wasm";
import { useCallback, useEffect, useRef } from "react";
import { inspect } from "../../../app/state/readouts";
import type { HealerDeltaLine, RepairReportLine } from "../../../editor-core/commands/repair-commands";
import { useCommandRunner, useEditor, useEditorStore } from "../../../editor-core/react";

export type { HealerDeltaLine, RepairReportLine };

/** How long after an op its own triangle change may still arrive (it has none when nothing changed). */
const OWN_CHANGE_MS = 1000;

export function useRepairRunner(mesh: MeshHandle | null) {
  const editor = useEditor();
  const cmd = editor.commands.repair;
  const runnerSnap = useCommandRunner(editor);
  const repairSnap = useEditorStore(cmd.state, (s) => s);
  const own = useRef<{ pending: boolean; active: boolean; timer?: ReturnType<typeof setTimeout> }>({
    pending: false,
    active: false,
  });

  useEffect(() => {
    const sync = () => {
      const snap = editor.runner.getSnapshot();
      const isRepair = snap.busy && (snap.activeId?.startsWith("repair:") ?? false);
      if (isRepair) {
        clearTimeout(own.current.timer);
        own.current.pending = true;
        own.current.active = true;
      } else if (own.current.active && !snap.busy) {
        own.current.active = false;
        if (own.current.pending) {
          own.current.timer = setTimeout(() => {
            own.current.pending = false;
          }, OWN_CHANGE_MS);
        }
      }
    };
    sync();
    const unsub = editor.runner.subscribe(sync);
    return () => {
      unsub();
      clearTimeout(own.current.timer);
    };
  }, [editor]);

  /** A triangle change of the panel's mesh arrived: the op's own keeps its report, any other clears it. */
  const noteTriangleChange = useCallback(() => {
    const snap = editor.runner.getSnapshot();
    const inRepair = snap.busy && (snap.activeId?.startsWith("repair:") ?? false);
    if (inRepair || own.current.pending) {
      own.current.pending = false;
    } else {
      cmd.clearReport();
    }
  }, [editor, cmd]);

  /** Shows `line` as the report for `target`. */
  const showReport = useCallback(
    (target: MeshHandle, line: string, failed: boolean) => {
      cmd.showReport(target, line, failed);
    },
    [cmd],
  );

  const setHealerDelta = useCallback(
    (delta: HealerDeltaLine | null) => {
      cmd.patch({ healerDelta: delta });
    },
    [cmd],
  );

  /**
   * Runs `body` on the panel's mesh through `editor.runner` (one busy op at a
   * time). `body` shows its own report; a throw shows `failure(message)` instead.
   */
  const runGuarded = async (
    label: string,
    body: (target: MeshHandle) => Promise<void>,
    failure: (message: string) => string,
    id = "repair:panel",
  ) => {
    if (mesh === null || editor.runner.busy) {
      return;
    }
    const target = mesh;
    clearTimeout(own.current.timer);
    own.current.pending = true;
    await editor.runner.run(
      {
        id,
        label,
        onError: (err) => {
          showReport(target, failure(err instanceof Error ? err.message : String(err)), true);
        },
      },
      async () => {
        inspect.repair.busy = label;
        try {
          await body(target);
        } finally {
          if (inspect.repair.busy === label) {
            inspect.repair.busy = null;
          }
          if (own.current.pending) {
            own.current.timer = setTimeout(() => {
              own.current.pending = false;
            }, OWN_CHANGE_MS);
          }
        }
      },
    );
  };

  /** Runs `action` as the busy op and shows the line it returns (or `<label> failed: ...`). */
  const runBusy = (label: string, action: () => Promise<string>) =>
    runGuarded(
      label,
      async (target) => {
        const line = await action();
        showReport(target, line, false);
      },
      (message) => `${label} failed: ${message}`,
    );

  const busy = runnerSnap.busy ? (runnerSnap.activeLabel ?? "Running") : null;
  return {
    busy,
    report: repairSnap.report,
    healerDelta: repairSnap.healerDelta,
    setHealerDelta,
    noteTriangleChange,
    showReport,
    runGuarded,
    runBusy,
  };
}

export type RepairRunner = ReturnType<typeof useRepairRunner>;
