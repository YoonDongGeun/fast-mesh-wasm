---
"fast-mesh-wasm": patch
---

`SceneStore.stepPending` says whether the Worker has yet to answer the latest `endStep()`, `cancelStep()`, `undo()` or `redo()`, and `settleStep()` waits for all four instead of the end of a step only. `restart()` forgets a step that was open.
