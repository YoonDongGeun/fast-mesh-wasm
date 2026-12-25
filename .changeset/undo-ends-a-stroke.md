---
"fast-mesh-wasm": patch
---

On a `"manual"` mesh, undoing an edit that changed the triangles no longer brings back a brush stroke that had ended. The next `grab` with `fromStroke` measured from the start of that stroke, so the surface snapped back to it.
