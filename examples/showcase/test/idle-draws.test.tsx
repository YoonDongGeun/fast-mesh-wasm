// @vitest-environment jsdom
// What is always on the screen must not work for nothing: the engine calls its
// listeners on every frame, changed or not. Frames run here as in the app, with
// the engine in a real Worker.
import { act, Profiler } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../src/editor-core/document/types";
import { SceneTreePanel } from "../src/editors/mesh/SceneTreePanel";
import { mountPanel, type Panel, untilDrawn } from "./helpers/one-transaction";
import { createWorkerEditor, type WorkerEditor } from "./helpers/worker-editor";

vi.mock("../src/features/home/ui/mesh-preview", () => ({ useMeshPreview: () => ({ url: null, empty: false }) }));

const nothing = () => {};
const frames = (n: number) => act(async () => new Promise((resolve) => setTimeout(resolve, 8 * n)));

describe("the scene panel", () => {
  let w: WorkerEditor;
  let [a, b, c]: Item[] = [];
  let panel: Panel;
  let draws = 0;

  beforeEach(async () => {
    w = await createWorkerEditor();
    [a, b, c] = [w.addCube("A.stl"), w.addCube("B.stl", 1, [4, 0, 0]), w.addCube("C.stl", 1, [8, 0, 0])];
    panel = await mountPanel(
      w,
      <Profiler id="panel" onRender={() => draws++}>
        <SceneTreePanel
          onLoad={nothing}
          onCancelLoad={nothing}
          onLoadPhantom={nothing}
          onLoadSample={nothing}
          onLoadDemo={nothing}
          onFocus={nothing}
        />
      </Profiler>,
    );
    await act(async () => w.settle());
    await frames(4);
    draws = 0;
  });

  afterEach(async () => {
    await panel.close();
    w.dispose();
  });

  const move = (item: Item, x: number) =>
    act(async () => {
      const transaction = w.editor.transactions.begin({ label: "Move" })!;
      w.store.setPlacement(item.mesh, { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [x, 0, 0] });
      await transaction.commit();
      await w.settle();
    });

  it("is not drawn again on a frame that changes nothing", async () => {
    await frames(20);
    expect(draws).toBe(0);
  });

  it("measures its groups again for their own meshes only", async () => {
    const gap = () => panel.host.querySelector("[data-group-min-gap] strong")?.textContent;
    const measured = vi.spyOn(w.scene.inspect, "meshDistance");
    act(() => {
      w.editor.document.createGroup("Pair", [a.mesh, b.mesh]);
      w.editor.document.setGroupColored(w.editor.document.getSnapshot().meshGroups[0].id, false);
    });
    await untilDrawn(() => expect(gap()).toBe("2.00 mm"));
    await act(async () => w.settle());
    await frames(4);
    measured.mockClear();
    draws = 0;

    await move(c, 3);
    await frames(4);
    expect(measured).not.toHaveBeenCalled();

    await move(b, 1);
    await untilDrawn(() => expect(gap()).toBe("3.00 mm"));
  });
});
