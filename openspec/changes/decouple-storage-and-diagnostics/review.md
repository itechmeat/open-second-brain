# Carried findings and resolutions

## Findings

| Finding | Resolution | Changed files |
| --- | --- | --- |
| 1. MCP entry handoff | Fixed. Existing launchers, forwarder and CLI entry preserved without a relay. In-process runners, tool-call and shared lifecycle specified. Only the three listed dynamic imports may remain while their removal conditions are unmet. Existing shared control verbs retained. | `design.md`, `tasks.md`, `specs/dependency-direction/spec.md` |
| 2. Repair reachability | Fixed. Lower signal facts and separate code declarations preserve census coverage. Named composition bindings retain the live repair driver. | `design.md`, `tasks.md`, `specs/dependency-direction/spec.md` |
| 3. Archived-tree pass | Fixed. Three ordered registrations and explicit archive exclusions specified. | `design.md`, `tasks.md`, `specs/dependency-direction/spec.md` |
| 4. Storage ownership and host effects | Fixed. Migration relocation and settlement are prerequisites. Four flat-root orchestrators receive domain owners. Storage retains settlement. Bound both lock and owner protection transfers under phase 1 policy. | `design.md`, `tasks.md` |
| 5. Operational status | Fixed. `core/delivery` owns the existing status implementation. Both ownership mappings remain observable. | `design.md`, `tasks.md`, `specs/dependency-direction/spec.md` |
| 6. Storage mechanisms | Fixed. Mandatory storage-owned requirement enforcement, kernel version comparison, delivery-owned status and explicit topic contributions specified. | `design.md`, `tasks.md`, `specs/dependency-direction/spec.md` |
| 7. Serving ownership | Fixed. Planned serving unit, host classification, catalogue reconciliation and explicit same-owner doors specified. | `design.md`, `tasks.md` |
| 8. Compatibility gates | Fixed. Added live plugin schema checks, shared MCP mode, Hermes scan, registry installation and the OpenClaw import census update. | `tasks.md` |
| 9. Host checks and readiness | Fixed. Composition registration precedes physical relocation. The readiness operation and its behaviour are included. | `design.md`, `tasks.md` |
| 10. Catalogue aid and archive | Fixed. The archived measurement path is explicit. Archive and timing procedures are untracked workflow bullets. | `tasks.md` |
| 11. Rows the first change handed over | Fixed. Each of the seven rows has a cut, a destination that comes before its importers in the catalogue order and an exact acceptance by the design measurement, the cycle report, the cut list and the frozen absence. The stance table moves with its primitives and carries its naming guard entry. Write advice and the finding reference projection need no exception. The three conditional CLI to MCP rows name the operations the first change left. | `design.md`, `tasks.md`, `proposal.md`, `specs/dependency-direction/spec.md` |
| 12. PR 2 profile cut | Fixed. PR 2 removes 14 of the 17 `cli->mcp` pairs: 13 at its rewrite into `src/core/serving/` and `src/cli/dispatch.ts` to `src/mcp/profiles.ts` with its profile cut, which adds `src/core/serving/tool-profiles.ts` and keeps `src/mcp/profiles.ts` in MCP. The allowlist names both files. | `design.md`, `tasks.md` |
| 13. Uncertainty stream exports | Fixed. `uncertainStream`, `UncertainAdmission` and the private `AdmittingUncertainStream` and `countFor` move with `pushUncertain` into `src/core/integrity/swept-read.ts`. Task 4.5c covers admission through `uncertainStream(admit)`. | `design.md`, `tasks.md` |
| 14. Repair binding state of `health-tools.ts` | Fixed. Before 4.6 its remaining import of `diagnostics.ts` names `applyRepair` alone, read from the import declarations because the measurement prints no names. After 4.6 it holds no such import or the exact designated binding, and 4.7 repeats the acceptance on that state. The binding files may take the types of the bound operations by name, today `RepairOutcome` in the CLI doctor verb. | `design.md`, `tasks.md` |
| 15. Negative control of the naming guard | Fixed. The clone tracks the new file in its index, and the lines copied and removed come from the guard's own report of the 32 counted hits, never from the table by eye. | `tasks.md` |
| 16. Frozen absence of the handed-over rows | Fixed. A second list `HANDED_OVER_PAIRS` holds nine pairs with a length assertion of 9. `RETIRED_PAIRS` and its assertion of 20 stay unchanged. The near-duplicate pair is not frozen because its import stays. | `design.md`, `tasks.md` |
| 17. Size | Fixed. Three parts of one change in design Decision 7, each with its own tasks and acceptance in `tasks.md`. The two proposed orders disagreed. The code supports the handed-over rows first inside a whole diagnostics part, the liveness split with the entry work and the storage operations last, for the reasons in Decision 7. The recount gives about 275 to 345 changed files, so the parts stay above the target on average. | `design.md`, `tasks.md`, `proposal.md` |
| 18. Census rows of the split files | Fixed. Tasks 4.5c and 4.5d move the rows of `tests/core/architecture/log-reader-census.test.ts` and `tests/core/brain/continuity/reader-census.test.ts` to the files that now read, with classification and reason unchanged, and run both censuses. The row this fix kept on `doctor/records.ts` is corrected by finding 24. | `design.md`, `tasks.md` |
| 19. Type pin of the spelled sweep code | Fixed. A misspelling of the code kept in `doctor/unreadable-path.ts` fails the type check against `DegradationCode` from the `core/integrity` door, shown by task 4.5c in a temporary clone. The pin on the declaration this fix chose is corrected by finding 23. | `design.md`, `tasks.md` |
| 20. Order of the finding reference cut | Fixed. Task 4.5k imports `extractId` from its present place in the same module. If Part 3 lowers it, task 3.3 rewrites the importer. | `design.md`, `tasks.md` |
| 21. Timing files | Fixed. The timing scripts on `main` write a new run file under `.github/test-timings/<platform>/` and never rewrite the starting maps. The follow-up uses the 5000 millisecond rule for each platform. | `tasks.md` |
| 22. Shared-mode temporary directory | Fixed. The isolated environment uses `mktemp -d -t XXX`, as `relocate-serving-and-migration` does, so the socket a handed-over process moves to stays under the path limit. | `design.md` |

