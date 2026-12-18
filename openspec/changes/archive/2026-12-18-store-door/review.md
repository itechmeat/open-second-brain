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

1. Integrated input: the branch of `decouple-storage-and-diagnostics` at its commit "record the third part of the storage and diagnostics decoupling", with `kernel-doors`, `decouple-store-and-diagnostics` and `relocate-serving-and-migration` beneath it. The part was first built on an earlier tip of that branch, which differs from this one in six files (its own change documents and `tests/core/architecture/dependency-direction.test.ts`, `tests/core/architecture/serving-move-set.test.ts`), and was then moved onto this tip. The acceptance of items 22 to 30 ran on the moved tree.
2. Context measurement on the input: `0 3679 58` (extraction errors, incoming file pairs, distinct baseline files), against `0 3647 57` measured on 2026-12-13 before the prerequisites. The moved input gives the same values.
3. Actual path count of Part 1, `git diff --name-status --no-renames` against the input: 105 paths, of which 6 are this change's own artifacts added before implementation and 4 are test files of earlier changes corrected during acceptance (item 23). The 95 paths of the implementation: 24 under `src/core/store-engine/`, 18 under `src/core/store/` (17 adapters and the new leaf `format-doc-text.ts`), 15 under `verification/store-append/`, 10 under `tests/verification/store-append/`, 13 under `tests/contract/store-door/`, 3 store tests, the partition reach census, 3 files under `boundaries/`, the catalogue pair, the contract page, the remainder inventory, `docs/architecture.md`, `docs/catalog/store.json`, `package-files.txt` and `openclaw/index.js`. This is above the aim of 70 to 90: the model with its projections, traces and trace tooling takes 25 paths and the engine 24. No responsibility group was moved to Part 2, since the model and the read side are the two halves Decision 9 fixes for this part.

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
21. Boxes left open in `tasks.md` after the implementation: 0.3, 3.4, 4.4 and 5.1 to 5.4. Their acceptance run follows; 5.3 and 5.4 stay open (items 28 and 29).

### Acceptance on the moved input

22. Isolation: every suite and check ran with fresh temporary home, configuration, data, state, cache and runtime directories, `CI=true`, a short temporary directory of its own, no variable starting with `O2B`, `OSB` or `OPEN_SECOND_BRAIN`, and this checkout's `scripts/` first on the command search path as in CI. The reruns also removed the git identity variables of the shell, which `tests/core/brain/git/reader.test.ts` takes as the commit author: with them set it fails the same way on the input, without them it passes. Bun 1.4.5 ran the suites; the bundle was rebuilt with the pinned 1.4.4.
23. Four test files outside the Decision 8 allowlist pinned something this part moved; each failed on the part, passed on the input and was corrected in a commit of its own:
    - `tests/core/architecture/dependency-direction.test.ts` named the planned storage owner by the working name `core/store`. Decision 1 fixes the row as `core/store-engine` with the old feeds, so six storage cases found no storage file. One constant now holds the fixed name for the source tree and the synthetic catalogues.
    - `tests/core/store/fixtures/verified-prefixes-build.ts` replaced `ENVELOPE_RULES_VERSION` in the legacy `envelope.ts`; it now replaces it at its engine source.
    - `tests/core/search/brain-store-catch-up-races.test.ts` spied the legacy `readBlob`, which the shard read no longer reaches. Under the rules of Decision 8 the case now counts the looks at the blob's path through a `node:fs` spy and keeps its assertions; it passes on the input too.
    - `tests/scripts/verify-models-run.test.ts` pinned the real discovery to the pulse protocol and the sample. It now expects the seventeen store checks after them and rejects a run without them, and its stand-in answers the out-of-assumption control `concurrentStampsStale` with its expected word.
