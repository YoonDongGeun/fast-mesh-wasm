// Unit tests for headless InputGroup slot-priority routing in fast-mesh-wasm/editor.
import { describe, expect, it, vi } from "vitest";
import {
  InputGroup,
  PointerRouter,
  type PointerSample,
  type TapSample,
} from "../src/editor/index.js";

const DOWN: PointerSample = {
  phase: "down",
  clientX: 10,
  clientY: 20,
  button: 0,
  shiftKey: false,
  pointerType: "mouse",
  pointerId: 1,
};

const TAP: TapSample = {
  clientX: 10,
  clientY: 20,
  downX: 10,
  downY: 20,
  button: 0,
  shiftKey: false,
  pointerType: "mouse",
  pointerId: 1,
};

describe("InputGroup", () => {
  it("dispatches strictly in slot declaration order regardless of bind order and computes priorityOf()", () => {
    const router = new PointerRouter();
    const group = new InputGroup({
      id: "handles",
      layer: "handle",
      basePriority: 10,
      slots: ["first", "second", "third"] as const,
    });

    expect(group.slots).toEqual(["first", "second", "third"]);
    expect(group.priorityOf("first")).toBe(13);
    expect(group.priorityOf("second")).toBe(12);
    expect(group.priorityOf("third")).toBe(11);
    expect(group.isBound("first")).toBe(false);

    const log: string[] = [];
    // Bind lowest priority first, highest priority last.
    group.bindSlot("third", {
      onPointer: () => {
        log.push("third");
        return "pass";
      },
    });
    group.bindSlot("first", {
      onPointer: () => {
        log.push("first");
        return "pass";
      },
    });
    group.bindSlot("second", {
      onPointer: () => {
        log.push("second");
        return "pass";
      },
    });

    expect(group.isBound("first")).toBe(true);
    expect(group.isBound("second")).toBe(true);
    expect(group.isBound("third")).toBe(true);

    group.attach(router);
    expect(router.dispatchPointer(DOWN)).toBe("pass");
    expect(log).toEqual(["first", "second", "third"]);

    group.dispose();
    router.dispose();
  });

  it("throws on duplicate slot names in constructor and on undeclared slot names", () => {
    expect(
      () =>
        new InputGroup({
          id: "dup",
          layer: "modal",
          slots: ["a", "b", "a"],
        }),
    ).toThrow(/duplicate/i);

    const group = new InputGroup({
      id: "valid",
      layer: "modal",
      slots: ["alpha", "beta"] as const,
    });

    expect(() => group.priorityOf("gamma" as "alpha")).toThrow(/unknown slot/i);
    expect(() =>
      group.bindSlot("gamma" as "alpha", {
        onPointer: () => "pass",
      }),
    ).toThrow(/unknown slot/i);

    group.dispose();
  });

  it("supports late bindSlot after attach, clean slot replacement without duplicates, and per-slot AbortSignal", () => {
    const router = new PointerRouter();
    const group = new InputGroup({
      id: "scene",
      layer: "default",
      slots: ["primary", "secondary"] as const,
    });

    group.attach(router);

    const log: string[] = [];
    const ac = new AbortController();
    const unbindOld = group.bindSlot("primary", {
      onTap: () => {
        log.push("primary:old");
        return false;
      },
    });
    group.bindSlot(
      "secondary",
      {
        onTap: () => {
          log.push("secondary");
          return false;
        },
      },
      ac.signal,
    );

    expect(group.isBound("primary")).toBe(true);
    expect(group.isBound("secondary")).toBe(true);

    router.dispatchTap(TAP);
    expect(log).toEqual(["primary:old", "secondary"]);

    // Re-bind replaces old handler cleanly with zero duplicate invocation.
    log.length = 0;
    group.bindSlot("primary", {
      onTap: () => {
        log.push("primary:new");
        return false;
      },
    });
    // Stale unbind handle must NOT remove the replacement binding.
    unbindOld();
    expect(group.isBound("primary")).toBe(true);

    router.dispatchTap(TAP);
    expect(log).toEqual(["primary:new", "secondary"]);

    // Aborting secondary's AbortSignal unbinds only secondary.
    log.length = 0;
    ac.abort();
    expect(group.isBound("primary")).toBe(true);
    expect(group.isBound("secondary")).toBe(false);

    router.dispatchTap(TAP);
    expect(log).toEqual(["primary:new"]);

    group.dispose();
    router.dispose();
  });

  it("matches PointerRouter owner semantics 1:1 (inherited owner, explicit null idle-only, inheritOwner: false)", () => {
    type Owner = "sculpt" | "paint";
    let activeOwner: Owner | null = null;
    const router = new PointerRouter<Owner>(() => activeOwner);

    const group = new InputGroup<"inherited" | "idleOnly" | "always" | "override", Owner>({
      id: "modal",
      layer: "modal",
      owner: "sculpt",
      slots: ["inherited", "idleOnly", "always", "override"],
    });

    const log: string[] = [];
    group.bindSlot("inherited", {
      onPointer: () => {
        log.push("inherited");
        return "pass";
      },
    });
    group.bindSlot("idleOnly", {
      owner: null,
      onPointer: () => {
        log.push("idleOnly");
        return "pass";
      },
    });
    group.bindSlot("always", {
      inheritOwner: false,
      onPointer: () => {
        log.push("always");
        return "pass";
      },
    });
    group.bindSlot("override", {
      owner: "paint",
      onPointer: () => {
        log.push("override");
        return "pass";
      },
    });

    group.attach(router);

    // Idle (activeOwner === null): only idleOnly and always fire.
    activeOwner = null;
    router.dispatchPointer(DOWN);
    expect(log).toEqual(["idleOnly", "always"]);

    // activeOwner === "sculpt": inherited and always fire.
    log.length = 0;
    activeOwner = "sculpt";
    router.dispatchPointer(DOWN);
    expect(log).toEqual(["inherited", "always"]);

    // activeOwner === "paint": always and override fire.
    log.length = 0;
    activeOwner = "paint";
    router.dispatchPointer(DOWN);
    expect(log).toEqual(["always", "override"]);

    group.dispose();
    router.dispose();
  });

  it("unregisters all bound handlers on detach(), attach() AbortSignal, and dispose()", () => {
    const r1 = new PointerRouter();
    const r2 = new PointerRouter();
    const group = new InputGroup({
      id: "multi",
      layer: "handle",
      slots: ["a", "b"] as const,
    });

    const handlerA = vi.fn(() => "pass" as const);
    const handlerB = vi.fn(() => "pass" as const);
    group.bindSlot("a", { id: "custom-a", onPointer: handlerA });
    group.bindSlot("b", { onPointer: handlerB });

    const detach1 = group.attach(r1);
    const ac = new AbortController();
    group.attach(r2, ac.signal);

    r1.dispatchPointer(DOWN);
    r2.dispatchPointer(DOWN);
    expect(handlerA).toHaveBeenCalledTimes(2);
    expect(handlerB).toHaveBeenCalledTimes(2);

    // Detaching r1 leaves r2 active.
    detach1();
    detach1(); // idempotent
    r1.dispatchPointer(DOWN);
    r2.dispatchPointer(DOWN);
    expect(handlerA).toHaveBeenCalledTimes(3);
    expect(handlerB).toHaveBeenCalledTimes(3);

    // Aborting r2's signal detaches r2.
    ac.abort();
    r2.dispatchPointer(DOWN);
    expect(handlerA).toHaveBeenCalledTimes(3);
    expect(handlerB).toHaveBeenCalledTimes(3);

    // Re-attach then dispose() unregisters everything and clears bindings.
    group.attach(r1);
    r1.dispatchPointer(DOWN);
    expect(handlerA).toHaveBeenCalledTimes(4);

    group.dispose();
    group.dispose(); // idempotent
    expect(group.isBound("a")).toBe(false);
    expect(group.isBound("b")).toBe(false);
    r1.dispatchPointer(DOWN);
    expect(handlerA).toHaveBeenCalledTimes(4);
    expect(handlerB).toHaveBeenCalledTimes(4);

    r1.dispose();
    r2.dispose();
  });
});
