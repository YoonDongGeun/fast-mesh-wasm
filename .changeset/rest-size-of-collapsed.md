---
"fast-mesh-wasm": patch
---

`splitStretched` stops where it should beside collapsed triangles. `captureRestSizes` left a vertex that only collapsed triangles use without a rest size, though the vertices it lies on have one. Pulled apart from them, every split beside it halved the size and split again: one call on a few hundred triangles could ask for more than a gigabyte. Such a vertex now has the size of its place.