The first change supplied launcher inspection, serving facts, in-place preparation, shared signal vocabulary, the vault-path leaf and status ownership. The mechanical change relocates prepared transports, the state migration command, owner protection, edit history and kernel parsers while preserving automatic settlement in storage. Retain all original findings above as acceptance constraints. Verify the effective graph through real callers, including any shim, and list dormant forwarding records separately.

## Second round

Two further reports checked the resolutions above against the specification and the source. Findings 23 to 26 were raised as major, 27 to 29 as minor. Where both reports raised a finding it has one row.

| Finding | Raised in | Resolution | Changed files |
| --- | --- | --- | --- |
| 23. Type pin on the census-read declaration | Both reports | Fixed. A `: DegradationCode` on `const VAULT_WALK_ENTRY_SKIPPED_CODE = "vault-walk-entry-skipped";` makes `CONSTANT_CODE_RE` and the `*_CODE` resolution of `tests/core/brain/doctor-exit-census.test.ts` miss the code, which both reports confirmed in the test source. The declaration stays unannotated and the code is pinned on the return type of `sweptPathWarning`, `DoctorIssue & { readonly code: DegradationCode }`. The reports disagreed on the mechanism: a separate `satisfies` statement or type constraint, or the return type. The code supports the return type: the one caller in `core/brain/doctor.ts` spreads the result into a `DoctorIssue`, which the intersection still satisfies, and no statement exists only for the type checker. Design Decision 3 states the reasons. | `design.md`, `tasks.md` |
| 24. Log-reader row left on `doctor/records.ts` | Both reports | Fixed. `storeLogDays`, the only counted call of `doctor/records.ts`, sits in `readLogSnapshot`, which moves, and `readAllLogRecords` calls only `readLogSnapshot`, which `LOG_READER_NAMES` does not hold. A row left behind fails the test that no table key outlives its call. Task 4.5c moves the row to `core/brain/notes/record-reads.ts` with class and reason unchanged, and the design states where the rows of `orphan-session-check.ts` go. | `design.md`, `tasks.md` |
| 25. Part 2 allowlist without the serving files | First report | Fixed. On `main` six of the files PR 2 relocates import the serving door, `src/mcp/drain.ts` among them, and D3 and D4 require the lazy operations in internal leaf files. Row 2 of "Allowlist by part" now holds every file under `src/core/serving/`, its new internal leaf files and every outside `src/` importer whose serving import Decision 1 routes through the door. Decision 1 and task 2.3 name the leaf files. | `design.md`, `tasks.md` |
| 26. Part 2 forbids the existing storage host residue | Both reports | Fixed. The design measurement gains the set `host`. On `main` it holds 41 pairs from 35 files, all to `core/machine`, the 41 imports against the plan the catalogue records, among them `core/store/reader.ts` reading `isValidDeviceId` from `core/config.ts`. Task 0.7 of Parts 2 and 3 records the residue by importer, target and imported names. The Part 2 acceptance, 1.5b, 3.9a, 3.9, Decision 2 and the Decision 4 row allow that residue unchanged or smaller plus the lock and ACL transfers, and reject any other host pair. | `design.md`, `tasks.md` |
| 27. Negative type control can fail on missing dependencies | First report | Fixed. Task 4.5c installs the locked dependencies in the temporary clone, shows the type check passes there and then requires the single error that the misspelt value is not assignable to `DegradationCode` on the return of `sweptPathWarning`. | `tasks.md` |
| 28. Removal-condition review in Part 1 | First report | Fixed. Step 6.3 and Decision 1 review the removal conditions of 7.1 in Parts 2 and 3. Part 1 records none and cannot edit `src/cli/dispatch.ts`. | `design.md`, `tasks.md` |
| 29. Part 3 allowlist without existing doors | First report | Fixed. Row 3 of "Allowlist by part" holds the existing `index.ts` and `module.json` files of affected declared units. `core/fs`, `core/integrity`, `core/paths` and `core/text` are declared today, and task 3.3 may lower `extractId` or a shared record interpretation into one of them. | `tasks.md` |

