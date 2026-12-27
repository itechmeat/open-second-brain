# Tasks for the upkeep and diagnostics doors

Read `docs/module-conventions.md`, `docs/module-graduation.md`, then `proposal.md`, `design.md` and `specs/`.

## Rules

1. The base is the merged `search-door` with the correction `upkeep-data-guards`. `$T` is a temporary folder of your own; remove it at the end.
2. Tests use temporary vaults and stores from `tests/helpers/`, never the machine's configuration, vault or store.
3. Test first: see it fail for the reason it names, then write the code.
4. No shim, no edit of a file under `boundaries/` or `tests/contract/snapshots/` by hand. A file is removed only where design Decision 3 names it.
5. Record each disabled-behaviour run in `evidence.md` of this folder: test, behaviour disabled, command, failed assertion, restored result.
6. A difference from the design is written into the design with its reason before the code follows it.

## Order of the slices

Pull request 1 holds A to H and R, pull request 2 holds I to N. No slice needs the result of an unfinished neighbour. The tables name every file a slice shares with one. `host-group-doors` counts as a neighbour. "Upkeep" and "doctor" stand for `src/core/upkeep/` and `src/core/brain/doctor/`.

**Can start now, free of every neighbour:**

| Slice | Tasks | Files |
| --- | --- | --- |
| K correction, a separate change | `upkeep-data-guards` | upkeep `heal-run.ts`, `heal-enrich.ts`, `payload-inventory.ts` and a new file for the references in the store; doctor `payload-checks.ts`, `repair.ts`, `health/remediation.ts`, `exits.ts`; `src/core/vault.ts` and the writers of pages that use it; `src/cli/brain/verbs/payload.ts`, `lint.ts`, `tiers.ts`; new tests. Its merged diff is the list that counts |
| A safety tests | 1.1 to 1.7 | new files under `tests/core/brain/`, `tests/core/brain/maintenance/`, `tests/core/brain/doctor/` and `tests/contract/` |
| B index location | 2.1 | new `src/core/store/index-location.ts`; removed `src/core/search/paths.ts` and `src/core/search/brain-store/location.ts`; in `src/core/search/` `attestation-index-stamp.ts`, `cross-vault.ts`, `open.ts`, `search-config.ts`, `session-focus.ts`, `store.ts`, `types.ts`, `module.json`, and in its `brain-store/` `catch-up.ts`, `constants.ts`, `orphans.ts`, `shard-scan.ts`; `src/core/snapshots/snapshot.ts`; upkeep `storage/usage.ts`, `watchdog.ts` |
| F1 host file of the custom commands | 3.2 | new `src/core/runtime/custom-task-host.ts` with its test. Its caller changes in F3 |

These four share no file with each other. Three later slices touch files of K again and wait for its merge: F2 (`heal-run.ts`, `payload-inventory.ts`, its new file), I (its four doctor files) and H (its commands).

**Waits for one neighbour:**

| Slice | Tasks | Waits for | Files |
| --- | --- | --- | --- |
| J1 git questions | 6.2 | the correction `host-file-and-history-guards` that comes with `host-group-doors`, which edits other functions of the same file | `src/core/project-history/git/reader.ts`, one function added; its test |

**Can start now, but share a file with a neighbour.** The edits are additions or import lines; whichever merges second rebases.

| Slice | Tasks | Files | Shared with |
| --- | --- | --- | --- |
| C names | 2.2, 2.3 | `src/core/paths/policy-vocabulary.ts`, `health-defaults.ts`, `policy-errors.ts`, `index.ts`, `docs/modules/core/paths.md`; removed `check-codes.ts` and `lint-kinds.ts` in `src/core/brain/policy/signals/` and upkeep `storage/capacity-error.ts`; the two signal tables; `src/cli/store-path.ts`, `src/cli/brain/help-text.ts`, `hooks/lib/hygiene-digest-text.ts`, `src/mcp/tool-error-codes.ts`, `src/mcp/brain/ingest-source-tools.ts`; the files that declare or read the names in both units | `dream-door`: `policy-vocabulary.ts`, the paths door, `tool-error-codes.ts`; `topics-door`, `pulse-board-door`, `human-view-door`: the paths door; `store-migration-door`: `store-path.ts`; `host-group-doors`: `policy-vocabulary.ts`, the paths door |
| D forwarders | 2.4 | removed `src/core/brain/policy/errors.ts` with its 33 importers; the 14 value importers of `src/core/brain/secrets/owner-protection.ts`; removed `src/core/repairs/requirement-gate.ts` with its two importers; `src/core/brain/policy/vault-scope/index.ts`; the eight importers of the time shim design Decision 3 names; the row of the shim in `docs/modules/forwarding-paths.md` | `dream-door`: `src/core/config.ts`, `helpers.ts`, 13 policy files; `pulse-board-door`: two policy files; `topics-door`: `src/cli/dispatch.ts`; `store-migration-door`: `src/core/store-migration/migration-host.ts`; `host-group-doors`: `errors.ts`, `owner-protection.ts`, four policy files, and its correction `src/core/config.ts` and `policy/protect.ts` |
| E read groups | 2.5 | `open.ts` and `index.ts` of policy, claims, rules and search, their door tests and contract pages | `dream-door`: policy and rules; `pulse-board-door`, `host-group-doors`: policy |
| R creation of a store | 3.6 | `init-store.ts` from upkeep to `src/core/install/`; `src/core/install/init.ts`, `src/cli/dispatch.ts`, `src/cli/store-migration-host.ts`; five test files that import it | `dream-door`: `init-store.ts`; `topics-door`, `task-board-door`, `human-view-door`: `dispatch.ts`; `store-migration-door`: `store-migration-host.ts`; `host-group-doors`: `init.ts`, `dispatch.ts` |

