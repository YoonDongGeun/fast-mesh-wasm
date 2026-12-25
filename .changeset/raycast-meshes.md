---
"fast-mesh-wasm": patch
---

`raycast` takes `meshes`: a ray that looks at these meshes only, in the direct scene and in the Worker's. The others are neither hit nor in the way, so what lies under the pointer can be found past hidden meshes in one question, even where a hidden mesh lies exactly on a shown one.
