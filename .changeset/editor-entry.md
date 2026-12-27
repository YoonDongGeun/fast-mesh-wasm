---
"fast-mesh-wasm": patch
---

New entry point `fast-mesh-wasm/editor`: the parts of a mesh editor that need no DOM, React or three.js. `editor.transactions.begin({ label })` opens a transaction: everything changed until `commit()` is one undo step with that name, `cancel()` puts it all back, and the next transaction waits until the Worker has answered the one before. A transaction can say which meshes it `changes`, and an editor's `mayEdit` can refuse it, because one of them is locked, say. `ToolBox` has one `Tool` open at a time: a tool is a store of its own settings, says what it does with the pointer and which sub-tools and commands it has, and gets a signal that ends when it is left. `CommandRunner` runs a command as one transaction, and `PointerRouter` offers pointer input to its handlers in order.
