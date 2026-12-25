---
"fast-mesh-wasm": patch
---

`attachTransformControls` from `fast-mesh-wasm/three` takes any object with a scene's `placement`, `matrix4`, `drag` and `onChanges` (`TransformControlsScene`), so an app can do more when a drag starts and ends, or refuse one by returning a drag that is not `active`.
