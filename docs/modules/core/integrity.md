# Module `core/integrity`

The integrity module of the kernel of Open Second Brain: the content hash of a rule, digests of text, bytes and files with canonical JSON and sealed bodies, the comparison of recorded stamps under a gate mode, and the typed notice a fail-soft caller emits when something degraded. It is a tier 0 module, used through its door, `src/core/integrity/index.ts`; its door is tested in `tests/contract/kernel-text-integrity.test.ts`, and the names the door exports in `tests/contract/kernel-doors.test.ts`.

## State

The module owns no state. It keeps no cache, no handle, no registry and no value that outlives a call; its module-level values are frozen tables of codes, gate modes and verdicts and fixed constants. A hash, a digest, a sealed body, a stamp comparison and a notice are values returned to the caller. A notice is appended only to the list the caller passes, and nothing is written anywhere else. The one file it reads is the file whose digest the caller asks for, at the path the caller gives.
