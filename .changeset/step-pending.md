---
"fast-mesh-wasm": patch
---

`SceneStore.stepPending` says whether the Worker has yet to answer the latest `endStep()`, `cancelStep()`, `undo()` or `redo()`, and `settleStep()` waits for all four instead of the end of a step only. `SceneStore.changePending` says whether the scene has yet to show something the store did (a placement, an edit, a new mesh, an undo): until it has, `placement()`, `matrix4()` and the views answer as before it. `restart()` forgets a step that was open.
