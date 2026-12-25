// The settings that outlast the visit: the screen's and the collision panel's
// mode. Each is saved when it changes, and leaves the others' alone.
import { Scene } from "fast-mesh-wasm";
import { createSceneStore } from "fast-mesh-wasm/store";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEditor } from "../src/app/ux/kept-settings";
import { defaultSettings, loadSettings, saveSettings, type ShowcaseSettings } from "../src/shared/ux/settings";

const kept = new Map<string, string>();
const write = vi.fn((key: string, text: string) => void kept.set(key, text));

beforeEach(() => {
  kept.clear();
  vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: write });
});

afterEach(() => vi.unstubAllGlobals());

function open(asked?: Partial<ShowcaseSettings>) {
  const editor = createEditor(createSceneStore(new Scene()), asked);
  return { editor, document: editor.document, view: editor.view, dispose: () => editor.dispose() };
}

describe("the editor's kept settings", () => {
  it("start as they were left, but for what is asked for this time", () => {
    const repairOverlays = { ...defaultSettings().repairOverlays, holes: false };
    saveSettings({ collisionMode: "group", theme: "light", repairOverlays });
    const { document, view, dispose } = open({ decimateOnLoad: false });
    expect(document.getSnapshot().collisionMode).toBe("group");
    expect(view.getSnapshot()).toMatchObject({ theme: "light", repairOverlays, decimateOnLoad: false });
    expect(loadSettings().decimateOnLoad).toBe(true);
    dispose();
  });

  it("are saved when they change, and nothing else of the editor is", () => {
    const { document, view, dispose } = open();
    write.mockClear();
    view.showToast("Saved", "success");
    view.setHealerOverlay("slivers", false);
    document.setMulti([]);
    expect(write).not.toHaveBeenCalled();

    document.setCollisionMode("group");
    view.setRepairOverlay("holes", false);
    expect(write).toHaveBeenCalledTimes(2);
    expect(loadSettings()).toEqual({
      ...defaultSettings(),
      collisionMode: "group",
      repairOverlays: { ...defaultSettings().repairOverlays, holes: false },
    });
    dispose();
    view.setTheme("light");
    expect(loadSettings().theme).toBe("dark");
  });

  it("do not write over what a tool has saved meanwhile", () => {
    const { view, dispose } = open();
    saveSettings({ sculptDyntopo: true });
    view.setTheme("light");
    expect(loadSettings()).toMatchObject({ theme: "light", sculptDyntopo: true });
    dispose();
  });

  it("go back to the defaults together", () => {
    const { editor, document, view, dispose } = open();
    document.setCollisionMode("group");
    view.setRepairOverlay("holes", false);
    view.setHealerOverlay("slivers", false);
    editor.resetDisplaySettings();
    expect(document.getSnapshot().collisionMode).toBe("pair");
    expect(view.getSnapshot().repairOverlays.holes).toBe(true);
    expect(view.getSnapshot().healerOverlays).toEqual({ selfIntersections: true, inverted: true, slivers: true });
    expect(loadSettings()).toEqual(defaultSettings());
    dispose();
  });
});
