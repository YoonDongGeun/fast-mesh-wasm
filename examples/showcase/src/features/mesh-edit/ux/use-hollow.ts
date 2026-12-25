// The Hollow Mesh form (#236): its fields, the run as one edit, and one line
// about how it went.
import type { HollowBackend } from "fast-mesh-wasm";
import { useScene } from "fast-mesh-wasm/react";
import { useState } from "react";
import { useEditor } from "../../../editor-core/react";
import type { Item } from "../../../editor-core/document/types";
import { describeHollowResult, hollowOptionsFrom, runHollowMeshOp } from "./hollow";

export function useHollow() {
  const { runner } = useEditor();
  const store = useScene();
  const [wallMm, setWallMm] = useState(1.5);
  const [backend, setBackend] = useState<HollowBackend>("bvhSdf");
  const [voxelSizeText, setVoxelSizeText] = useState("");
  const [maxVoxels, setMaxVoxels] = useState(524288);
  const [capInnerShell, setCapInnerShell] = useState(false);
  const [report, setReport] = useState<{ text: string; error: boolean } | null>(null);

  const run = async ({ mesh, name }: Item) => {
    const options = hollowOptionsFrom({ wallMm, backend, voxelSizeText, maxVoxels, capInnerShell });
    const onError = (err: unknown) => setReport({ text: err instanceof Error ? err.message : String(err), error: true });
    const text = await runner.run({ label: "Hollow Mesh", detail: name, changes: [mesh], onError }, async () =>
      describeHollowResult(await runHollowMeshOp({ store, mesh, options })),
    );
    if (text !== undefined) {
      setReport({ text, error: false });
    }
  };

  return {
    wallMm,
    setWallMm,
    backend,
    setBackend,
    voxelSizeText,
    setVoxelSizeText,
    maxVoxels,
    setMaxVoxels,
    capInnerShell,
    setCapInnerShell,
    report,
    run,
  };
}
