// The status bar's notice that an action is permanent (#281): shown as it
// comes, until it is dismissed or has been there a while.
import { useEffect } from "react";
import { HISTORY_NOTICE_MS } from "../../app/ux/history-notice";
import { useEditor, useView } from "../../editor-core/react";

export function useHistoryNotice(): { notice: string | null; dismiss: () => void } {
  const { view } = useEditor();
  const shown = useView((s) => s.historyNotice);
  useEffect(() => {
    if (shown === null) {
      return;
    }
    const timer = setTimeout(() => view.setHistoryNotice(null), HISTORY_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [view, shown]);
  return { notice: shown?.text ?? null, dismiss: () => view.setHistoryNotice(null) };
}