C comes before D in `src/mcp/tool-error-codes.ts`, B before E in `src/core/search/open.ts`, D before E in `src/core/brain/policy/open.ts`. D and R both edit `dispatch.ts`: R second.

**Wait for another slice of this change:**

| Slice | Tasks | Waits for | Files | Shared with |
| --- | --- | --- | --- | --- |
| F2 ports of upkeep | 3.1, 3.3 | B, C, E, K | upkeep: every file under `hygiene/` but `session-recall-search.ts`, `governance/` and `storage/`; `dead-letter-recovery.ts`, `dead-weight.ts`, `lint-consolidate.ts`, `page-dedup.ts`, `heal-run.ts` (one import), `payload-inventory.ts` and the new file of K, `page-lint.ts`, `page-lint-widening.ts`, `stale-dependency.ts`, `vitals.ts`, `watchdog.ts`; in `maintenance/` `collect.ts`, `lane.ts`, `journal.ts`, `reindex-task.ts`, `relink-anchors-task.ts`. `heal-enrich.ts`, `staleness.ts` and in `maintenance/` `action-scorer.ts`, `custom-task-id.ts`, `host-pressure.ts`, `lease.ts` need no port and at most an import line | none |
| F3 the shared files of upkeep | 3.4 | E, F1 | upkeep `health-baseline.ts`, `maintenance/lane-tasks.ts`, `maintenance/dream-pass-steps.ts`, `maintenance/custom-tasks.ts`; `src/cli/brain/verbs/maintenance.ts`, `src/mcp/brain/admin-tools.ts` | `dream-door`: the first three; `topics-door`, `pulse-board-door`, `task-board-door`: `lane-tasks.ts`, `dream-pass-steps.ts`; `human-view-door`: `dream-pass-steps.ts` |
| F4 composers | 3.5 | E | `src/cli/brain/helpers.ts`, `src/mcp/rule-claims-operations.ts` | `dream-door`: both |
| G refusals | 4.1 to 4.4 | D, F1 to F4 | the upkeep files of design Decision 5, `hooks/hygiene-digest.ts`, `src/core/brain/temporal/operator-snapshot.ts` with its three callers | `dream-door`, `topics-door`: `lane-tasks.ts` |
| H door, declaration, importers | 5.1 to 5.6 | G, R | new `index.ts`, `open.ts`, `module.json`; `docs/module-catalogue.json` and `.md`, `docs/module-store-remainder.md`, `src/core/reliability/probe.ts`, `boundaries/`; the importers of design Decision 7 | `dream-door`: `dream.ts`, `summary.ts`, `dream-tools.ts`, `brief-view-tools.ts`, `review-candidates.ts`, `src/cli/dream/run.ts`; `topics-door`: `digest.ts`, `brief-view-tools.ts`, `src/cli/dream/run.ts`; `pulse-board-door`: `src/cli/dream/run.ts`; the generated files with every module being declared |
| J0 the fields of the context | 6.0 | none | new `src/core/brain/doctor/host.ts`; doctor `check.ts`, two members added | `dream-door`: `check.ts` |
| I ports of the doctor, free files | 6.1 | J0, J1, C, E, K | doctor: every file but `check.ts` and those of J2, `git-tracked-state-check.ts` included | `human-view-door`: `board-check.ts`, `view-writer-check.ts` |
| J2 ports of the doctor, shared files | 6.3 | I | doctor `run.ts`, `store-side-pass.ts`, `dream-owner-check.ts`, `dream-queue-check.ts`, `dream-replay-check.ts`, `dream-trigger-check.ts`, `inbox-archive-check.ts`, `migration-check.ts`; new `src/core/serving/diagnostic-host.ts` | `dream-door`: the first seven; `topics-door` and `pulse-board-door`: `dream-owner-check.ts`, `dream-replay-check.ts`; `task-board-door`: the options of the pass in `run.ts` |
| L refusals of the doctor | 7.1, 7.2 | I, J2, H | the doctor files of design Decision 5 | as J2 |
| M door, declaration, importers | 8.1 to 8.5 | L, H | new `index.ts`, `open.ts`, `module.json`; removed `src/core/brain/health/edit-history.ts` with its row in `docs/modules/forwarding-paths.md`, and doctor `health/iso-time.ts`; `src/core/store/state-digest-check.ts` and its new home; the commands and tools of design Decision 7 | `dream-door`: `summary.ts`; the generated files as in H |
| N acceptance | 9.1 to 9.7 | H, M | tests, contract pages, this folder | none |

