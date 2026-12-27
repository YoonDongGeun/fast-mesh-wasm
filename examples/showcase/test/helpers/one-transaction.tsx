// The check every place that changes the scene must pass, over a `WorkerEditor`:
// what the user does once is one undo step and one History row, undoing it
// gives back the start, a failure on the way leaves nothing behind, and the transaction
// names the meshes it changes, by which a locked one is held (`mayEdit`).
import type { MeshHandle } from "fast-mesh-wasm";
import { SceneProvider } from "fast-mesh-wasm/react";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, vi } from "vitest";
import { EditorProvider } from "../../src/editor-core/react";
import { allDone, type WorkerEditor } from "./worker-editor";

export interface Panel {
  readonly host: HTMLElement;
  /** The element of `selector`; or the button that reads `selector`, when it is no selector. */
  button(selector: string): HTMLElement | null;
  /** Clicks what {@link button} finds. */
  click(selector: string): Promise<void>;
  close(): Promise<void>;
}

/** Renders `node` as the app does, over the editor and its store. */
export async function mountPanel(w: WorkerEditor, node: ReactNode): Promise<Panel> {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <SceneProvider store={w.store}>
        <EditorProvider editor={w.editor}>{node}</EditorProvider>
      </SceneProvider>,
    ),
  );
  const button = (selector: string): HTMLElement | null =>
    selector.startsWith("[")
      ? host.querySelector<HTMLElement>(selector)
      : ([...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === selector) ?? null);
  return {
    host,
    button,
    click: async (selector) => {
      const found = button(selector);
      expect(found, `no button ${selector}`).not.toBeNull();
      expect(found!.matches(":disabled"), `${selector} is disabled`).toBe(false);
      await act(async () => found!.click());
    },
    close: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

/**
 * Waits until `check` passes on what is drawn. Never `act(() => vi.waitFor(check))`:
 * a state that a promise sets inside an `act` is drawn when that `act` ends.
 */
export const untilDrawn = (check: () => void) =>
  vi.waitFor(
    async () => {
      await act(async () => new Promise<void>((done) => setTimeout(done, 5)));
      check();
    },
    { interval: 1 },
  );

/** The mesh's triangles by their corners, in an order of their own: an undo may leave them in other slots. */
export function trianglesOf(w: WorkerEditor, mesh: MeshHandle): string[] {
  const views = w.store.scene.views(mesh);
  const [positions, indices] = [views.positions(), views.indices()];
  const corner = (k: number) => {
    const b = indices[k] * 3;
    return `${positions[b]},${positions[b + 1]},${positions[b + 2]}`;
  };
  const out: string[] = [];
  for (let k = 0; k + 2 < indices.length; k += 3) {
    if (indices[k] !== indices[k + 1] && indices[k + 1] !== indices[k + 2] && indices[k] !== indices[k + 2]) {
      out.push(`${corner(k)} ${corner(k + 1)} ${corner(k + 2)}`);
    }
  }
  return out.sort();
}

/** What an undo must give back: every mesh with its name, look, lock, place and shape, the groups and the polylines. */
export function stateOf(w: WorkerEditor) {
  const { items, meshGroups, polylines } = w.editor.document.getSnapshot();
  return {
    meshes: items.map((i) => ({
      mesh: i.mesh,
      name: i.name,
      color: i.color,
      shading: i.shadingOverride,
      locked: i.locked,
      placement: w.store.scene.placement(i.mesh),
      triangles: trianglesOf(w, i.mesh),
    })),
    engine: [...w.store.getSnapshot().meshes.keys()].sort(),
    groups: meshGroups,
    polylines,
  };
}

type State = ReturnType<typeof stateOf>;

/** The names of the meshes of `before` that have another shape or place in `after`, or are gone. */
function changedBetween(before: State, after: State): string[] {
  const look = (m: State["meshes"][number] | undefined) => JSON.stringify([m?.placement, m?.triangles]);
  return before.meshes
    .filter((m) => look(m) !== look(after.meshes.find(({ mesh }) => mesh === m.mesh)))
    .map((m) => m.name);
}

/** Does `run`, and gives the meshes that the transactions begun meanwhile say they change. */
export async function meshesNamedBy(w: WorkerEditor, run: () => Promise<unknown>): Promise<MeshHandle[]> {
  const begin = vi.spyOn(w.editor.transactions, "begin");
  try {
    await run();
    return begin.mock.calls.flatMap(([{ changes }]) => changes ?? []);
  } finally {
    begin.mockRestore();
  }
}

export interface OneTransaction {
  /** Its History row, and the row's second line. */
  readonly label: string;
  readonly detail?: string;
  /** Does it, as the user would. */
  run(): Promise<unknown>;
  /**
   * Engine functions to fail, one after the other: each does its work and then
   * rejects (or throws, if it is not async), at its first call or at the one given.
   */
  readonly failAt?: readonly (readonly [on: object | undefined, name: string, call?: number])[];
}

/** Makes a function of the engine do its work and then fail, at its `call`-th call. Returns how to put it back. */
function failAfterWork(on: object, name: string, call: number): () => void {
  const target = on as Record<string, (...args: unknown[]) => unknown>;
  const own = Object.getOwnPropertyDescriptor(on, name);
  const real = target[name];
  let calls = 0;
  Object.defineProperty(on, name, {
    configurable: true,
    writable: true,
    value: (...args: unknown[]) => {
      const result = real.apply(on, args);
      if (++calls !== call) {
        return result;
      }
      const fail = () => {
        throw new Error("no room");
      };
      return result instanceof Promise ? result.then(fail) : fail();
    },
  });
  return () => {
    expect(calls, `${name} was not reached`).toBeGreaterThanOrEqual(call);
    delete target[name];
    if (own !== undefined) {
      Object.defineProperty(on, name, own);
    }
  };
}

/** What `button` does would be ignored while another command runs, so it cannot be pressed then. */
export async function expectToWaitItsTurn(w: WorkerEditor, panel: Panel, button: string): Promise<void> {
  let finish = () => {};
  await act(async () => {
    void w.editor.runner.run(
      { label: "Another", recordHistory: false },
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
  });
  expect(panel.button(button)?.matches(":disabled") ?? true, `${button} can be pressed while a command runs`).toBe(true);
  await act(async () => finish());
  await act(async () => w.settle());
}

/**
 * With the meshes it changes locked, `button` is off; one that `staysOn` changes
 * nothing and says why. One that changes none of those there works all the same.
 */
async function expectHeldByLocks(
  w: WorkerEditor,
  panel: Panel,
  button: string,
  changed: readonly MeshHandle[],
  staysOn: boolean,
  before?: () => void | Promise<void>,
): Promise<void> {
  const { document, view } = w.editor;
  const meshes = changed.length > 0 ? changed : document.getSnapshot().items.map((i) => i.mesh);
  const lock = (locked: boolean) => act(async () => meshes.forEach((mesh) => document.setMeshLocked(mesh, locked)));
  await act(async () => before?.());
  await lock(true);
  const off = panel.button(button)?.matches(":disabled") ?? true;
  if (changed.length === 0) {
    expect(off, `${button} is off, though it changes none of the locked meshes`).toBe(false);
  } else {
    expect(off, `${button} is ${off ? "off" : "on"} for a locked mesh`).toBe(!staysOn);
  }
  if (changed.length > 0 && !off) {
    const start = { state: stateOf(w), counts: w.counts() };
    act(() => view.clearToast());
    await panel.click(button);
    await act(async () => w.settle());
    expect({ state: stateOf(w), counts: w.counts() }).toEqual(start);
    expect(`${view.getSnapshot().toast?.message} ${panel.host.textContent}`).toMatch(/locked/i);
  }
  await lock(false);
}

/**
 * Shows `node`, clicks `button` once per run (after `before`), and checks the
 * transaction, and that a lock holds it.
 */
export async function expectOneTransactionPerClick(
  w: WorkerEditor,
  node: ReactNode,
  button: string,
  { staysOn = false, ...transaction }: Omit<OneTransaction, "run"> & {
    /** For a locked mesh too: a click says why it does nothing. */
    staysOn?: boolean;
  },
  before?: () => void | Promise<void>,
): Promise<void> {
  await act(async () => w.settle());
  const panel = await mountPanel(w, node);
  try {
    await act(async () => before?.());
    await expectToWaitItsTurn(w, panel, button);
    const changed = await expectOneTransaction(w, {
      ...transaction,
      run: async () => {
        await act(async () => before?.());
        await panel.click(button);
      },
    });
    act(() => w.editor.undo());
    await act(async () => w.settle());
    await expectHeldByLocks(w, panel, button, changed, staysOn, before);
    act(() => w.editor.redo());
    await act(async () => w.settle());
  } finally {
    await panel.close();
  }
}

/** Checks the transaction, and leaves it done. Returns the meshes it changed of those there before. */
export async function expectOneTransaction(
  w: WorkerEditor,
  transaction: OneTransaction,
): Promise<readonly MeshHandle[]> {
  const settle = () => act(async () => w.settle());
  await settle();
  const before = stateOf(w);
  expect(w.counts()).toEqual(allDone());
  for (const [on, name, call = 1] of transaction.failAt ?? []) {
    expect(on, `nothing to fail for ${name}`).toBeDefined();
    const restore = failAfterWork(on as object, name, call);
    await transaction.run();
    await settle();
    restore();
    expect(w.counts()).toEqual(allDone());
    expect(stateOf(w)).toEqual(before);
    expect(w.editor.view.getSnapshot().toast?.message).toBe(`${transaction.label} failed: no room`);
  }
  const named = await meshesNamedBy(w, async () => {
    await transaction.run();
    await settle();
  });
  expect(w.counts()).toEqual(allDone(transaction.label));
  expect(w.editor.view.getSnapshot().historyStack.steps[0].detail).toBe(transaction.detail);
  const after = stateOf(w);
  expect(after).not.toEqual(before);
  const nameOf = (mesh: MeshHandle) => before.meshes.find((m) => m.mesh === mesh)?.name;
  expect(named.map(nameOf), "the meshes it says it changes").toEqual(changedBetween(before, after));
  act(() => w.editor.undo());
  await settle();
  expect(stateOf(w)).toEqual(before);
  act(() => w.editor.redo());
  await settle();
  expect(stateOf(w)).toEqual(after);
  return named;
}