One report also noted that it could not see the inputs of the first round and so left their original severities unverified. That needs no change here. No finding this round touches the split of Decision 7: the estimates stay about 110 to 125, 90 to 110 and 75 to 110 changed files, and each part measures its scope again at its start.

## Part 1 implementation

Part 1 was implemented on top of the finished branch of `relocate-serving-and-migration` and rebased onto `main` once that change merged. The design measurement on `main` at that merge gives the same base figures as the finished branch, so every comparison below holds against `main`.

### Findings

| Finding | Disposition |
| --- | --- |
| 30. The ISO time parser was not relocated | Settled by deferral. The design read `parseIsoUtc` and `isValidIsoInstant` from the kernel file `core/text/iso-time.ts`, but the prerequisite change withheld that move: the `core/text` door exposes only `nearestName` and `normalizeForDedup`, a wider door is a change of the `kernel-doors` contract, and a relocation runs the three steps of R3, each in a pull request of its own that holds nothing else (R1), so no part of this change can hold it. Seven pairs to `core/brain/health/iso-time.ts` remain: four from core (`core/brain/health-baseline.ts`, both policy blocks, `core/search/embeddings/sunset.ts`), two from the command line and one from MCP, and operational status still loads that one pure file through the embedding policy. `PENDING_ISO_TIME_PAIRS` holds them as an exact list, so a new pair fails and a removed one must leave the list. Rule 7 of `tasks.md` names that list as the one temporary record, the acceptance of Part 1 and the rows of Decision 4 admit exactly its pairs, and Part 3 closes only once a change of its own has relocated the parser and the list is empty, with tasks 4.5a, 4.5b and 4.7 repeated then. The delta of `dependency-direction` states the contract at archive, which holds once the list is empty, and needs no change. |
| 31. The `core/integrity` door grows | Settled. Decision 3 exports the sweep reads and the uncertainty stream from `core/integrity/index.ts`, and the contract test of the kernel doors names the twelve values and four types beside the existing inventory. The delta `specs/kernel-doors/spec.md` of this change adds the same names as a row of `core/integrity` to the public inventory of the requirement on named kernel doors, and the proposal lists `kernel-doors` under its modified capabilities. |
| 32. The name of the moved entry shape | Settled. The design moves the entry shape of `DoctorUncertainEntry` without naming it. It is `UncertainEntry` in `core/integrity/swept-read.ts`; `doctor/report.ts` keeps `DoctorUncertainEntry` as an alias of it. |
| 33. The binding files of task 0.7 | Settled. The command line binds the doctor provider in `cli/brain/verbs/doctor.ts`, `health.ts`, `status.ts`, `summary.ts`, `trigger.ts`, `explorer.ts` and `vitals.ts`, and MCP in `mcp/brain/health-tools.ts`, `brief-tools.ts` and `workspace-tools.ts`, each with the names the permanent assertion lists. `brief-view-tools.ts` may hold no doctor pair after task 4.5k, so the operator summary takes the doctor pass from the brief dispatcher of `brief-tools.ts`. The repair driver is bound only in the doctor verb (`applyRepair`, `RepairOutcome`) and in `health-tools.ts` (`applyRepair`). |
| 34. The six installation and machine checks | Settled. Hypothesis 15 counts six host imports; they belong to five check objects: the session identity check, the lessons block check, the stale lock probe and the two discipline checks. One registration of the five is supplied per assembled pass. |
| 35. `lessonsBlockStates` has no outside consumer | Settled. No product file outside the doctor imports it on this base, so readiness needs no composition-supplied operation; its own tests cover order, approval filtering and a damaged ledger. |
| 36. A measured dependency of `core/brain/link-graph` | Settled. The session reference predicates and orphan repair read the sweep reads through the `core/integrity` door, which the row now measures in both catalogue forms. |
| 37. The size ceilings of `package-files.txt` | Settled. The write mode of the manifest script recomputes the size ceilings; the existing ceilings are kept, as task 5.7 requires, and only the path list changes. |
| 38. Device-local state during a read-only pass | Settled. A doctor pass leaves every file of the vault and the store unchanged; storage still settles device-local state on an ordinary read (the index location, a restored local copy), which is no effect of the pass. |