**What can be coded side by side.** First K, A, B and F1, then C, D, E and R in the orders named above, and J0. After K, F2 and I, which share no file with each other; I also needs J1 for one check. The files that wait for a quiet moment of a neighbour are the first three of F3 and the first seven of J2; start them last. If `dream-door` is close to its merge, F3, F4 and J2 are better after it, since it gives `DoctorPolicy` and the two composers members of its own. Without it the edits are the same and only the rebase falls to the other side.

## 0. Base

- [x] 0.1 Confirm by name that `search-door` and `upkeep-data-guards` are merged. Run `bun run boundaries:check -- --base origin/main`.
- [x] 0.2 Repeat every figure of the design's Context and Decision 6 with its commands and `bun run boundaries:measure -- --save "$T/base"`. Trace also the routes Decision 6 lists as not traced. Ask again whether a declared module names a file of the two units in its `exceptions`. Correct the design where a figure differs.
- [x] 0.3.1 Read every `catch` of upkeep and of its callers, and list which can hide a missing member (`evidence.md`). Compare with the table of Decision 5.
- [x] 0.3.2 The same for the doctor, before section 7.
- [x] 0.4 Record the compatibility evidence of Decision 9 on the base, over the three temporary brains.
- [x] 0.5 Run the tests that reach the two units: `tests/core/brain/maintenance`, `tests/core/brain/doctor`, `tests/hooks/hygiene-digest*.test.ts`, the files named in Decision 2 and the contract tests of search, rules and notes. All pass before the first edit.

## 1. Tests first (design Decision 2)

The tests extend files that exist where one fits, so that one isolated test edit does not select more files. All paths are under `tests/`.

- [x] 1.1 G1 in `core/brain/maintenance/lease-gate.test.ts`: while a migration holds the gate, a lane gets no lease and the lease file is not created.
- [x] 1.2 G2, and the payload half of G3, in `core/brain/payload-registry.test.ts`: a page gains the reference after the plan, before the lock; a vault with another identity. The other half of G3 in `core/brain/maintenance/relink-anchors.test.ts`.
- [x] 1.3 G4 and G5 in `core/brain/store-only/doctor-repair-store-only.test.ts`, on a store, with a shard lost and with a second writer between the plan and the write. G6 in `mcp/health-repair-reach.test.ts` with a plan approved at local reach.
- [x] 1.4.1 G7 and G8 in `core/brain/health/remediation.test.ts`: a link in place of a planned entry; a rule that is not confirmed and carries a stamp.
- [x] 1.4.2 G7 for an entry below a folder that a link replaced, with the target of the link inside the vault. It was red on the first base (Decision 2), so the test came with the repair.
- [x] 1.5.1 The part of G9 and G11 that holds: a pass of the doctor over the vault its caller names leaves the brain of the environment byte-identical and answers the same (`core/brain/doctor-store-migration.test.ts`); two lanes with a custom command each run in one process, and the end of one does not end the command of the other (`core/brain/maintenance/custom-tasks.test.ts`); the lease of one vault is not the lease of another (`lease-gate.test.ts`).
- [x] 1.5.2 G9 and G11 of upkeep in `contract/upkeep-two-vaults.test.ts`: the watchdog, the application of a hygiene plan, the clusters task, the collection of payloads and the admission of an import, over two vaults in turn. An entry over two vaults leaves the bytes of the other unchanged.
- [x] 1.5.3 The same for the doctor in `contract/doctor-two-vaults.test.ts`, with sections 6 to 8.
- [x] 1.6.1 G12 as a table of writing entries on a frozen vault in `core/brain/freeze-write-lane.test.ts`, each first shown to write on a free one. G13 over a vault, a vault with a store and a switched machine in `core/brain/doctor-store-migration.test.ts`.
- [x] 1.6.2 G10 of upkeep as a table of every entry and member (`core/brain/upkeep-missing-operation.test.ts`). The recovery of a dead letter is tested on a frozen vault in `core/brain/dead-letter-recovery.test.ts`, and the lane itself in `core/brain/freeze-write-lane.test.ts`.
- [x] 1.6.3 G10 of the doctor. It fails now, turns green with sections 6 and 7, and is merged only green.
- [x] 1.7 Remove the guards of the rows Decision 2 marks as read only, and the second guard behind each row that survived. Record which test fails (`evidence.md`). Report a row that is red for another reason and add it to the correction.

