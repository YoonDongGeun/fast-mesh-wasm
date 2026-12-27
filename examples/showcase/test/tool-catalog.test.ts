// The table of tools: which there are, in which order their buttons show, and
// that each has a class, with the sub-tools the table names.
import { describe, expect, it } from "vitest";
import {
  type PanelToolId,
  SIMPLE_TOOLS,
  TOOL_CATALOG,
  toolEntry,
  type ToolId,
  type ToolTab,
  toolsOf,
} from "../src/editor-core";
import { createTestEditor } from "./helpers/editor-harness";

const TABS: Record<ToolTab, readonly PanelToolId[]> = {
  select: ["transform", "faceSelect", "placement"],
  repair: ["repair"],
  edit: [
    "segmentCut",
    "planeCut",
    "boolean",
    "batchBoolean",
    "offset",
    "simplify",
    "remesh",
    "extrude",
    "convexHull",
    "polylines",
  ],
  sculpt: ["sculpt", "deform"],
  align: ["align", "collision", "points"],
  inspect: ["inspect", "inspectSection", "inspectMaps", "inspectMetrology"],
  print: ["hollow", "lattice", "drain", "stamp", "buildPlate", "export"],
};

describe("the tool catalog", () => {
  it("has 32 tools: 29 with a panel in one of seven tabs, and three dialogs", () => {
    const ids = Object.keys(TOOL_CATALOG) as ToolId[];
    expect(ids).toHaveLength(32);
    expect(ids.filter((id) => toolEntry(id).dialog)).toEqual(["create", "text", "relief"]);
    for (const [tab, tools] of Object.entries(TABS)) {
      expect(toolsOf(tab as ToolTab), tab).toEqual(tools);
    }
    expect(Object.values(TABS).flat()).toHaveLength(29);
  });

  it("shows eight of them in simple mode", () => {
    expect(SIMPLE_TOOLS).toEqual([
      "transform",
      "repair",
      "segmentCut",
      "planeCut",
      "simplify",
      "sculpt",
      "inspect",
      "export",
    ]);
  });

  it("has a class for every tool, with the sub-tools it names", () => {
    const { editor, dispose } = createTestEditor();
    const made = editor.toolbox.list().map((tool) => [tool.id, tool.subTools.map(({ id }) => id)]);
    const named = Object.entries(TOOL_CATALOG).map(([id, { subTools }]) => [id, subTools]);
    expect(Object.fromEntries(made)).toEqual(Object.fromEntries(named));
    dispose();
  });
});
