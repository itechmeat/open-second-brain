# Design

## Decision 1. The scope comes from a list

The scope list names the forwarders and shims of `forwarder-removal`, the forwarded names of the files with code of their own, and the 28 format names. It is taken from the dry run on the merged base and committed in this folder. The two files that stay for good reasons, `brain/policy/config-exports` and `brain/temporal/render/activity-line`, and the forward in `upkeep/maintenance/journal` are in the list as kept, with the load points that would gain files.

`store/constants.ts`, `store/envelope.ts`, `ulid.ts`, `fold.ts` and `device-retirement.ts` are real files. Only the format names of the first and the forwarded names of the others are in scope.

## Decision 2. Two proofs, because each misses what the other finds

| Proof | Finds | Does not find |
| --- | --- | --- |
| The command runs again on a clean base and gives the same tree | An edit by hand | A rule of the program that is wrong |
| `verify-doors` compares the tree with the base | A name with another declaration, a gained file, a lost effect, a new cycle, a changed line of code | An edit by hand that is harmless |

## Decision 3. What happens to a kept statement

A statement the guards keep stays on its old path, and the output gives the reason. If the path is meant to end, the cause is repaired in a pull request before this one, and the command runs again. It is not edited here. The list of kept statements is part of the pull request, since each one keeps a file from being removed.

## Decision 4. Loads

Files loaded by the main points. The first column is measured, the others are forecasts of the static graph.

| Load point | Base | After the open changes | After this change and the removal |
| --- | --- | --- | --- |
| `src/cli/main.ts` | 122 | 122 | 122 |
| `src/mcp/index.ts` | 1481 | 1311 | 1299 |
| `src/openclaw/index.ts` | 119 | 114 | 111 |
| `hooks/active-inject.ts` | 704 | 674 | 665 |
| `hooks/session-capture.ts` | 419 | 408 | 400 |
| `hooks/view-render.ts` | 482 | 452 | 448 |
| `hooks/subagent-inject.ts` | 381 | 372 | 366 |
| `hooks/recall-inject.ts` | 292 | 289 | 287 |
| `hooks/pulse-gate.ts` | 80 | 80 | 80 |

The forecast does not hold the edges of `flat-file-owner-cuts`. The merged base decides.
