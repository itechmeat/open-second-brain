# Module `core/integrity`

The integrity module of the kernel of Open Second Brain: the content hash of a rule, digests of text, bytes and files with canonical JSON and sealed bodies, the comparison of recorded stamps under a gate mode, the typed notice a fail-soft caller emits when something degraded, and the sweep reads, which name a directory or file a sweep could not read in an uncertainty stream instead of dropping it. It is a tier 0 module, used through its door, `src/core/integrity/index.ts`; its door is tested in `tests/contract/kernel-text-integrity.test.ts`, the sweep reads in `tests/core/integrity/swept-read.test.ts`, and the names the door exports in `tests/contract/kernel-doors.test.ts`.

## State

The module owns no state. It keeps no cache, no handle, no registry and no value that outlives a call; its module-level values are frozen tables of codes, gate modes, sweep origins and verdicts and fixed constants. A hash, a digest, a sealed body, a stamp comparison, a notice and an uncertainty stream are values returned to the caller. A notice or an uncertainty entry is appended only to the list the caller passes, and nothing is written anywhere else. It reads only at the paths the caller gives: the file whose digest the caller asks for, and the directory or file a sweep asks it to read.
