// Pure mesh vertex indexing helper shared across engine, transform, and viewport layers.

/** Returns live vertex ids present in at least one live triangle (excluding dead `[0,0,0]` slots). */
export function liveVertexIds(vertexCount: number, indices: ArrayLike<number>): Uint32Array {
  const seen = new Uint8Array(vertexCount);
  let count = 0;
  for (let k = 0; k + 2 < indices.length; k += 3) {
    const a = indices[k];
    const b = indices[k + 1];
    const c = indices[k + 2];
    if (a === 0 && b === 0 && c === 0) {
      continue;
    }
    if (a < vertexCount && seen[a] === 0) {
      seen[a] = 1;
      count++;
    }
    if (b < vertexCount && seen[b] === 0) {
      seen[b] = 1;
      count++;
    }
    if (c < vertexCount && seen[c] === 0) {
      seen[c] = 1;
      count++;
    }
  }
  const out = new Uint32Array(count);
  let p = 0;
  for (let i = 0; i < vertexCount; i++) {
    if (seen[i] === 1) {
      out[p++] = i;
    }
  }
  return out;
}