### Summary of Part 1

The design measurement on the base of this part gave `doctor-core` 19 pairs, `doctor-cli` 10, `doctor-mcp` 7 and `signals` 3. After the part `doctor-core` holds the four pending ISO time pairs, `signals` holds the two permitted repair bindings, and every other `doctor-cli` and `doctor-mcp` pair is a named composition binding, besides the three pending ISO time pairs of the entries. The sets `unit`, `rest` and `host` and the three `cli->mcp` direction faults are unchanged.

| Handed-over row | Destination | Retired cut line |
| --- | --- | --- |
| `link-graph/orphan-repair.ts` to `doctor/orphan-session-check.ts`, with its two type-only companions | `link-graph/session-refs.ts`, the sweep reads in `core/integrity` | The value line and both `all` lines |
| `page-lint.ts` to `doctor/records.ts` | `notes/record-reads.ts` | Yes |
| `stale-dependency.ts` to `doctor/records.ts` | `notes/record-reads.ts` | Yes |
| `observed-use.ts` to `health/contradiction.ts` | `policy/stance.ts` | Yes |
| `tensions.ts` to `health/contradiction.ts` | `policy/stance.ts` | Yes |
| `write-advisory.ts` to `health/contradiction.ts` | `write-advisory.ts` itself | Yes, with the line from `retire-siblings.ts` to `near-duplicate.ts` |
| `mcp/brain/brief-view-tools.ts` to `diagnostics.ts` | `render/finding-refs.ts` | None existed |

The design measurement prints none of the nine pairs, `HANDED_OVER_PAIRS` holds them and finds none, and the cycle report proposes none of them. `core/brain/near-duplicate.ts` belongs to `core/search` under the original mapping and to `core/text` under the corrected one; it imports only `core/brain/similarity.ts`, and the pairs from `write-advisory.ts` and `retire-siblings.ts` to it now follow the plan. The naming guard carries its entry to `policy/stance.ts` with rule, count 32 and reason unchanged; in a temporary clone it reported the 32 hits of the new file once the entry was removed, failed on a reported line copied into `health/contradiction.ts` and into another source file, and failed its count when one line was removed. A misspelt sweep code failed the type check with one error on the return of `sweptPathWarning`.

