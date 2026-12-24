---
"fast-mesh-wasm": patch
---

New entry point `fast-mesh-wasm/editor`: the parts of a mesh editor that need no DOM, React or three.js. `editor.edits.begin({ label })` opens an edit: everything changed until `commit()` is one undo step with that name, `cancel()` puts it all back, and the next edit waits until the Worker has answered the one before. `CommandRunner` runs a command as one edit, and `PointerRouter` offers pointer input to its handlers in order.
