// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { AppState } from "../src/app/state/app-state";
import {
  clearEditorsForTest,
  type EditorDefinition,
  getEditor,
  getEditors,
  registerEditor,
  unregisterEditor,
} from "../src/shell/editors/registry";

const StubWorkspace = () => null;

function makeDef(id: string, order: number): EditorDefinition {
  return {
    id,
    label: id.toUpperCase(),
    shortLabel: id,
    icon: "cube",
    description: `${id} editor`,
    order,
    Workspace: StubWorkspace,
  };
}

afterEach(() => {
  clearEditorsForTest();
});

describe("EditorRegistry & AppState editor switching", () => {
  it("registers, sorts by order, looks up, and unregisters editors", () => {
    registerEditor(makeDef("voxel", 20));
    registerEditor(makeDef("mesh", 10));
    registerEditor(makeDef("pointcloud", 15));

    expect(getEditors().map((e) => e.id)).toEqual(["mesh", "pointcloud", "voxel"]);
    expect(getEditor("voxel")?.label).toBe("VOXEL");

    unregisterEditor("pointcloud");
    expect(getEditors().map((e) => e.id)).toEqual(["mesh", "voxel"]);
    expect(getEditor("pointcloud")).toBeUndefined();
  });

  it("tracks activeEditor, activeTool toggle, and clears planeCutPreview when leaving planeCut", () => {
    const app = new AppState();
    expect(app.getSnapshot().activeEditor).toBe("mesh");
    expect(app.getSnapshot().activeTool).toBeNull();

    app.setActiveEditor("voxel");
    expect(app.getSnapshot().activeEditor).toBe("voxel");

    app.toggleActiveTool("planeCut");
    expect(app.getSnapshot().activeTool).toBe("planeCut");

    app.setPlaneCutPreview({
      mesh: {} as never,
      axis: "z",
      offset: 4,
      customNormal: [0, 0, 1],
    });
    expect(app.getSnapshot().planeCutPreview?.offset).toBe(4);

    // Toggling the same tool closes it and clears planeCutPreview
    app.toggleActiveTool("planeCut");
    expect(app.getSnapshot().activeTool).toBeNull();
    expect(app.getSnapshot().planeCutPreview).toBeNull();
  });
});
