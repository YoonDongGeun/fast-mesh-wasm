// Wire error translation, dirty-range buffer packing, batch accumulator, and
// message-loop yield helpers shared by the Worker `Engine`.
import type { Range } from "../changes.js";
import { FastMeshError } from "../core.js";
import type { MeshChange } from "../scene.js";
import type { ClientId, ErrorWire, Request, Result } from "./protocol.js";

export function unknown(code: "UNKNOWN_MESH" | "UNKNOWN_FIELD" | "UNKNOWN_SECTION", id: ClientId): FastMeshError {
  return new FastMeshError(code, `no ${code.slice(8).toLowerCase()} with client id ${id}`);
}

export function invalid(message: string): FastMeshError {
  return new FastMeshError("INVALID_ARGUMENT", message);
}

export function isPoison(e: unknown): boolean {
  return (
    (e instanceof FastMeshError && e.code === "INSTANCE_POISONED") || e instanceof WebAssembly.RuntimeError
  );
}

/**
 * An error as it crosses the boundary. A `FastMeshError` keeps its code;
 * anything else (a malformed request) is reported as `INVALID_ARGUMENT`.
 */
export function toWire(e: unknown): ErrorWire {
  if (e instanceof FastMeshError) {
    return { code: e.code, message: e.message };
  }
  const message = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  return { code: "INVALID_ARGUMENT", message };
}

export const POISONED: ErrorWire = {
  code: "INSTANCE_POISONED",
  message: "an earlier fast-mesh call panicked; the WebAssembly instance can no longer be used",
};

/** The poisoned error after packing or sending a result failed with `e`. */
export function packingFailed(e: unknown): ErrorWire {
  const cause = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  return {
    code: "INSTANCE_POISONED",
    message: `packing or sending the Worker result failed (${cause}); the Worker scene can no longer be used`,
  };
}

/** Elements per slot of each buffer. */
export const STRIDE = { positions: 3, normals: 3, colors: 4, values: 1, uvs: 2, indices: 3 } as const;

export type BufferName = keyof typeof STRIDE;

/** A buffer's dirty ranges: the values change with the colours. */
export const rangesOf = (c: MeshChange, name: BufferName): Range[] | "all" => c[name === "values" ? "colors" : name] ?? [];

/** Copies the dirty elements of `view` into a fresh buffer: the whole view for `"all"`. */
export function copyRanges(
  view: Float32Array | Uint8Array | Uint32Array,
  ranges: Range[] | "all",
  stride: number,
): ArrayBuffer {
  if (ranges === "all") {
    return view.slice().buffer as ArrayBuffer;
  }
  let total = 0;
  for (const [, count] of ranges) {
    total += count * stride;
  }
  const out = new (view.constructor as Float32ArrayConstructor)(total) as typeof view;
  let at = 0;
  for (const [start, count] of ranges) {
    out.set(view.subarray(start * stride, (start + count) * stride), at);
    at += count * stride;
  }
  return out.buffer as ArrayBuffer;
}

/** What one batch collects for its `Result`. */
export class Batch {
  rev = 0;
  readonly status: Result["status"] = [];
  readonly replies: Result["replies"] = [];
  readonly colorings: Result["colorings"] = [];
  readonly stepsEnded: { rev: number; committed: boolean }[] = [];
  readonly transfer: Transferable[] = [];

  ready(key: string | undefined, rev: number): void {
    if (key !== undefined) {
      this.status.push({ key, rev, status: "ready" });
    }
  }

  error(key: string | undefined, rev: number, error: ErrorWire): void {
    if (key !== undefined) {
      this.status.push({ key, rev, status: "error", error });
    }
  }
}

/** Marks the end of a received batch in the queue: its result is posted there. */
export const END = Symbol("end of batch");
export type Item = Request | typeof END;

/** A mesh being added in the background (see {@link Engine.#beginAdd}). */
export interface PendingAdd {
  id: ClientId;
  /** The build's token (`meshAdds`). */
  token: number;
  /** The add's status key and revision, held until it lands. */
  key: string | undefined;
  rev: number;
  /** Built, waiting to be copied out and land (not while a field step unit is open). */
  built: boolean;
  /** Its render buffers being copied out, once built (see {@link Engine.#pack}). */
  packed?: Packed;
  /** The copy failed (not a trap): it lands without one, the frame copies. */
  uncopied?: true;
}

/**
 * Copies of a background add's render buffers, made in steps before it
 * lands, and sent as its first record's bytes in place of copies made then
 * (see {@link Engine.#pack}).
 */
export interface Packed {
  positions: ArrayBuffer;
  normals: ArrayBuffer | null;
  indices: ArrayBuffer;
  /** Bytes copied so far, over the three in that order. */
  done: number;
  /**
   * The landed mesh's content stamp (`meshAdds.stamp`) when it landed: the
   * copies are sent only while the mesh still has it.
   */
  stamp?: number;
}

/** Whether every byte of a {@link Packed} copy is copied. */
export const packedAll = (p: Packed | undefined): p is Packed =>
  p !== undefined && p.done === p.positions.byteLength + (p.normals?.byteLength ?? 0) + p.indices.byteLength;

/**
 * Yields to the message loop, so batches sent meanwhile are received:
 * `setImmediate` where there is one (Node: a chain of `MessageChannel` ticks
 * after chunks of a millisecond or more lets no `parentPort` message in,
 * measured), else a `MessageChannel` tick (browsers interleave it with the
 * Worker's messages, checked in headless Chrome; nested timers are clamped
 * to 4 ms there), else `setTimeout(0)`.
 */
export function messageTick(): () => Promise<void> {
  const immediate = (globalThis as { setImmediate?: (cb: () => void) => unknown }).setImmediate;
  if (typeof immediate === "function") {
    return () => new Promise((resolve) => immediate(resolve));
  }
  if (typeof MessageChannel === "undefined") {
    return () => new Promise((resolve) => setTimeout(resolve, 0));
  }
  const channel = new MessageChannel();
  const waiting: (() => void)[] = [];
  channel.port1.onmessage = () => waiting.shift()?.();
  // Node: the port alone must not keep a process alive.
  (channel.port1 as { unref?: () => void }).unref?.();
  return () =>
    new Promise((resolve) => {
      waiting.push(resolve);
      channel.port2.postMessage(null);
    });
}

