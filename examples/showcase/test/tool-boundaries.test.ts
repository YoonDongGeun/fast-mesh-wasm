// A tool is opened in one way, `editor.openTool`, wherever it is asked for: that
// brings its tab and its panel, and turns off what was on. These rules look at
// the source for code that goes past it. What opening does is tested in
// `test/toolbox/one-tool-at-a-time.test.tsx`.
import { describe, expect, it } from "vitest";
import { filesWith } from "./helpers/sources";

/** The tools themselves: they may turn their own sub-tools on and off. */
const isTool = (file: string) => /^features\/[\w-]+\/tools\//.test(file);

describe("the open tool", () => {
  it("is changed through the editor: nothing else opens or closes a tool in the box", () => {
    const found = filesWith(/\btoolbox\s*\.\s*(?:open|close)\s*\(/).filter((file) => !isTool(file));
    expect(found).toEqual([]);
  });

  it("is left step by step by Esc, by the gizmo, and by a button that puts down what is held", () => {
    expect(filesWith(/\btoolbox\s*\.\s*back\s*\(/).filter((file) => !isTool(file))).toEqual([
      "app/ux/use-keyboard-shortcuts.ts",
      "editor-core/editor.ts",
      "features/sculpt/ui/SculptMenu.tsx",
      "features/transform/ui/PlacementHelpers.tsx",
    ]);
  });

  it("brings its tab and its panel: nothing else changes the tab", () => {
    expect(filesWith(/\b(?:setActiveTab|showTool)\s*\(/)).toEqual([
      "editor-core/editor.ts",
      "editor-core/state/editor-view.ts",
    ]);
  });

  it("makes room for the gizmo: nothing else sets its mode", () => {
    expect(filesWith(/\bsetGizmoMode\s*\(/)).toEqual(["editor-core/editor.ts", "editor-core/state/editor-view.ts"]);
  });

  it("comes into the box as its code arrives, in one place", () => {
    expect(filesWith(/\btoolbox\s*\.\s*add\s*\(/)).toEqual(["app/ux/feature-tools.ts"]);
  });
});
