// A tool's sub-tools as cards. The one that is on is pressed, with what it does
// below, and pressing it turns it off.
import type { ReactNode } from "react";
import { useEditor, useSubTool } from "../../../editor-core/react";
import type { ToolId, ToolMap } from "../../../editor-core/tool-catalog";

export interface SubToolCard<K extends ToolId> {
  readonly id: ToolMap[K];
  readonly label: string;
  readonly title: string;
  /** The lines of its icon, in a square of 24. */
  readonly icon: ReactNode;
}

export function SubToolCards<K extends "inspect" | "inspectSection">(props: {
  tool: K;
  cards: readonly SubToolCard<K>[];
}) {
  const { tool, cards } = props;
  const editor = useEditor();
  const on = useSubTool(tool);
  const card = cards.find(({ id }) => id === on);
  return (
    <>
      <div
        className={`inspect-tool-grid${cards.length === 2 ? " is-two" : ""}`}
        role="group"
        aria-label="Inspection tool"
      >
        {cards.map(({ id, label, title, icon }) => (
          <button
            key={id}
            type="button"
            className="inspect-tool-card"
            data-action={`inspect-${id}`}
            aria-pressed={on === id}
            title={title}
            onClick={() => editor.openTool(tool, on === id ? null : id)}
          >
            <svg
              viewBox="0 0 24 24"
              width="20"
              height="20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              {icon}
            </svg>
            <span>{label}</span>
          </button>
        ))}
      </div>
      {card === undefined ? null : <p className="muted small">{card.title}.</p>}
    </>
  );
}
