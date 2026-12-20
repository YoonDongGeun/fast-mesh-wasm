// The status bar's notice that an action is permanent (#281): shown as it
// comes, until it is dismissed or has been there a while.
import { useEffect } from "react";
import { HISTORY_NOTICE_MS } from "../../app/ux/history-notice";
import { useEditor, useWorkspace } from "../../editor-core/react";

export function useHistoryNotice(): { notice: string | null; dismiss: () => void } {
  const { workspace } = useEditor();
  const shown = useWorkspace((s) => s.historyNotice);
  useEffect(() => {
    if (shown === null) {
      return;
    }
    const timer = setTimeout(() => workspace.setHistoryNotice(null), HISTORY_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [workspace, shown]);
  return { notice: shown?.text ?? null, dismiss: () => workspace.setHistoryNotice(null) };
}