## 2. Names, storage fact and read groups (Decisions 3 and 4)

- [x] 2.1.1 Move `src/core/search/brain-store/location.ts` with the three constants of the location to `src/core/store/index-location.ts`, point its importers at it and remove it. The location tests keep every assertion. Trace `brain storage`, `brain watchdog` and one search.
- [x] 2.1.2 Move the contents of `src/core/search/paths.ts` to the same file, point the importers at it and remove it. Its importer `src/core/snapshots/snapshot.ts` is changed by the corrections `host-file-and-history-guards` and `migration-torn-files`, so this step follows their merge, and with it the comment of `src/core/state/surfaces.ts` that names the former file. The snapshot tests keep every assertion. Trace the same three routes.
- [x] 2.2 Move the names of Decision 3 into the three files of `core/paths` and export them. A test compares each value with the one used before. Remove the files Decision 3 names.
- [x] 2.3 Point the help text, the hook library and the table of tool errors at the door. Trace `brain help`, the hygiene hook both stopped at a gate and past every gate, and one tool.
- [x] 2.4 Remove the forwarders of the policy errors and of the repairs, point the value importers of the owner protection at the door, take the time names from the door in the eight files Decision 3 lists, and point `vault-scope/index.ts` at `load.ts`. Trace `brain help`, `brain page-dedup`, `brain doctor` and the hygiene hook past its gates: each total falls.
- [x] 2.5 Add the read groups with their types. For each group a test shows the files it loads and that each member is identical to its owner's export. A trace of its first route shows that no file but the door and the opener arrives.

## 3. Ports of upkeep (Decision 4)

- [x] 3.1 Convert `heal-run.ts` and the payload files on the merged correction, the hygiene files, the lint and duplicate files, the storage files, the recovery, the scorecard and the watchdog. `configPath` and the platform folders are required.
- [x] 3.2 Create `custom-task-host.ts` and `CustomTaskRunner` with a test in which two runners each hold a running command: the first ends, the second runs to its end, one exit listener is installed, and it ends what still runs when the process exits.
- [x] 3.3 Pass `resolveConflict` and `snapshotGate` from the callers.
- [x] 3.4 Convert the three shared files and `custom-tasks.ts`, and pass the runner and `maintenanceEmbeddings` from the maintenance command and tool. The tests of the custom commands keep their assertions on names, limits, environment and redaction, and run through the host file.
- [x] 3.5.1 Extend the composers for commands and tools. The module listing shows no carried line of C2 or C3 for upkeep, and one `inner` and one `host` line.
- [x] 3.5.2 Neither line is left. The `host` line (`src/core/config.ts`, imported by `init-store.ts`) ended with 3.6; the `inner` line (`src/core/search/paths.ts`) ends with 2.1.2.
- [x] 3.6 Take the move of `init-store.ts` to `src/core/install/` from the merged change `init-store-home`, and measure the module after it: no `host` line is left.

## 4. Refusals of upkeep (Decision 5)

- [x] 4.1 Check members first at each entry, before its early returns.
- [x] 4.2 Rethrow `MissingOperationError` in every catch listed in 0.3. In the last catch of the hygiene hook name the member on standard error and exit 0.
- [x] 4.3 The table of 1.6 is green for upkeep. `buildLaneTasks` without a runner refuses before it reads the configuration: no lease, no journal row, no started command. `runMaintenance` without a setting reader refuses before a journal row; its rows for a gate stay as they are.
- [x] 4.4 Compose the two `upkeepScan` groups in the hygiene hook, and in the callers of the operator snapshot. First add to `tests/hooks/hygiene-digest.test.ts` that the run with a finding leaves standard error empty; with the composition removed that test fails. Trace the hook past its gates: at most its base, and the line is printed. If it is above, use the recorded edge Decision 6 names.

