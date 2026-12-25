---
"fast-mesh-wasm": patch
---

A brush keeps its pace on large meshes in the Worker. A list of repairs sent while a history step was open (`beginStep()`), as a brush sends the dabs of a frame, ran as one piece that scanned the whole mesh for every dab; now the Worker runs it one operation at a time and receives messages in between, as it already did without an open step. On a mesh of a million triangles a two-second stroke lands 430 dabs instead of 90, and none waits longer than 70 ms instead of 1.5 s. A list that fails still takes back only its own work: what the step held before stays, the step stays open, and a stroke goes on from where it began.
