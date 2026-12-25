// The panel of free-form deformation (#193): the method and its numbers, what a
// drag in the viewport does, and what stays where it is.
import type { ComponentType } from "react";
import { useEditor, useSubTool, useUnlock } from "../../../editor-core/react";
import type { SubToolOf } from "../../../editor-core/tool-catalog";
import { LockedNote } from "../../../shared/ui/LockedNote";
import type { DeformMethod } from "../ux/deform-settings";
import { useDeform } from "../ux/use-deform";
import { DeformArapSection } from "./DeformArapSection";
import { DeformFfdSection } from "./DeformFfdSection";
import { DeformKelvinletSection } from "./DeformKelvinletSection";
import { DeformProtectionSection } from "./DeformProtectionSection";
import { DeformXpbdSection } from "./DeformXpbdSection";

const METHODS: readonly { id: DeformMethod; label: string; Section: ComponentType }[] = [
  { id: "ffd", label: "FFD", Section: DeformFfdSection },
  { id: "arap", label: "ARAP", Section: DeformArapSection },
  { id: "kelvinlet", label: "Kelvinlets", Section: DeformKelvinletSection },
  { id: "xpbd", label: "XPBD", Section: DeformXpbdSection },
];

const VIEWPORT_TOOLS: readonly { id: SubToolOf<"deform"> | null; label: string }[] = [
  { id: null, label: "Off" },
  { id: "ffdCage", label: "FFD Cage" },
  { id: "arapPin", label: "ARAP Pin" },
  { id: "arapHandle", label: "ARAP Handle" },
  { id: "kelvinletDrag", label: "Kelvinlet Drag" },
  { id: "xpbdPin", label: "XPBD Pin" },
];

export function DeformPanel() {
  const editor = useEditor();
  const unlock = useUnlock();
  const on = useSubTool("deform");
  const { tool, settings, item } = useDeform();
  const { method, report } = settings;
  const Section = METHODS.find(({ id }) => id === method)!.Section;
  return (
    <div className="panel">
      <LockedNote item={item} onUnlock={unlock} />
      <div className="op">
        <div className="op-head">
          <h4>Free-Form Deformation</h4>
          <span className="muted">{item === null ? "No mesh loaded" : item.name}</span>
        </div>

        <div className="modes deform-algo-cards" role="group" aria-label="Deform method">
          {METHODS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              className={`visual-action-card compact${id === method ? " active" : ""}`}
              data-deform-algo={id}
              aria-pressed={id === method}
              onClick={() => tool.setMethod(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="field">
          <label>Viewport tool</label>
          <div className="modes" role="group" aria-label="Deform viewport tool">
            {VIEWPORT_TOOLS.map(({ id, label }) => (
              <button
                key={label}
                type="button"
                className={id === on ? "active" : ""}
                aria-pressed={id === on}
                onClick={() => editor.openTool("deform", id === on ? null : id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <Section />
      <DeformProtectionSection />

      {report === null ? null : report.error ? (
        <div className="report error" role="alert">
          {report.text}
        </div>
      ) : (
        <div className="report" data-testid="deform-report">
          {report.text}
        </div>
      )}
    </div>
  );
}