## 5. Door and declaration of upkeep (Decisions 7 and 8)

- [x] 5.1 Write the door test and see it fail. Write `open.ts` and `index.ts`. Measure the closure of each group.
- [x] 5.2.1 Put the contents of `probe.ts` into the watchdog, remove the file and its row.
- [x] 5.2.2 Write `module.json` from the measured lines and update the catalogue row. The gate accepts it only without the `inner` line of 3.5.2, so it comes after 2.1.2.
- [x] 5.3 With the declaration, run `bun run boundaries:update -- --base origin/main`, `boundaries:check`, `boundaries:catalogue` and `boundaries:cycles`.
- [x] 5.4 Move the commands and the hook of design Decision 7, one group for each action, and trace each. An importer that raises a total goes back to its recorded edge, and the design says so.
- [x] 5.5 Move the tools and the library importers. Trace one tool that uses the module and one that does not.
- [x] 5.6 Write `docs/modules/core/upkeep.md` and the promise test. Pin the remaining edges with their dispositions.

## 6. Ports of the doctor (Decision 4)

- [x] 6.0 Write the type `DoctorHost` in `host.ts` and add it and the environment to the context and the options in `check.ts`.
- [x] 6.1 Convert the checks after the merged correction, the alias verdicts, the health files, the remediation and the repair. The two checks take the environment of their context.
- [x] 6.2 Add `derivedStoreGitState` to the existing `reader.ts` after `host-file-and-history-guards` is merged. Its answers equal those of the check on a repository, a linked worktree, a folder without git and a machine without git.
- [x] 6.3.1 Write the record in `src/core/serving/diagnostic-host.ts` and pass it from every caller of `runDoctor` and `applyRepair`. A test shows that each member is identical to its owner's export and that the file imports no entry unit. Convert every check, the installation checks and the repair to the host members; the two checks that read the environment of the process take that of their context. A pass and a repair refuse a record that lacks a member before their first read.
- [x] 6.3.2 Convert the shared files to the operations of 6.1 and pass the three upkeep groups. The option `installationChecks` and its tests stay as they are.

## 7. Refusals of the doctor (Decision 5)

- [x] 7.1 `runDoctor`, `computeSemanticHealth`, the store-side pass, the repair and the remediation check their members first. Every catch listed in 0.3 rethrows `MissingOperationError`.
- [x] 7.2 The table of 1.6 is green for the doctor. A brain that lacks a file still gives the finding it gave before, never a refusal.

## 8. Door and declaration of the doctor (Decisions 7 and 8)

- [x] 8.1 Write the door test, then `open.ts` and `index.ts`. The group `semantic` does not load `run.ts`.
- [x] 8.2.1 Remove the ISO delegate `src/core/brain/doctor/health/iso-time.ts`; its five importers take the parser from the `core/text` door.
- [x] 8.2.2 Move the state digest check to its new file and end its row. Write `module.json`, the catalogue row and the outcome of Hypothesis 15.
- [x] 8.2.3 Remove the forwarding file of the edit history with its register row, once the open pull request the row names no longer imports it. Done: the forwarding file and its row are gone.
- [x] 8.3 Run the four commands of 5.3.
- [x] 8.4 Move the commands and tools of design Decision 7. `brain trigger` opens the doctor only for a scan. Trace each.
- [x] 8.5 Write `docs/modules/core/brain/doctor.md` and the promise test.

## 9. Acceptance

Steps 9.1 to 9.6 are run for each of the two pull requests.

- [x] 9.1 Compare loads with `$T/base` for every route of Decision 6. No total is above its base; lower the pins that gained slack.
- [x] 9.2 Compare the evidence of 0.4 with the same runs on the head: equal byte by byte.
- [x] 9.3 Record a disabled-behaviour run for each promise and guard, and run each violation of Decision 1's table.
- [x] 9.4 Regenerate with `bun run scripts/pack-manifest.ts --write`, `bun run catalog:build` and `bun run sync-plugin-mirrors`. The surface snapshots and the golden store do not change.
- [x] 9.5 Run type check, lint, `fmt:check`, `check:paths:strict`, the contract and architecture tests, then the whole suite once in four shards.
- [x] 9.6 State the measured level and unmet conditions. Correct this folder and run `openspec validate upkeep-and-diagnostics-doors --strict`.
- [x] 9.7 Archive the change after the second pull request, and after the changes that create the capabilities `policy-module`, `claims-light-door`, `rules-light-door` and `search-module`. Done: archived with the other merged changes.
