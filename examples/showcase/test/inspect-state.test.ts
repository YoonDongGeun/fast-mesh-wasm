import { createTestEditor } from "./helpers/editor-harness";
// The inspect tools' app state: arming, ruler endpoints, query hits, the
// section plane and the clip box.
import type { MeshHandle, SectionHandle } from "fast-mesh-wasm";
import { describe, expect, it } from "vitest";
import { EditorTools } from "../src/editor-core/state/editor-tools";

const mesh = 7 as unknown as MeshHandle;
const handle = {} as SectionHandle;

describe("inspect state", () => {
  it("starts_disarmed", () => {
    const snap = new EditorTools().getSnapshot();
    expect(snap.inspectTool).toBe(null);
    expect(snap.ruler).toBe(null);
    expect(snap.inspectQuery).toBe(null);
    expect(snap.inspectSection).toBe(null);
    expect(snap.clipBox).toBe(null);
  });

  it("arms_and_disarms_tools", () => {
    const { editor } = createTestEditor();
    editor.toolState.setInspectTool("ruler");
    expect(editor.toolState.getSnapshot().inspectTool).toBe("ruler");
    editor.toolState.setInspectTool(null);
    expect(editor.toolState.getSnapshot().inspectTool).toBe(null);
  });

  it("holds_ruler_endpoints", () => {
    const { editor } = createTestEditor();
    editor.toolState.setRuler({ a: [0, 0, 0], b: null });
    expect(editor.toolState.getSnapshot().ruler).toEqual({ a: [0, 0, 0], b: null });
    editor.toolState.setRuler({ a: [0, 0, 0], b: [1, 0, 0] });
    expect(editor.toolState.getSnapshot().ruler?.b).toEqual([1, 0, 0]);
    editor.toolState.setRuler(null);
    expect(editor.toolState.getSnapshot().ruler).toBe(null);
  });

  it("holds_query_section_and_clip", () => {
    const { editor } = createTestEditor();
    editor.toolState.setInspectQuery({ mesh, slot: 3, point: [1, 2, 3] });
    expect(editor.toolState.getSnapshot().inspectQuery).toEqual({ mesh, slot: 3, point: [1, 2, 3] });
    const plane = { origin: [0, 0, 0] as [number, number, number], normal: [0, 0, 1] as [number, number, number] };
    editor.toolState.setInspectSection({ handle, plane });
    expect(editor.toolState.getSnapshot().inspectSection?.handle).toBe(handle);
    editor.toolState.setClipBox({ min: [0, 0, 0], max: [1, 1, 1] });
    expect(editor.toolState.getSnapshot().clipBox?.max).toEqual([1, 1, 1]);
    editor.toolState.setInspectSection(null);
    editor.toolState.setClipBox(null);
    editor.toolState.setInspectQuery(null);
    expect(editor.toolState.getSnapshot().inspectSection).toBe(null);
    expect(editor.toolState.getSnapshot().clipBox).toBe(null);
    expect(editor.toolState.getSnapshot().inspectQuery).toBe(null);
  });
});
