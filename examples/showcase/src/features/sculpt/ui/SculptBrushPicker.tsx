// The brushes to pick from. Picking the one that is on puts it down.
import type { ReactNode } from "react";
import { useEditor } from "../../../editor-core/react";
import type { BrushId } from "../../../shared/domain/sculpt-types";
import type { BrushTool } from "../tools/brush-tool";
import { useSculpt } from "../ux/use-sculpt";

/** The ones that are needed most have a picture. */
const PICTURES: Readonly<Partial<Record<BrushId, ReactNode>>> = {
  inflate: (
    <>
      <path d="M3 17c4 0 5-7 9-7s5 7 9 7" />
      <path d="M12 4v4M10 6h4" strokeLinecap="round" />
    </>
  ),
  deflate: (
    <>
      <path d="M3 11c4 0 5 7 9 7s5-7 9-7" />
      <path d="M10 6h4" strokeLinecap="round" />
    </>
  ),
  smooth: (
    <>
      <rect x="4" y="8" width="16" height="9" rx="4.5" />
      <path d="M7 12.5h10" strokeLinecap="round" />
    </>
  ),
  grab: (
    <>
      <path d="M3 17c4 0 6-2 9-9 2 7 5 9 9 9" strokeLinejoin="round" />
      <path d="M12 5l2.5 2.5M12 5L9.5 7.5" strokeLinecap="round" />
    </>
  ),
  flatten: (
    <>
      <path d="M3 16h18" strokeLinecap="round" />
      <path d="M6 12h12" strokeLinecap="round" />
      <path d="M12 7v4" strokeLinecap="round" />
    </>
  ),
};

export function SculptBrushPicker() {
  const { tool } = useSculpt();
  const withPicture = tool.brushes.filter(({ id }) => id in PICTURES);
  const others = tool.brushes.filter(({ id }) => !(id in PICTURES));
  return (
    <>
      <div className="sculpt-primary-grid" role="group" aria-label="Primary brushes">
        {withPicture.map((brush) => (
          <BrushButton key={brush.id} brush={brush} className="sculpt-brush-card">
            <svg
              viewBox="0 0 24 24"
              width="22"
              height="22"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              {PICTURES[brush.id]}
            </svg>
            <span className="sculpt-brush-card-name">{brush.label}</span>
          </BrushButton>
        ))}
      </div>
      <div className="sculpt-secondary-grid" role="group" aria-label="Specialty brushes">
        {others.map((brush) => (
          <BrushButton key={brush.id} brush={brush} className="sculpt-brush-pill">
            {brush.label}
          </BrushButton>
        ))}
      </div>
    </>
  );
}

function BrushButton(props: { brush: BrushTool; className: string; children: ReactNode }) {
  const { brush, className, children } = props;
  const editor = useEditor();
  const { settings, on } = useSculpt();
  const isOn = on === brush.id;
  const hasMesh = settings.target !== null;
  return (
    <button
      type="button"
      className={className}
      data-action={`sculpt-tool-${brush.id}`}
      aria-pressed={isOn}
      disabled={!hasMesh}
      title={hasMesh ? brush.help : "Select an unlocked visible mesh or uncheck Pin to active mesh to sculpt"}
      onClick={() => editor.openTool("sculpt", isOn ? null : brush.id)}
    >
      {children}
    </button>
  );
}
