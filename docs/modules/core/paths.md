# Module `core/paths`

The paths module of the kernel of Open Second Brain: a note path resolved under a vault root the caller supplies, refusing lexical traversal always and a link that leaves the vault whenever the path exists (an absent path the caller does not require resolves lexically), and time read at an instant the caller supplies, with the age of a file and whole days. It is a tier 0 module, used through its door, `src/core/paths/index.ts`; its door is tested in `tests/contract/kernel-paths.test.ts`, and the names and signatures the door exports in `tests/contract/kernel-doors.test.ts`.

## State

The module owns no state. It keeps no cache, no handle, no registry and no value that outlives a call. The vault root and the observation instant arrive in the context of each call of the functions that take a context; a missing or malformed root or instant is refused before the file system or a date is touched, so none of them resolves against the working directory or reads the clock. `fileAgeMs` takes no context: each call reads the current modification time of the path its caller gives and measures its age against the instant its caller gives, so a relative path resolves against the working directory, and it never reads the clock. Its module-level values are fixed constants and patterns. A resolved path, a formatted instant and an age are values returned to the caller.