24. Box 0.3: on the input, `boundaries:check` against its own base is clean; `boundaries:report --json`, `boundaries:cycles --json` and both graph edge lists (14950 edges, 14311 importer edges, no extraction error) are retained outside the tree; `bun test tests/contract --timeout 60000` gives 18 files, 320 pass, 1 skip (a Windows-only path case), 0 fail.
25. Box 3.4: the product protections (`tests/core/brain/protect.test.ts`, `tests/core/store/protection-store.test.ts`), the registrations (`tests/contract/registration-per-domain.test.ts`) and the dispatch exceptions (the dynamic import cases of `dependency-direction.test.ts` and `tests/cli/entry-lazy.test.ts`) pass, and so do `verified-prefixes-mid-read.test.ts`, both pins and the six fault tests.
26. Box 4.4: `bun test tests/scripts/boundaries tests/core/architecture --timeout 60000` (the path filter takes the `boundaries-*` files under `tests/scripts/`): 63 files, 1724 pass, 0 fail. Against the input: listed cuts 598 to 595, unlisted 36 to 36, proposed cuts three removed and none added, baseline entries 1047 to 1044, breach counts unchanged, no file cycle through an engine file, and the unit cycle of item 11 grows from 53 to 54 units. On disposable copies of the tree, a type-only engine import of `src/core/store/reader.ts` fails the gate with M2 and fails the import-cycle and engine reach assertions; an engine import of a domain file fails the gate with M2 and the storage direction assertions; an unused exception in `module.json` fails the gate with M2, "no file of the module imports the exception". A run-time import of the same file stops module loading before any assertion, so the type-only edge is the discriminating probe.
27. Box 5.1: the named command ran 200 files (its path filter also takes `tests/core/store-migration/`): 2708 pass, 2 skip, 0 fail. Both skips are Windows-only cases, drive-qualified roots in `kernel-paths.test.ts` and appends from many processes in `appender.test.ts`. The start-up smoke with its real tree and inventory, the released-store inventory and both passes of 2.0.1, 2.2.0, 2.6.1 and 2.6.4, the golden store and the three surface tests ran without a skip. Box 5.2: the four surface scripts pass in their check form, and `tests/contract/snapshots/` and `tests/fixtures/released-stores/` show no tracked, untracked or ignored difference from the input.
28. Box 5.3, open: `bun run verify:models --json` discovered the pulse protocol (45 checks), the sample (3) and the store list (17) in name order, each check with its expected word, Quint 0.35.0 with Apalache 0.62.4, in 799 seconds; `--self-test` caught the bad model in 13 seconds; 812 seconds together, measured beside other heavy work on the machine (load average 15 to 28 on 16 cores). That exceeds the ten minutes the box names and stays under the thirty minutes of the CI job (item 15); the setup time and the Windows times of the new verification test files come only from a CI run of this part.
29. Box 5.4, open: the static gate (type check, lint, format, hardcoded paths, plugin mirrors, version sync, feature catalogue, link ratchet, package list and the base-aware boundary check) passes. `bun run test` ran in six groups over all 3019 test files: 40780 pass, 66 skip, 1 fail. The failure is "the check modules and their outside readers take the codes from the lower leaf" in `tests/core/brain/policy-signals.test.ts`, which fails the same way on the input: the input's storage decoupling made `src/cli/store-path.ts` and `src/core/brain/doctor/store-check.ts` read the check codes without extending the test's list. The Hermes plugin suite gives 232 tests, OK, with the same two Windows-only skips as on the input, and `test_static_schemas_match_live_tools_list` ran and passed (Python 3.14 here, 3.11 in CI). `check:hermes-scan` is safe with no critical or high finding. The MCP area in shared mode, with the forwarder built, gives 3916 pass, 1 skip, 0 fail. The OpenClaw bundle rebuilt with Bun 1.4.4 is byte-identical to the committed one; `bundle-node.test.ts` passes both cases under Node 24 without a skip; the bundle names the same external modules as on the input with the same two `node:child_process` importers and no `bun:ffi`, and the gate holds the engine's M3 ban on `node:child_process`. Still open: the input's failure above, outside this part, and the Windows live schema result, which only the Windows CI shard gives.
30. Box 5.5 rechecked: 105 paths against the input, the 101 of the implementation and the 4 test files of item 23. No product version, snapshot or released fixture change, and no change of the part outside its commits.

## Part 2 evidence: the write side, conformance and the archive

Part 2 is implemented on the Part 1 tree in this worktree (base: the
Part 1 branch tip as found, not `origin/main`). Everything below was
run in the isolated test environment (fresh temporary HOME, `CI=true`,
`O2B`/`OSB`/`OPEN_SECOND_BRAIN`/`GIT_AUTHOR`/`GIT_COMMITTER` variables
unset). No version was bumped, nothing was committed, and no pull
request was opened.

