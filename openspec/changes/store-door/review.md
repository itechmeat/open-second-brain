# Review

## First round

| Finding | Disposition | Changed artifacts |
| --- | --- | --- |
| 1. Blocker | Applied. Complete the error and result exports, share constructor identity and keep safe filesystem primitives inside the engine. | `design.md` Decisions 2, 4 and 5, `specs/store-door/spec.md`, `tasks.md` |
| 2. Blocker | Applied. Reject the R1 exception and the four moves, keep named clock and torn-line adapters and remove shim bookkeeping. | `proposal.md`, `design.md` Decisions 1, 2, 5 and 8, `specs/store-door/spec.md`, `tasks.md` |
| 3. Blocker | Applied. Add device-free read-only handles, explicit seen recording, shard enumeration and refusal on every unheld read. | `design.md` Decisions 2, 3, 6 and 7, `specs/store-door/spec.md`, `tasks.md` |
| 4. Blocker | Applied. Fix the kernel scope, typed service inputs, shared resources, external binding and error-local partial results after close. | `design.md` Decisions 1 to 3 and 5, `specs/store-door/spec.md`, `tasks.md` |
| 5. Major | Applied with the settlement correction in Decision 4. Only the state command moved. Keep both view-writer inputs, retirement and collection support, and all six fault tests through public seams. | `design.md` Context and Decisions 4 and 8, `specs/store-door/spec.md`, `tasks.md` |
| 6. Major | Applied. Bound clock exclusion separately from shard takeover, test competing writers and reproduce each trace from its manifest. | `design.md` Decision 6, `specs/store-door/spec.md`, `tasks.md` |
| 7. Major | Applied. Cover plugin hosts, shared MCP, verification time, Windows path refusal and portable fault injection. | `design.md` Decisions 3, 6 and 7, `specs/store-door/spec.md`, `tasks.md` |
| 8. Major | Applied. Check the inventory against exports and expiry predicates, compile negative fixtures and cover all four refusal groups. | `design.md` Decisions 4, 6 and 7, `specs/store-door/spec.md`, `tasks.md` |
| 9. Minor | Applied. Confirm `core/store-engine`, reject the R1 exception and limit implementation to the revised Decision 8 allowlist including `tests/mcp/lane-private-partition-reach-census.tsv`. | `design.md`, `specs/store-door/spec.md`, `tasks.md`, `review.md` |

## Second round

Two independent finding lists, numbered here as list A and list B. Where they disagree the design section "Reconciled review points" gives the choice and the code that supports it.

| Finding | Disposition | Changed artifacts |
| --- | --- | --- |
| A1. Blocker, legacy bridges impossible behind opaque resources | Applied. The door gains resource operations for floors, own-append evidence and verified-prefix counters and flushing, a streaming `scanShard`, path reads and the five verification and prefix constants. `verified-prefixes.test.ts` joins the allowlist with its source pin retargeted. The legacy `afterShard` is kept, not replaced, because `src/core/store-migration/import-batch.ts` forwards it and the migration kill fixture relies on it; it maps to the new `onShardAppended` observer, and the door's failure case uses a `node:fs` spy. | `design.md` Decisions 2, 3, 5, 6, 8 and 9, `specs/store-door/spec.md`, `tasks.md` |
| A2. Major, format document M2 exception | Applied. The M2 target is the new leaf `format-doc-text.ts`, since `format-doc.ts` imports `fs-atomic.ts`. B found the ceiling consistent; the import decides. | `design.md` Decisions 4, 7 and 8, `tasks.md` |
| A3. Major, timing files | Applied. Per platform, a new test file above 5000 ms adds one run file under `.github/test-timings/<platform>/`; the starting maps are never edited. | `design.md` Decision 8, `tasks.md` |
| A4. Major, size | Applied with B5 as two pull requests near 70 to 90 paths each, not a model-only first part. | `design.md` Context and Decision 9, `proposal.md`, `tasks.md` |
| A5. Minor, `symbols-gone` wording | Applied, including `file-gone` for whole files whose owner is declared. | `design.md` Decision 4 |
| B1. Blocker, no read for a root that cannot be opened | Applied with A1. Path reads need no handle and change no state; trust and state base are explicit; the legacy adapter raises the floor itself, because legacy `scanShard` raises it today. | `design.md` Decisions 2, 5, 6 and 7, `specs/store-door/spec.md`, `tasks.md` |
| B2. Major, contradictory lock rules | Applied with the recommended option. Locking stays whole and single in `local-lock.ts` and `process-lock.ts`; the engine takes `withLock`, `processLockHeld`, `awaitProcessLock` and `processId`. A lock interplay case runs in both directions. | `design.md` Decisions 1, 3, 4, 6 and 7, `specs/store-door/spec.md`, `tasks.md` |
| B3. Major, admission as an arbitrary callback | Applied. `storeWriteAdmission()` in `src/core/store/appender.ts` is the only implementation, held by a census with a failing synthetic second definition. | `design.md` Decisions 3 and 8, `specs/store-door/spec.md`, `tasks.md` |
| B4. Major, error identity for three classes only | Applied for every door error class, with the re-exporting legacy files named and an iterating constructor test. | `design.md` Decision 5, `specs/store-door/spec.md`, `tasks.md` |
| B5. Major, size | Applied as two parts rather than three: the model joins the read side, and creation and stream reads join the write side because the legacy stream reader records seen shards and own-append evidence. | `design.md` Decision 9, `proposal.md`, `tasks.md` |
| B6. Minor, inventory page location | Applied. The inventory moves to `docs/module-store-remainder.md` and is stated not to be a contract page. | `design.md` Decisions 4 and 8, `tasks.md` |

## Verdict

Both rounds incorporated. Confirmation pending.
