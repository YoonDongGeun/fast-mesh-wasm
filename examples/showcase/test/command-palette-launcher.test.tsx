import type { Editor } from "../src/editor-core";
import { EditorProvider } from "../src/editor-core/react";
// @vitest-environment jsdom
// The command palette's keyboard launcher with the whole shell mounted: the
// app's shortcuts and the palette both listen on the window, and Ctrl+K must
// still open the palette once (two toggles on one keypress cancel out).
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { useKeyboardShortcuts } from "../src/app/ux/use-keyboard-shortcuts";
import { CommandPalette } from "../src/shell/ui/CommandPalette";
import { createTestEditor } from "./helpers/editor-harness";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const fn of cleanups.splice(0).reverse()) {
    fn();
  }
});

function Shell(props: { editor: Editor }) {
  const { editor } = props;
  const noop = () => {};
  useKeyboardShortcuts({
    selection: null,
    undo: noop,
    redo: noop,
    focusOn: noop,
    setMode: noop,
    helpOpen: false,
    setHelpOpen: noop,
    tourStep: null,
    endTour: noop,
  });
  return createElement(CommandPalette, {
    editor,
    items: [],
    selection: null,
    canUndo: false,
    canRedo: false,
    ortho: false,
    units: "mm",
    onSelectItem: noop,
    onSetMode: noop,
    onResetView: noop,
    onUndo: noop,
    onRedo: noop,
    onOpenHelp: noop,
  });
}

function mount(): Editor {
  const { editor } = createTestEditor();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(createElement(EditorProvider, { editor }, createElement(Shell, { editor }))));
  cleanups.push(() => {
    act(() => root.unmount());
    host.remove();
    editor.dispose();
  });
  return editor;
}

function press(init: KeyboardEventInit) {
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
  });
}

describe("command palette launcher", () => {
  it("opens on Ctrl+K and closes on the next Ctrl+K", () => {
    const editor = mount();
    press({ key: "k", ctrlKey: true });
    expect(editor.workspace.getSnapshot().commandPaletteOpen).toBe(true);
    press({ key: "k", ctrlKey: true });
    expect(editor.workspace.getSnapshot().commandPaletteOpen).toBe(false);
  });

  it("opens on Cmd+K", () => {
    const editor = mount();
    press({ key: "k", metaKey: true });
    expect(editor.workspace.getSnapshot().commandPaletteOpen).toBe(true);
  });

  it("opens on /", () => {
    const editor = mount();
    press({ key: "/" });
    expect(editor.workspace.getSnapshot().commandPaletteOpen).toBe(true);
  });
});