### What landed

- The complete door: `initStore` and the writable `openStore` (location
  and device checked before any refresh, held partitions recorded,
  format refreshed without downgrade), `appendRecord` and
  `appendRecords` (one reservation per batch under the bound clock
  lock, admission and membership before publication, blobs complete
  before lines, one write per shard under its lock, relocation settled
  before the reservation and rechecked under each shard lock, own-append
  evidence recorded, completed inputs attached non-enumerably to a
  failure after publication), `readStreamRecords` (no kept tails; gaps,
  pendings and seen-shard reporting at the door), and the resource
  operations `appendedByThisProcess` and `ownAppendCount`.
  `noteOwnAppend` is deleted with its last caller.
- `storeWriteAdmission()` in `src/core/store/appender.ts`: the single
  production admission (test isolation, the freeze lookup for the
  content lane with the audit lane's store writes, the view records of
  the `log` stream and the migration `settings` stream exempt, recorded
  requirements). The lookup resolves the marker without settling it, so
  it moves no file from inside an append, and refuses when a marker
  waits at a source the settling lookup would bring in. The admission
  census (`tests/core/architecture/store-admission-census.test.ts`)
  proves exactly one admission definition in `src/` and that every door
  `openStore` call under `src/` passes the factory with nothing after it
  that could replace the admission; both checks fail on synthetic
  intruders.
- Legacy adapters: `appender.ts` writes through an adopted or lazily
  opened engine handle (per-call clock and `afterShard` ride a
  delegating cell; the legacy floor reaches the engine key through a
  bridge for injected state directories), `store-open.ts` opens through
  the door and adopts the handle, `store-init.ts` keeps the legacy
  refusal order in front of the door init, `own-appends.ts` reads the
  engine evidence over the legacy default resources, and
  `read/stream-read.ts` delegates whole reads to the engine stream
  read (kept tails and a relocated root stay on its loop over the engine
  shard reader). `src/cli/store.ts`
  creates and claims through the door with an owned resource object, and
  `src/core/view/writer.ts` accepts engine handles beside legacy
  descriptors. No on-disk format, record shape or legacy signature changed.
- Conformance: `verification/store-append/mapping.md`, the trace replay
  (`replay.test.ts`, six kept traces, facts compared after every door
  step), the generated properties with counted situations and a biased
  generator shown to miss its threshold (`properties.test.ts`), and
  five seeded faults under `faults/` whose checks pass on the checkout
  door and fail on staged copies with the named discrepancies
  (`unheld-input-written`, `stamp-not-advanced-after-restart`,
  `duplicate-stamp`, `reply-not-after-peer`, `pending-treated-complete`;
  repeated three times without a flake).
- The contract page now states all six promises for the complete door
  with the exceptions section removed, and the invariant rows are
  conformant and gated with per-row evidence keys.

### Checks observed

- `tests/contract/store-door/`: 206 tests in the first full run, then
  extended by the init, writes, stream and isolation suites (541 tests
  across `tests/contract/`, 0 fail).
- `tests/verification/store-append/`: 73 tests, 0 fail. Model checks
  for `store-append` only: every check has its expected word (the five
  invariants pass; controls and witnesses fail as recorded).
- `tests/core/store/`: 2157 pass, 1 skip, 0 fail (164 files).
- `tests/cli/store-shard.test.ts`, `tests/cli/store-device.test.ts`,
  `tests/core/view/`: 762 pass, 0 fail (43 files).
- The six allowlisted fault tests pass after their spy seams moved to
  filesystem races or the door (relocation destination replacement and
  blob placement in `relocation-redirect.test.ts`, the lost init race
  in `store-init.test.ts`, the trace derivation and discovery tests
  untouched). The release-failure case keeps its legacy meaning: the
  production lock binding reports release failures itself and returns
  the value, so appends stand as written; a throwing lock service ends
  the batch with its snapshot attached.
