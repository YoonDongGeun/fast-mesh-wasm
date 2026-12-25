// The command palette's polyline entries (#268): each presses its button in
// the panel that has it, so the panel's fields and reports are the one path.
import type { CommandPaletteItem, Editor } from "../../../editor-core";
import type { ToolId } from "../../../editor-core/tool-catalog";
import { activePolylines } from "./polyline-list";

/** A tool's palette entry: the button it presses, and what it works on. */
interface PolylineCommand {
  action: string;
  title: string;
  keywords: string;
}

/** The tools that work on the selected polylines (`data-polyline-action` in the panel). */
export const POLYLINE_COMMANDS: readonly PolylineCommand[] = [
  { action: "simplify", title: "Polyline: Simplify", keywords: "simplify reduce points tolerance decimate" },
  { action: "resample", title: "Polyline: Smooth & Resample", keywords: "smooth resample spline spacing even points" },
  { action: "offset", title: "Polyline: Offset", keywords: "offset parallel grow shrink outline planar" },
  { action: "tube", title: "Polyline: Tube", keywords: "tube pipe sweep wire radius solid mesh" },
  { action: "extrude", title: "Polyline: Extrude", keywords: "extrude solid profile depth closed planar mesh" },
  { action: "export-svg", title: "Polyline: Export SVG", keywords: "export svg save file drawing" },
  { action: "export-dxf", title: "Polyline: Export DXF", keywords: "export dxf save file drawing" },
];

/** The Keep buttons (`data-action`), and the tool whose panel each is in. */
const KEEP_COMMANDS: readonly (PolylineCommand & { tool: ToolId })[] = [
  {
    action: "inspect-keep-contours",
    tool: "inspectMetrology",
    title: "Polyline: Keep Section Contours",
    keywords: "keep contour slice loop object",
  },
  {
    action: "section-keep",
    tool: "inspectSection",
    title: "Polyline: Keep Section Plane Contours",
    keywords: "keep section plane cut contour object",
  },
  {
    action: "path-keep",
    tool: "inspectMetrology",
    title: "Polyline: Keep Surface Path",
    keywords: "keep path geodesic loop object",
  },
];

const WORDS = "polyline curve line";

export function polylineCommands({ commandBus, document }: Editor): CommandPaletteItem[] {
  const s = document.getSnapshot();
  const none = activePolylines(s).length === 0;
  const press = (action: string, tool: ToolId) => () => {
    commandBus.dispatch(`polyline:${action}`, { openTool: tool });
  };
  return [
    {
      id: "polyline:panel",
      title: "Polylines: Simplify, Offset, Tube, Extrude",
      category: "Tool",
      keywords: `${WORDS} panel contour path objects`,
      run: press("panel", "polylines"),
    },
    ...POLYLINE_COMMANDS.map(
      (c): CommandPaletteItem => ({
        id: `polyline:${c.action}`,
        title: c.title,
        category: "Tool",
        keywords: `${WORDS} ${c.keywords}`,
        disabled: c.action.startsWith("export") ? s.polylines.length === 0 : none,
        run: press(c.action, "polylines"),
      }),
    ),
    ...KEEP_COMMANDS.map(
      (c): CommandPaletteItem => ({
        id: `polyline:${c.action}`,
        title: c.title,
        category: "Action",
        keywords: `${WORDS} ${c.keywords}`,
        run: press(c.action, c.tool),
      }),
    ),
  ];
}