The baseline lost one D1 record (`doctor/unreadable-path.ts` to `integrity/degradation.ts`) and the cut list sixteen lines: the nine named lines and seven cuts of the other doctor consumers. A second update changes nothing, the cycle report has no new proposal and the same ten unlisted cuts, and `cuts.listed` fell from 653 to 637. The catalogue aid passes both forms and rejects a wrong dependency list and a wrong document row on temporary copies. The feature index was rebuilt for the tension feature's code path, the package list gained six source files and lost one, and the OpenClaw bundle rebuilt with Bun 1.4.4 is byte-identical.

The part changes 113 files outside `openspec/` and the two bookkeeping files, inside the estimate of about 110 to 125.

### Checks on `main`

After the rebase every runnable step that had not run was run in the isolated environment of the gate, against `main` with `relocate-serving-and-migration` merged.

| Step | Result |
| --- | --- |
| 0.1 | `relocate-serving-and-migration` is merged into `main` and this change is active at its path. |
| 0.2 | `bun install --frozen-lockfile` passes. |
| 0.5 and 5.1 | The design measurement on an export of `main` gives `doctor-core` 19, `doctor-cli` 10, `doctor-mcp` 7 and `signals` 3. On this part it gives `doctor-core` 4, `doctor-cli` 13, `doctor-mcp` 8 and `signals` 2: the seven pairs of `PENDING_ISO_TIME_PAIRS`, the two repair bindings and the named composition bindings. `unit`, `rest`, `host` and the three `cli->mcp` faults are the same on both. |
| 0.6, 6.1 to 6.3 | `bun test tests/contract --timeout 60000`: 320 pass, 0 fail, 1 skip that runs on Windows only, among them the surface snapshots, the stored-data golden tests and the upgrade tests of the four released stores. No snapshot, fixture or release file differs from `main`. The boundary check passes against `main`. |
| 1.4 | The eleven boundary gate, door, allowance, report, cycle-list and cycle-proposal test files with `tests/core/architecture/import-cycles.test.ts`, `dependency-direction.test.ts` and `status-ownership.test.ts`: 420 pass, 0 fail. |
| 4.3 | The absent root, unreadable root, missing vault and store-only tests with the read-only pass of `tests/core/brain/doctor-pass-recording.test.ts` and the repair consent tests: 227 pass, 0 fail. |
| 4.5i | The whole `tests/core/decision-model` directory with the five tension test files: 498 pass, 0 fail. |
| 4.5a, 4.5b, 4.7 | The consumers whose doctor pairs this part removed (digest, trigger scan and adapters, operator snapshot and summary), the health baseline, the lessons readiness check, the repair driver, the finding references and the three censuses: 241 pass, 0 fail. The diagnostic assertions and the status ownership test of the 1.4 row pass with `HANDED_OVER_PAIRS` at nine pairs, none present, and the pending list exact. |
| 5.2 and 5.3 | A second shrink against `main` updates no file. The cut list holds 637 lines and none of the nine handed-over lines; the cycle report proposes none of their pairs and keeps ten unlisted cuts. |
| 5.4 | The catalogue aid passes both forms and fails on a copy with a dependency list removed and on a copy with a document row changed. |
| 5.6 | Not rebuilt again: since the byte-identical rebuild above only a source comment changed, and the bundle holds no source comments. |
| 5.7, 6.15 | `bun run pack:check` passes with 2257 paths, the pack tests pass 13 of 13 and the registry installation test 5 of 5. |
| 6.5 to 6.11, 6.14, 6.16 | The type check, lint, format check, path check, plugin mirrors, version sync, feature catalogue, link ratchet, Hermes scan and `openspec validate decouple-storage-and-diagnostics --strict` pass. |
| 6.12 on Linux | The Python plugin tests run 232, OK, with two skips that run on Windows only; the live schema comparison ran. |

The whole suite of 6.4, the Windows half of 6.12 and the shared mode of 6.13 run in CI on the pull request and are not run on a workstation. Boxes P1.6 and P1.7 wait for that run.

## Verdict

Part 1 is implemented and ready for its pull request: `relocate-serving-and-migration` has merged, findings 30 and 31 are settled and every step of the gate that runs outside CI passes. It merges once CI passes 6.4, the Windows half of 6.12 and 6.13, which close P1.6 and P1.7. Parts 2 and 3 have not started.
