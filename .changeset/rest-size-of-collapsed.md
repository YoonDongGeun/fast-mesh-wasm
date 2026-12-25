---
"fast-mesh-wasm": patch
---

`splitStretched` stops where it should beside a vertex without a rest size, such as one that only collapsed triangles used at `captureRestSizes`. The size of a new vertex was averaged with a 0 for the unknown one, so every split halved the size and split again: one call on a few hundred triangles could ask for more than a gigabyte. The new vertex now has the size that is known, and a vertex of collapsed triangles has the size of its place.
