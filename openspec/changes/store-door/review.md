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

## Part 1 evidence

### Input and size

1. Integrated input: the branch of `decouple-storage-and-diagnostics` as stacked under this change (its commit "record the third part of the storage and diagnostics decoupling"), with `kernel-doors`, `decouple-store-and-diagnostics` and `relocate-serving-and-migration` beneath it. That branch has since been rewritten upstream; the rewritten tip differs from the stacked input in six files (its own change documents and `tests/core/architecture/dependency-direction.test.ts`, `tests/core/architecture/serving-move-set.test.ts`), none of which this part touches.
2. Context measurement on the input: `0 3679 58` (extraction errors, incoming file pairs, distinct baseline files), against `0 3647 57` measured on 2026-12-13 before the prerequisites.
3. Actual path count of Part 1, `git diff --name-status --no-renames` against the stacked input: 101 paths, of which 6 are this change's own artifacts added before implementation. The 95 paths of the implementation: 24 under `src/core/store-engine/`, 18 under `src/core/store/` (17 adapters and the new leaf `format-doc-text.ts`), 15 under `verification/store-append/`, 10 under `tests/verification/store-append/`, 13 under `tests/contract/store-door/`, 3 store tests, the partition reach census, 3 files under `boundaries/`, the catalogue pair, the contract page, the remainder inventory, `docs/architecture.md`, `docs/catalog/store.json`, `package-files.txt` and `openclaw/index.js`. This is above the aim of 70 to 90: the model with its projections, traces and trace tooling takes 25 paths and the engine 24. No responsibility group was moved to Part 2, since the model and the read side are the two halves Decision 9 fixes for this part.

### In-place extraction and shared paths

4. No relocation, shim, shim removal or importer rewrite. `src/core/reliability/command-bridge.ts` and `src/core/store/compare.ts` are untouched. Protocol code moved by value into new engine files; the legacy files keep their paths and signatures and forward by name.
5. Named adapters: `hlc.ts` and `torn-line.ts` re-export from the door; `ulid.ts`, `fold.ts`, `device-retirement.ts`, `store-paths.ts` re-export `isUlid`, `prepareRecords`, `latestRetirements` and `shardRelPath`; `envelope.ts` re-exports the check and keeps the writer's `buildRecord`; `reader.ts`, `shard-list.ts`, `clock-floor.ts` and `verified-prefixes.ts` are adapters over the path reads and resource operations with one legacy default resource object, held by `clock-floor.ts`; `store-open.ts` inspects through the door. Every door error class is defined once in the engine and re-exported by `store-open.ts`, `store-init.ts`, `appender.ts`, `local-lock.ts`, `envelope.ts` and `safe-fs.ts`.
6. Resolved shared paths: the six fault tests of Decision 8 were run; only `relocation-redirect.test.ts` had a spy the read side bypasses (its inspection case spied the legacy relocation reader), and that case now injects through a `node:fs` spy and still asserts the injection fired. The other five pass unchanged. `envelope-rules-pin.test.ts` pins the engine's defining sources; every declaration digest is unchanged and only the whole-file digest of the engine's `envelope.ts` was re-pinned, with the verdict corpus captured before the move proving the same verdicts on 31 valid and invalid lines. `verified-prefixes.test.ts` reads the read-chunk pin from the engine's `scan.ts`. In `tests/mcp/lane-private-partition-reach-census.tsv` the row of the legacy flush gives way to the two rows of the engine's file publication. The write-site census needed no change in this part.

### Exceptions

7. `module.json` lists one undeclared dependency, `core/store/constants.ts`. The leaf `format-doc-text.ts` exists and `format-doc.ts` re-exports from it, but no engine file reads the format text before the writable open of Part 2, so it is not listed yet: an unused entry is an error under M2.
8. The T3 exception of Decision 9 is stated on the contract page: the five invariants stand at `modelled`; conformance, properties and seeded faults follow in Part 2.
9. Deferred ownership: `docs/module-store-remainder.md` lists 158 rows over the 125 files left in the old feeds (one validated dormant forwarder, `src/core/state/migrate.ts`, reported apart with no importer).

### Boundaries and cycles

10. `boundaries:update` recorded the declaration and removed three baseline entries and three listed cuts that the adapters made obsolete; a second update was empty. No engine D1 debt, no new R4 entry. Proposed cuts: three removed, none added; listed cuts 598 to 595, unlisted 36 to 36.
11. The unit `core/store-engine` joins the existing large unit cycle: its one exception imports `core/store/constants.ts`, a file of the unit `core/store`, whose adapters import the door. No file cycle passes through an engine file; the unit cycle ends when the format vocabulary moves into the engine.
12. Catalogue: `check` and `doc` pass; on temporary copies a changed tier, a removed feed of the new unit and a stale dependency of an undeclared row fail `check`, and a different documented tier fails `doc`.

### Checks per promise in this part

13. Promise 2: `tests/contract/store-door/held-partitions.test.ts` and the unheld cases of `refusals.test.ts`. Promise 5: `reads.test.ts` and the order cases of `parity.test.ts`. Promise 6: `resources.test.ts`, including the decoy default, a copied id, one root under two state bases, all prefix modes, close and the legacy bridge and receive rule. Door: `surface.test.ts`; errors: `errors.test.ts`; reachability: `reach.test.ts`; inventory: `inventory.test.ts`.

### Model

14. `bun run verify:models --only store-append --json`: every invariant PASS, every control and witness FAIL, Quint 0.35.0 with Apalache 0.62.4, seventeen checks in 216 seconds. Bounds, assumptions and the classification of the one unexpected counterexample are in `verification/store-append/decisions.md`; six kept witness traces re-derive from `traces/manifest.json`.

### Deviations and silences

15. The design names a ten-minute verification job; the job's timeout in `.github/workflows/ci.yml` is thirty minutes, and the store list adds about three and a half minutes to the existing lists.
16. The verified-prefix memory reads the wall clock for its racy window instead of the context's `now`: the window compares with the file system's own times, so an injected or frozen clock would make the stamp rule unsound. The design is silent on this.
17. Raw utilities stay in both places where the exact door leaves no forwarding name: the relocation reading of `relocation-target.ts` (the relocation command needs its other exports), the read primitives of `safe-fs.ts`, the blob read of `blobs.ts`, the quarantine read of `shard-quarantine.ts`, the body helpers of `envelope.ts`, the shard name helpers of `shard-list.ts` and the identity reading of `store-open.ts` that the legacy writable open and initialisation still use until Part 2.
18. A legacy floor is keyed by the store id the root's identity files name and the process's state base; a root whose partitions name no single valid id has no floor, where the legacy map raised one by root alone.
19. The legacy adapters hand the door absolute normalised paths: a relative or unnormalised legacy argument is resolved against the working directory, as the legacy reads always did.
20. The handle reads accept read-only handles; Part 2 widens them to writable handles. A destination swapped during a lock wait is a write-side case and belongs to Part 2.
21. Boxes left open in `tasks.md`: 0.3 (the run of `tests/contract` on the input), 3.4 (the product protection, registration and dispatch suites), 4.4 (the boundary and architecture suites) and 5.1 to 5.4 (the acceptance gate: the store, contract and verification suites, the four surface scripts, the timed full `verify:models` with its self-test, the local gate, the Hermes and shared-mode runs and the OpenClaw bundle test under Node). They belong to the acceptance run of this part on its tree and were not made for this record. The static checks, the files this part adds or changes and the store list of the model checker ran and passed.
