// The Create dialog's form (#259): the shape, its parameters (kept per
// shape while the dialog is open, defaults scaled to the scene), the name
// (the shape's label made unique, until typed), centre and rotation; the
// live preview, regenerated once edits settle and posed as the centre and
// rotation change; and Create, which adds the mesh, selects it and closes the
// dialog.
import type { PrimitiveMesh, PrimitiveShapeKind } from "fast-mesh-wasm";
import { useScene } from "fast-mesh-wasm/react";
import { useEffect, useMemo, useState } from "react";
import type { Vec3 } from "../../../io/mesh-data";
import { useCommandRunner, useDocument, useEditor, useStoreSlice, useTool, useView } from "../../../editor-core/react";
import { CreateTool } from "../tools/create-tool";
import {
  defaultBaseSize,
  defaultParams,
  estimateTriangles,
  generateShape,
  paramsProblem,
  PREVIEW_DEBOUNCE_MS,
  type ShapeParams,
  shapeSpec,
  toShape,
  uniqueName,
} from "./create-primitive";

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** One component of `v` replaced. */
function withComponent(v: Vec3, axis: number, value: number): Vec3 {
  const out: Vec3 = [v[0], v[1], v[2]];
  out[axis] = value;
  return out;
}

export function useCreatePrimitive(initialKind: PrimitiveShapeKind) {
  const editor = useEditor();
  const { busy, activeId } = useCommandRunner();
  const store = useScene();
  const tool = useTool(CreateTool);
  /** Why the last Create came to nothing. */
  const failure = useStoreSlice(tool, (s) => (s.report?.error ? s.report.text : null));
  const units = useView((s) => s.units);
  const items = useDocument((s) => s.items);
  // Sized once per opening, from the meshes listed then.
  const [baseSize] = useState(() => defaultBaseSize(items));
  const [kind, setKindState] = useState(initialKind);
  const [edited, setEdited] = useState<Partial<Record<PrimitiveShapeKind, ShapeParams>>>({});
  const params = useMemo(() => edited[kind] ?? defaultParams(kind, baseSize), [edited, kind, baseSize]);
  const spec = shapeSpec(kind);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const name = nameDraft ?? uniqueName(spec.label, items.map((i) => i.name));
  const [centre, setCentre] = useState<Vec3>([0, 0, 0]);
  const [rotationDeg, setRotationDeg] = useState<Vec3>([0, 0, 0]);
  const problem = paramsProblem(kind, params);
  const triangles = estimateTriangles(kind, params);
  const shape = useMemo(() => toShape(kind, params), [kind, params]);
  const shapeKey = JSON.stringify(shape);
  const [generated, setGenerated] = useState<{ key: string; mesh: PrimitiveMesh } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Regenerate the preview once the shape settles; a later shape drops an
  // earlier one's result.
  useEffect(() => {
    if (problem !== null) {
      return;
    }
    setError(null);
    tool.clearReport();
    let stale = false;
    const timer = setTimeout(() => {
      generateShape(store.scene, shape).then(
        (mesh) => {
          if (!stale) {
            setGenerated({ key: shapeKey, mesh });
          }
        },
        (e: unknown) => {
          if (!stale) {
            setError(message(e));
          }
        },
      );
    }, PREVIEW_DEBOUNCE_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
    // `shape` is what `shapeKey` spells.
  }, [store, tool, shapeKey, problem]);

  // The last generated mesh stays up while the next one is made.
  const shown = problem === null ? (generated?.mesh ?? null) : null;
  useEffect(() => {
    tool.setPreview(shown === null ? null : { mesh: shown, centre, rotationDeg });
  }, [tool, shown, centre, rotationDeg]);
  useEffect(() => () => tool.setPreview(null), [tool]);

  const setKind = (next: PrimitiveShapeKind) => {
    setKindState(next);
    tool.setKind(next);
  };

  const create = async () => {
    if (problem !== null) {
      return;
    }
    const { life } = tool;
    const place = { name: name.trim() === "" ? spec.label : name.trim(), centre, rotationDeg };
    const built = generated?.key === shapeKey ? generated.mesh : undefined;
    const added = await tool.commands.create.execute({ shape, place, built });
    if (added !== undefined) {
      editor.select(added.mesh);
      if (!life.aborted) {
        editor.closeTool();
      }
    }
  };

  return {
    kind,
    setKind,
    spec,
    params,
    setParam: (key: string, value: number) => setEdited((prev) => ({ ...prev, [kind]: { ...params, [key]: value } })),
    resetParams: () =>
      setEdited((prev) => {
        const next = { ...prev };
        delete next[kind];
        return next;
      }),
    name,
    setName: setNameDraft,
    centre,
    setCentre: (axis: number, mm: number) => setCentre((c) => withComponent(c, axis, mm)),
    rotationDeg,
    setRotation: (axis: number, deg: number) => setRotationDeg((r) => withComponent(r, axis, deg)),
    units,
    triangles,
    problem,
    error: error ?? failure,
    /** The preview shows an earlier shape (or none yet) while this one is made. */
    pending: problem === null && generated?.key !== shapeKey,
    busy,
    creating: activeId === tool.commands.create.id,
    create,
    cancel: () => editor.closeTool(),
  };
}
