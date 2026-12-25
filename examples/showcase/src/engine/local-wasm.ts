// The engine in this thread, for its functions that need no scene (contour
// export, point clouds, primitives). The scene has an engine of its own, in a
// Worker, so the page does without this one until something asks for it: no
// file may import a value of `fast-mesh-wasm` itself.
type FastMeshModule = typeof import("fast-mesh-wasm");
let loading: Promise<FastMeshModule> | null = null;

/** The engine's module, loaded and made ready on first use. */
export function localWasm(): Promise<FastMeshModule> {
  loading ??= import("fast-mesh-wasm").then(async (engine) => {
    await engine.init();
    return engine;
  });
  return loading;
}