- Disabled-behaviour runs (each guard disabled on a temporary copy, the
  matching test required to fail): admission call, membership check,
  closed-handle liveness, spill cap off by one, init candidate
  validation, location lexical check, format downgrade guard,
  own-append recording, partial-batch snapshot, seen recording, stream
  collection hint and stream gap naming. All twelve failed their
  matching test as required; the working tree was restored after each.
- `bun run typecheck`: clean. `bun run lint`: exit 0 (warnings are the
  tree's standing ones). `bun run fmt:check`: clean.
  `bun run catalog:check`: `feature catalog check: ok`.
  `pack-manifest` regenerated (2308 packed paths) and verified.
  The OpenClaw bundle was regenerated with `bunx bun@1.4.4 run
  build:openclaw` (199 modules). Both surface checks and the store
  golden check exit 0. The module catalogue document was regenerated
  (`boundaries:catalogue` RESULT pass).
- Boundaries against the Part 1 base: `boundaries: updated 0 files`,
  then `boundaries: ok`. Against `origin/main` the check reports 10
  findings, every one a cycle cut of the Part 1 stack that `origin/main`
  does not hold yet (the merge base is 25 commits behind this tree);
  none names a Part 2 file. The base for Part 2 measurement is this
  tree, per the task note in 7.1.

### Deviations and open boxes

- The admission freeze lookup first landed as a lazy `require` of the
  content-write gate. That form has no baseline entry available to it,
  a static import of the gate closed a module cycle through the state
  layout (the cycle census fails), and a deferred preload at module
  load deadlocked the hook writer entry point in acceptance. The
  lookup is a static import now. Three leaf modules carry what the
  cycle needed apart (`store-inspect.ts` for the identity, held and
  inspection reads, `store-handle.ts` for the descriptor type and
  `digest-streams.ts` for the stream refs and cut entry), the state
  layout, the store-only check, the seen ledger, the switch facts,
  the newest records and the state digest read from them, and the
  legacy open and the digest re-export the moved names. The remainder
  inventory claims the three files. The architecture and boundaries
  suites pass on this form (1849 tests), and the boundary check
  against the Part 1 base passes with an empty update.
- 5.3 stands as Part 1 left it: the ten-minute bound for
  `verify:models` was already exceeded at the Part 1 measurement
  (799 s under load); the `store-append` subset passes here on the
  unchanged model. 5.4 (the full `bun run test` gate) was not rerun in
  full; the affected suites above were run instead. 9.1 is therefore
  left unticked, with this accounting in its place. Completion run:
  the full suite was then run directory by directory in the
  foreground; sections 4 and 5 were rerun on the Part 2 tree (surface
  and golden checks, catalogue aid, boundary update with an empty
  result, released upgrades inside the contract suite, and the model
  protocols one at a time). The only failures beyond this part are
  the four shared-process cases in `tests/mcp`, the two shared-process
  cases in `tests/cli`, and one TOML nesting case in
  `tests/core/brain`, each reproduced unchanged on the Part 1 base.
  9.1 stays unticked because the ten-minute bound of 5.3 is not met
  and the Windows measurements remain CI-only.
- An engine handle anchors its appends at the root the open settled
  on, following one further relocation from there, as the legacy writer
  anchored at the descriptor root. The legacy adapter keeps no separate
  legacy anchor, and an anchor at the handed root spun forever for a
  handle opened through a redirect. Appends anchor at the settled root
  in both `settleTarget` and `targetStands`, and re-settlement is
  bounded per batch,
  with regression tests in `tests/core/store/relocation-redirect.test.ts`
  and `tests/contract/store-door/writes-relocation.test.ts`.
- Deviation (settings exemption, Decision 3): the migration
  `settings` stream is exempt from the door freeze. The legacy
  semantics stay, because the
  legacy appender froze nothing, and the freeze of content writers
  stays above the door, where every legacy content writer already
  passes its vault freeze check. Against Decision 3 this is a stated
  deviation: a direct door caller writing `settings` bypasses the
  mandatory freeze at the door (only `settings-store-commit.ts`
  checked above it before; every settings writer now relies on its
  own above-door check). The settling lookup no longer runs from
  inside an append: see the freeze settlement paragraph below.
- The audit lane at the door is exempt by lane from one shared list
  (`AUDIT_LANE_STORE_WRITES` in `src/core/store/freeze-gate.ts`): the
  `log` stream's `log-event` kind and the `events` stream's
  `attestation` kind. The vault-side audit lane derives from the same
  list (the log appender and the attestation writer are its only
  store-writing members; the freeze marker writer and the key
  generator write no store record, and the migration snapshot reaches
  the store only through the log appender). A switched-machine
  regression in `tests/core/brain/store-only/freeze-audit-lane.test.ts`
  writes an attestation and a log event while frozen, refuses a
  content write through the door, and pins the exemption list. The
  door's freeze exemption is this list, the view records below and the
  `settings` stream; it is not the audit list alone.
- The legacy clock reservation (`clock-store.ts`) remains for its
  readers (`observeClock`); the engine reserves through its own port of
  the same file protocol under the same lock. The two meet at the lock
  and the file, and both directions are covered by the lock interplay
  cases.

- Deviation (allowlist, Decision 8): three new files and seven
  rewrites outside the allowlist are cycle cuts for the admission
  freeze lookup, recorded here in full. New files:
  `src/core/store/store-handle.ts` (the descriptor type, cut from the
  legacy open), `src/core/store/store-inspect.ts` (the identity, held
  and inspection reads, cut from the legacy open), and
  `src/core/store/digest-streams.ts` (the stream refs and cut entry
  the state digest needs). Importer rewrites onto those leaves:
  `src/core/state/layout.ts`, `src/core/store/newest-records.ts`,
  `src/core/store/read/store-entities.ts`, `src/core/store/state-digest.ts`,
  `src/core/store/store-only.ts` and `src/core/store/switch-facts.ts`.
  Test helper edited outside the allowlist:
  `tests/helpers/held-partitions.ts`. The reason in every case is the
  same: a static import of the content-write gate closed a module
  cycle through the state layout, and the leaves carry exactly the
  names the cycle needed apart, with no behaviour change.
- Deviation (door exports for the legacy adapters): one implementation per
  responsibility is now reached through the door, so the door gained
  four values beyond Decision 2's table: `buildRecord` and
  `initPreflight` and `createFileOnce` and `writeBlob`, exported for
  the legacy adapters (`envelope.ts`, `store-init.ts`, `blobs.ts`)
  that delegate to them. No existing signature changed; the surface
  pin in `tests/contract/store-door/surface.test.ts` records the
  additions. Test files outside the original allowlist:
  `tests/contract/store-door/writes-relocation.test.ts`,
  `tests/core/brain/store-only/freeze-audit-lane.test.ts`,
  `tests/verification/store-append/fault-check-legacy.ts` and
  `tests/verification/store-append/faults/blob-publication.patch`.
- Declared behaviour (hand-built descriptors): a hand-built legacy
  descriptor's first append opens the engine handle, which refreshes
  `FORMAT.md`, records held partitions, and checks identity, held
  history and that the root exists. The legacy writer did none of
  this. The behaviour is stricter and is declared here rather than
  changed. A descriptor's own `partitions` set still bounds its batch
  (`PartitionUnavailableError`, as the legacy writer raised it), and a
  root that holds another store than the descriptor names takes no
  write (`StoreIdentityError`).
- Declared behaviour (own-append count): the engine's own-append
  evidence is per resource object. A process append through a
  non-legacy resource (the `src/cli/store.ts` claim) does not move
  the legacy default count that `log-days.ts` relies on. It is
  harmless today because only `settings` is written that way.
- Mutation M11 (clock directory flush skipped) is killed: the flush
  test in `tests/contract/store-door/writes-relocation.test.ts` also
  requires an fsync of the clock's directory after the replace.

#### Merge with main and legacy behaviour kept

- Merge with `origin/main` (a merge commit, no rebase). The two
  generated files that conflicted, `package-files.txt` and
  `openclaw/index.js`, were regenerated, the bundle with the CI-pinned
  Bun 1.4.4 in a clean copy with a real install. Two semantic breaks
  of the merge are repaired: `src/core/store-engine/open.ts` passes
  `process.platform` to `isUsableLocalDeviceId`, whose platform became
  required on `main` (so a reserved Windows device name is refused at
  the writable open again), and the freeze regression test passes the
  `deviceId` that `freezeVault` now requires.
- Label rule (deviation removed): the shared record builder
  (`src/core/store-engine/record-build.ts`) had refused labels with
  surrounding whitespace or any control character, with new messages,
  although the reader and `isRecordLabel` accept them, so
  audit rows and migrated rows whose actor carries such a character
  would have thrown. The builder now decides by the reader's own
  `isRecordLabel` (a non-empty string after trimming, at most 200
  characters, no CR or LF) and gives the legacy messages.
  `tests/contract/store-door/record-labels.test.ts` builds and writes,
  through the door and the legacy appender, every label of a corpus the
  rule accepts, and requires both builders to refuse the rest with the
  legacy messages.
- Freeze settlement (Decision 3): `assertStoreContentWrite` itself had
  been switched to a peek, so the content writers
  above the door (settings commits, schema mutations, lifecycle writes,
  lane page writes) no longer settled a pending freeze marker, and the
  paragraph that said the settling read above the door was unchanged
  was false. `assertStoreContentWrite` settles again, exactly as on the
  base. The door admission has its own check,
  `assertStoreAppendNotFrozen`, which moves no file and refuses when the
  marker is at the resolved root or at any source the settling lookup
  would adopt, seed or restore into it right now. Both follow one list
  of settling steps in `src/core/state/machine-state.ts`
  (`settleSteps`), which `machineStateLocation` executes and
  `pendingStateSources` only reads, through the peeked layout
  (`peekStateLayout` in `src/core/state/layout.ts`). The peeked read had
  also filled the resolved-path cache that the settling
  read takes as already settled, so a door append made a later settling
  read in that process skip settlement; the peeked read now keeps its
  own cache and the marker stamps are keyed by path. The door has no
  vault, so its lookup is the no-vault one (the folder of all stores
  and the migration backup); a vault's fresh-vault folders are pending
  sources of that vault's lookup. Tests:
  `tests/core/brain/store-only/freeze-pending-marker.test.ts` (each
  pending source refused by the non-moving check and left in place,
  then settled and refused above the door; each above-door caller
  refused with the marker restored) and the door case in
  `freeze-audit-lane.test.ts`, which now requires a refusal.
- View records while frozen (legacy semantics kept): the door exemption
  had been narrowed to the audit list, so the view
  writer's `view-render`, `view-pass` and `view-replaced` records in
  the `log` stream were refused on a frozen store-only machine, and the
  paragraph that called the exemption "exactly this list" and the
  legacy semantics was untrue. The exemption chosen is the narrowest
  that equals the base for those writes: exactly those three kinds in
  the `log` stream (`VIEW_LOG_STORE_WRITES` in `freeze-gate.ts`), beside
  the audit list and the `settings` stream. The base wrote them while
  frozen because the legacy appender froze nothing, and the view writer
  has no freeze check of its own. The only other kind written to the
  `log` stream under `src/` is `log-event`, which the audit list holds. A test pins the list to the view's constants and
  writes each kind while frozen.
- Deviation (view edit records while frozen): `ingestVersion` in
  `src/core/view/view-records.ts` writes a replaced version's
  `view-replaced` record and the human records read out of it (such as
  `view-correction` and `view-addition` in `events`, or topic records in
  `topics`) as one batch through `appendRecords`, in that order. The
  admission judges the whole batch before any stamp is reserved, and
  the human records are content, so on a frozen store-only machine a
  version that carries an edit is refused with `VaultFrozenError` and
  writes no record. The base wrote all of them while frozen, because
  the legacy appender froze nothing. The version's blob is written
  before the batch, as on the base, and stays unnamed by any record
  after a refusal. The page and any conflict copy keep the edit and no
  record marks the version as read, so the first pass after the freeze
  lifts reads the same bytes as an edit and writes the whole batch. A
  version without edits (kept for recovery only, or read into no
  record) is a lone `view-replaced` and is still written while frozen,
  as on the base. On an unfrozen machine the records, their shards,
  order, stamps and id order are those the separate appends wrote
  before. The cases under "a replaced version and its human edits on a
  frozen switched machine" in
  `tests/core/brain/store-only/freeze-audit-lane.test.ts` pin the
  refusal, the write after the freeze lifts and the lone exempt
  `view-replaced`. What the user sees: a frozen view pass that meets a
  page carrying a human edit stops at that page with the error, so no
  later page of that pass is rendered and the pass returns no report.
  `o2b view render` answers it as refused (exit 1, the freeze notice as
  its error line, `ok: false` with `--json`), and `o2b view accept
  --apply` of a kept large edit answers the same way, as it answers an
  unavailable partition. The automatic pass (the session-start hook,
  the end of a dream pass, the migration and repair workers) returns it
  as a failed pass with the `error` status, which the hook audits and
  the dream summary and the migration log report, never as rendered,
  and its host goes on. The base rendered and stored the edit while
  frozen. The case "a view pass on a frozen switched machine" in the
  same test file drives the pass, and `tests/cli/view-frozen.test.ts`
  pins both verbs.
- Stream reads at a relocated root (deviation removed): the legacy
  `readStreamRecords` delegated to the engine through a read-only open
  that follows one relocation, so a process holding a pre-relocation
  root read the new root's records against the old root's listing and
  seen ledger, or was refused on an unreadable marker. The base reads
  `root` as given, and the design orders no change, so the adapter now
  answers through the legacy loop whenever the open followed a move or
  refused it (`tests/core/store/stream-read-relocated.test.ts`).
- Admission census (Decision 8 and task 7.3): the census moved out of
  `tests/core/architecture/write-site-census.test.ts`, which is back to
  its base content, into
  `tests/core/architecture/store-admission-census.test.ts`, to keep a
  test file under 700 lines. It now closes the remaining bypasses: any
  spread after the factory spread makes the open unadmitted; any
  `assertWriteAllowed` property, accessor, class field, function or
  assignment with any initializer is a definition, except a pass-through
  of an admission's own function; namespace and renamed imports of the
  door's `openStore` are followed, and an alias, a destructuring, an
  indexed access, a re-export or a dynamic import of the door counts
  as an unadmitted open; the factory spread counts only when it is the
  storage-owned `storeWriteAdmission`.
- The concurrent seeded fault and the other fault-check scenarios bind
  the host lock the composition binds (`withLocalLock`,
  `processLockHeld`, `waitForRelocation`) instead of a mkdir lock of
  their own.
- Paths outside the allowlist, beyond those named above: the changes
  before the merge with main edited `src/core/store/freeze-gate.ts` and
  `src/core/store/content-write-gates.ts` (the freeze check of the
  admission), `src/core/brain/freeze-marker.ts` (re-exports of the new
  freeze names), `src/core/board/write.ts` (a comment that named the
  deleted `tickClockMany`), `tests/core/architecture/module-cycles.test.ts`
  (a cut that no longer exists), and `tests/core/store/hlc.test.ts` and
  `tests/core/store/background-lock-wait.test.ts` (their tick driver
  after `tickClock` and `tickClockMany` were deleted). The merge with
  main and the kept legacy behaviour add
  `src/core/state/machine-state.ts` and `src/core/state/layout.ts`
  (the shared settling steps), and the new test files
  `tests/core/architecture/store-admission-census.test.ts`,
  `tests/core/brain/store-only/freeze-pending-marker.test.ts` and
  `tests/core/store/stream-read-relocated.test.ts`.
- Task 10.1 is unticked: this record does not yet hold the pass results
  of each kept release or the state ownership of Part 2, which the box
  requires.

### Archive

The archive step was taken back: the change moved
from `openspec/changes/archive/2026-12-14-store-door/` back to
`openspec/changes/store-door/`, the `openspec/specs/store-door/spec.md`
the archive step created was removed, and boxes 10.2, 11.1 and 11.2
were unticked (5.3, 5.4 and 9.1 were already unticked). The archive
will be a later step, taken only with implementation complete.

### Archive, taken

The archive was taken with implementation complete, in the pull request that also archives `decouple-store-and-diagnostics`, `decouple-storage-and-diagnostics` and `relocate-serving-and-migration`. Boxes 5.3, 5.4, 9.1, 10.1, 10.2, 11.1 and 11.2 are ticked on the records of `tasks.md`, which supersede the sections above, and the record of the archive there states the deviation of 11.1 and the result of 11.2. The Windows live schema result and the timing data stay with CI, as the final section of `tasks.md` states.
