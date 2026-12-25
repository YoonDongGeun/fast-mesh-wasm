// @vitest-environment jsdom
// The tools come with their features' code, and keep their settings across
// sessions whenever that code comes.
import { beforeEach, describe, expect, it } from "vitest";
import { installFeatureTools } from "../src/app/ux/feature-tools";
import { type Editor, ShowcaseTool, type ShowcaseToolClass } from "../src/editor-core";
import { LazyChunk } from "../src/shared/ux/lazy-chunk";
import { defaultSettings, loadSettings, saveSettings, type ShowcaseSettings } from "../src/shared/ux/settings";
import { createTestEditor } from "./helpers/editor-harness";

/** Two of the saved settings, for a tool whose sub-tool has one of its own. */
class Grab extends ShowcaseTool<{ poisson: number; note: string }> {
  readonly id = "grab";
  constructor(editor: Editor) {
    super(editor, { poisson: 0, note: "" });
  }
  setPoisson(poisson: number): void {
    this.patch({ poisson });
  }
  write(note: string): void {
    this.patch({ note });
  }
  override settings(): Partial<ShowcaseSettings> {
    return { sculptGrabPoisson: this.getSnapshot().poisson };
  }
  override applySettings(settings: ShowcaseSettings): void {
    this.patch({ poisson: settings.sculptGrabPoisson });
  }
}

class Sculpt extends ShowcaseTool<{ dyntopo: boolean }> {
  readonly id = "sculpt";
  readonly grab: Grab;
  override readonly subTools: readonly ShowcaseTool[];
  constructor(editor: Editor) {
    super(editor, { dyntopo: false });
    this.grab = new Grab(editor);
    this.subTools = [this.grab];
  }
  setDyntopo(dyntopo: boolean): void {
    this.patch({ dyntopo });
  }
  override settings(): Partial<ShowcaseSettings> {
    return { sculptDyntopo: this.getSnapshot().dyntopo };
  }
  override applySettings(settings: ShowcaseSettings): void {
    this.patch({ dyntopo: settings.sculptDyntopo });
  }
}

class Measure extends ShowcaseTool {
  readonly id = "inspect";
  constructor(editor: Editor) {
    super(editor, {});
  }
}

/** Code that comes when the test says so. */
function chunkOf(...tools: ShowcaseToolClass[]): { chunk: LazyChunk; arrive: () => Promise<boolean> } {
  let come!: () => void;
  const coming = new Promise<void>((resolve) => (come = resolve));
  const chunk = new LazyChunk("test", () => coming.then(() => ({ tools })));
  return {
    chunk,
    arrive: () => {
      const loaded = chunk.load();
      come();
      return loaded;
    },
  };
}

describe("the features' tools", () => {
  beforeEach(() => localStorage.clear());

  it("go into the toolbox when their code comes, and start if they are open", async () => {
    const { editor, dispose } = createTestEditor({ tools: [] });
    const sculpt = chunkOf(Sculpt);
    const inspect = chunkOf(Measure);
    installFeatureTools(editor, [sculpt.chunk, inspect.chunk]);
    editor.openTool("sculpt", "grab");
    expect(editor.toolbox.activeTool).toBeNull();

    await sculpt.arrive();
    expect(editor.toolbox.activeTool).toBeInstanceOf(Sculpt);
    expect(editor.toolbox.activeSubTool).toBe(editor.toolbox.get(Sculpt)?.grab);
    await inspect.arrive();
    expect(editor.toolbox.get(Measure)).not.toBeNull();
    expect(editor.toolbox.activeTool).toBeInstanceOf(Sculpt);
    dispose();
  });

  it("takes in code that is there already, and none after the editor is gone", async () => {
    const { editor, dispose } = createTestEditor({ tools: [] });
    const here = chunkOf(Sculpt);
    const late = chunkOf(Measure);
    await here.arrive();
    installFeatureTools(editor, [here.chunk, late.chunk]);
    expect(editor.toolbox.get(Sculpt)).not.toBeNull();
    dispose();
    await late.arrive();
    expect(editor.toolbox.get(Measure)).toBeNull();
  });

  it("have their saved settings, whatever else was saved before their code came", async () => {
    saveSettings({ sculptGrabPoisson: 0.3, sculptDyntopo: true });
    const { editor, dispose } = createTestEditor({ tools: [] });
    const { chunk, arrive } = chunkOf(Sculpt);
    installFeatureTools(editor, [chunk]);
    saveSettings({ theme: "light" });
    await arrive();

    const sculpt = editor.toolbox.get(Sculpt)!;
    expect(sculpt.getSnapshot().dyntopo).toBe(true);
    expect(sculpt.grab.getSnapshot().poisson).toBe(0.3);
    dispose();
  });

  it("save what is theirs when it changes, and nothing else", async () => {
    const { editor, dispose } = createTestEditor({ tools: [] });
    const { chunk, arrive } = chunkOf(Sculpt);
    installFeatureTools(editor, [chunk]);
    await arrive();
    const sculpt = editor.toolbox.get(Sculpt)!;
    expect(localStorage.length).toBe(0);

    sculpt.grab.write("not a setting");
    expect(localStorage.length).toBe(0);
    sculpt.grab.setPoisson(0.1);
    expect(loadSettings()).toEqual({ ...defaultSettings(), sculptGrabPoisson: 0.1 });
    saveSettings({ sculptGrabPoisson: 0.2 });
    sculpt.setDyntopo(true);
    expect(loadSettings()).toEqual({ ...defaultSettings(), sculptGrabPoisson: 0.2, sculptDyntopo: true });

    dispose();
    sculpt.setDyntopo(false);
    expect(loadSettings().sculptDyntopo).toBe(true);
  });

  it("go back to the defaults with the rest, also those yet to come", async () => {
    saveSettings({ sculptGrabPoisson: 0.3, sculptDyntopo: true });
    const early = createTestEditor({ tools: [] });
    const first = chunkOf(Sculpt);
    installFeatureTools(early.editor, [first.chunk]);
    await first.arrive();
    early.editor.resetDisplaySettings();
    const sculpt = early.editor.toolbox.get(Sculpt)!;
    expect(sculpt.getSnapshot().dyntopo).toBe(false);
    expect(sculpt.grab.getSnapshot().poisson).toBe(defaultSettings().sculptGrabPoisson);
    expect(loadSettings()).toEqual(defaultSettings());
    early.dispose();

    saveSettings({ sculptGrabPoisson: 0.3 });
    const late = createTestEditor({ tools: [] });
    const second = chunkOf(Sculpt);
    installFeatureTools(late.editor, [second.chunk]);
    late.editor.resetDisplaySettings();
    await second.arrive();
    expect(late.editor.toolbox.get(Sculpt)!.grab.getSnapshot().poisson).toBe(defaultSettings().sculptGrabPoisson);
    late.dispose();
  });
});
