// How meshes reach the scene from the shell: dropped or picked files,
// samples, phantoms and the demo stage, each framed once it lands (a file
// can be anywhere, at any scale), and the boot landing view.
import type { MeshHandle, Scene } from "fast-mesh-wasm";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useEditor } from "../../editor-core/react";
import { selectMesh } from "../../features/select/ux/selection";
import { parseBigFileParams } from "../../io/big-file";
import type { Loader } from "../../io/loader";
import type { PhantomKind } from "../../io/phantom";
import type { VolumePayload } from "../../io/protocol";
import type { SampleKind } from "../../io/vtkjs";

type Vec3 = readonly [number, number, number];

/** A world box for the camera to frame. */
export interface FrameBox {
  center: Vec3;
  radius: number;
}

/**
 * The boot landing frame for a volume: the middle of its voxel box (taken
 * relative to the mesh's `center`, then through the mesh's column-major
 * world matrix `m`) and half the box's diagonal. The box spans past the
 * mesh, so framing it keeps the slice quads in view.
 */
export function volumeLandingBox(
  payload: Pick<VolumePayload, "columns" | "rows" | "slices" | "spacing" | "origin">,
  center: Vec3,
  m: ArrayLike<number>,
): FrameBox {
  const ex = payload.columns * payload.spacing[0];
  const ey = payload.rows * payload.spacing[1];
  const ez = payload.slices * payload.spacing[2];
  const lx = payload.origin[0] + ex / 2 - center[0];
  const ly = payload.origin[1] + ey / 2 - center[1];
  const lz = payload.origin[2] + ez / 2 - center[2];
  return {
    center: [
      m[0] * lx + m[4] * ly + m[8] * lz + m[12],
      m[1] * lx + m[5] * ly + m[9] * lz + m[13],
      m[2] * lx + m[6] * ly + m[10] * lz + m[14],
    ],
    radius: Math.hypot(ex, ey, ez) / 2,
  };
}

export function useSceneLoading(opts: {
  scene: Scene | WorkerScene;
  loader: Loader;
  select: (mesh: MeshHandle | null) => void;
  focusOn: (mesh: MeshHandle, dir?: Vec3, box?: FrameBox) => void;
}) {
  const { scene, loader, select, focusOn } = opts;
  const { document: doc, workspace } = useEditor();

  // `?big` loads the ~1M-triangle demo variants (see io/big-file.ts).
  const demoBig = useMemo(() => {
    try {
      return parseBigFileParams(location.search).demoBig;
    } catch {
      return false;
    }
  }, []);
  const cancelLoad = useCallback((id: number) => loader.cancelJob(id), [loader]);

  const load = useCallback(
    (files: Iterable<File>) => {
      void loader.loadFiles(files).then((added) => {
        // Point the camera at what was just loaded: a file can be anywhere, at any scale.
        const last = added.at(-1);
        if (last !== undefined) {
          if (last.volumeId !== null) {
            selectMesh(doc, select, null, last.mesh, false);
            workspace.setActiveEditor("voxel");
          }
          focusOn(last.mesh);
        }
      });
    },
    [doc, workspace, loader, focusOn, select],
  );

  // ---- Boot: clean Mesh Editor with demo meshes, unless ?voxel or ?sample is given ----
  const booted = useRef(false);
  useEffect(() => {
    if (booted.current) {
      return;
    }
    booted.current = true;
    let wantVoxel = false;
    let sampleKind: SampleKind = "headsq";
    try {
      const params = new URLSearchParams(location.search);
      wantVoxel = params.has("voxel") || params.has("sample");
      const s = params.get("sample");
      if (s === "lidc2" || s === "headsq") {
        sampleKind = s;
      }
    } catch {
      // Ignore malformed location in non-browser harnesses
    }

    if (wantVoxel) {
      workspace.setActiveEditor("voxel");
      void loader.loadSample(sampleKind).then((added) => {
        const last = added.at(-1);
        if (last === undefined || last.volumeId === null) {
          return;
        }
        selectMesh(doc, select, null, last.mesh, false);
        loader
          .fetchVolume(last.volumeId)
          .then((payload) => {
            focusOn(last.mesh, [1, 0.55, 1.15], volumeLandingBox(payload, last.center, scene.matrix4(last.mesh)));
          })
          .catch(() => {
            focusOn(last.mesh);
          });
      });
    } else {
      workspace.setActiveEditor("mesh");
      void loader.loadDemo(demoBig).then((added) => {
        const first = added[0];
        if (first !== undefined) {
          selectMesh(doc, select, null, first.mesh, false);
          focusOn(first.mesh);
        }
      });
    }
  }, [doc, workspace, scene, loader, focusOn, select, demoBig]);

  const loadPhantom = (phantom: PhantomKind) => {
    void loader.loadDicomDemo(phantom).then((added) => {
      const last = added.at(-1);
      if (last !== undefined) {
        selectMesh(doc, select, null, last.mesh, false);
        if (last.volumeId !== null) {
          workspace.setActiveEditor("voxel");
        }
        focusOn(last.mesh);
      }
    });
  };
  const loadSample = (sample: SampleKind) => {
    void loader.loadSample(sample).then((added) => {
      const last = added.at(-1);
      if (last !== undefined) {
        selectMesh(doc, select, null, last.mesh, false);
        if (last.volumeId !== null) {
          workspace.setActiveEditor("voxel");
        }
        focusOn(last.mesh);
      }
    });
  };
  const loadDemo = () => {
    // No focus: the meshes join the current view (Reset view restores the overview).
    void loader.loadDemo(demoBig);
  };

  return { load, cancelLoad, loadPhantom, loadSample, loadDemo };
}
