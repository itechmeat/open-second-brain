# Module `core/text`

The text module of the kernel of Open Second Brain: the normal form two texts are compared in for duplicates, and the name of the caller's own vocabulary nearest to a mistyped one. It is a tier 0 module, used through its door, `src/core/text/index.ts`; its door is tested in `tests/contract/kernel-text-integrity.test.ts`, and the names the door exports in `tests/contract/kernel-doors.test.ts`.

## State

The module owns no state. It keeps no cache, no handle, no registry and no value that outlives a call, and it reads no file, no environment and no clock. Its module-level values are fixed limits. Every result is a value computed from the arguments of the call and returned to the caller.
