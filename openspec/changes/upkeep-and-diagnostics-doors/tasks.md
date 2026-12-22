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

Pull request 1 holds A to H, pull request 2 holds I to N. No slice needs the result of an unfinished neighbour. The tables name every file a slice shares with one. "Upkeep" and "doctor" stand for `src/core/upkeep/` and `src/core/brain/doctor/`.

**Can start now, free of every neighbour:**

| Slice | Tasks | Files |
| --- | --- | --- |
| K correction, a separate change | `upkeep-data-guards` | upkeep `heal-run.ts`, `payload-inventory.ts`; doctor `payload-checks.ts`; `src/cli/brain/verbs/payload.ts`, `src/cli/brain/verbs/lint.ts`; new tests |
| A safety tests | 1.1 to 1.7 | new files under `tests/core/brain/`, `tests/core/brain/maintenance/`, `tests/core/brain/doctor/` and `tests/contract/` |
| B index location | 2.1 | new `src/core/store/index-location.ts`; removed `src/core/search/paths.ts` and `src/core/search/brain-store/location.ts`; in `src/core/search/` `attestation-index-stamp.ts`, `cross-vault.ts`, `open.ts`, `search-config.ts`, `session-focus.ts`, `store.ts`, `types.ts`, `module.json`, and in its `brain-store/` `catch-up.ts`, `constants.ts`, `orphans.ts`, `shard-scan.ts`; `src/core/snapshots/snapshot.ts`; upkeep `storage/usage.ts`, `watchdog.ts` |
| F1 custom commands | 3.2 | new `src/core/runtime/custom-task-host.ts`; upkeep `maintenance/custom-tasks.ts`; `src/cli/brain/verbs/maintenance.ts`, `src/mcp/brain/admin-tools.ts` |
| J1 git questions | 6.2 | new `src/core/project-history/git/reader.ts`; doctor `git-tracked-state-check.ts` |

B and K share no file, and F1 depends on no slice. The doctor file of K is touched again by I, and its two commands by H, both later. J1 may be coded now and is merged with pull request 2.

**Can start now, but share a file with a neighbour.** The edits are additions or import lines; whichever merges second rebases.

| Slice | Tasks | Files | Shared with |
| --- | --- | --- | --- |
| C names | 2.2, 2.3 | `src/core/paths/policy-vocabulary.ts`, `health-defaults.ts`, `policy-errors.ts`, `index.ts`, `docs/modules/core/paths.md`; removed `check-codes.ts` and `lint-kinds.ts` in `src/core/brain/policy/signals/` and upkeep `storage/capacity-error.ts`; the two signal tables; `src/cli/store-path.ts`, `src/cli/brain/help-text.ts`, `hooks/lib/hygiene-digest-text.ts`, `src/mcp/tool-error-codes.ts`, `src/mcp/brain/ingest-source-tools.ts`; the files that declare or read the names in both units | `dream-door`: `policy-vocabulary.ts`, the paths door, `tool-error-codes.ts`; `topics-door`, `pulse-board-door`, `human-view-door`: the paths door; `store-migration-door`: `store-path.ts` |
| D forwarders | 2.4 | removed `src/core/brain/policy/errors.ts` with its 33 importers; the 14 value importers of `src/core/brain/secrets/owner-protection.ts`; removed `src/core/repairs/requirement-gate.ts` with its two importers; `src/cli/brain/helpers.ts`, `src/core/brain/manifest.ts`, `src/core/brain/idempotency-ledger.ts` | `dream-door`: `src/core/config.ts`, `helpers.ts`, 13 policy files; `pulse-board-door`: two policy files; `topics-door`: `src/cli/dispatch.ts`; `store-migration-door`: `src/core/store-migration/migration-host.ts` |
| E read groups | 2.5 | `open.ts` and `index.ts` of policy, claims, rules and search, their door tests and contract pages | `dream-door`: policy and rules; `pulse-board-door`: policy |

C comes before D in `src/mcp/tool-error-codes.ts`, B before E in `src/core/search/open.ts`.

**Wait for another slice of this change:**

| Slice | Tasks | Waits for | Files | Shared with |
| --- | --- | --- | --- | --- |
| F2 ports of upkeep | 3.1, 3.3 | B, C, E | upkeep: every file under `hygiene/` but `session-recall-search.ts`, `governance/` and `storage/`; `dead-letter-recovery.ts`, `dead-weight.ts`, `lint-consolidate.ts`, `page-dedup.ts`, `payload-inventory.ts` after K, `page-lint.ts`, `page-lint-widening.ts`, `stale-dependency.ts`, `vitals.ts`, `watchdog.ts`; in `maintenance/` `collect.ts`, `lane.ts`, `reindex-task.ts`, `relink-anchors-task.ts` | none |
| F3 the shared files of upkeep | 3.4 | E | upkeep `init-store.ts`, `health-baseline.ts`, `maintenance/lane-tasks.ts`, `maintenance/dream-pass-steps.ts`; `src/core/config.ts`, `src/cli/dispatch.ts`, `src/cli/store-migration-host.ts`, `src/core/install/init.ts` | `dream-door`: the first five; `topics-door`: `lane-tasks.ts`, `dream-pass-steps.ts`, `dispatch.ts`; `pulse-board-door` and `task-board-door`: `lane-tasks.ts`, `dream-pass-steps.ts`; `human-view-door`: `dream-pass-steps.ts`; `store-migration-door`: `store-migration-host.ts` |
| F4 composers | 3.5 | E | `src/cli/brain/helpers.ts`, `src/mcp/rule-claims-operations.ts` | `dream-door`: both |
| G refusals | 4.1 to 4.3 | F1 to F4 | the upkeep files of design Decision 5, `hooks/hygiene-digest.ts` | `dream-door`, `topics-door`: `lane-tasks.ts` |
| H door, declaration, importers | 5.1 to 5.6 | G | new `index.ts`, `open.ts`, `module.json`; `docs/module-catalogue.json` and `.md`, `docs/module-store-remainder.md`, `src/core/reliability/probe.ts`, `boundaries/`; the importers of design Decision 7 | `dream-door`: `dream.ts`, `summary.ts`, `dream-tools.ts`, `brief-view-tools.ts`, `review-candidates.ts`, `src/cli/dream/run.ts`; `topics-door`: `digest.ts`, `brief-view-tools.ts`, `src/cli/dream/run.ts`; `pulse-board-door`: `src/cli/dream/run.ts`; the generated files with every module being declared |
| I ports of the doctor, free files | 6.1 | C, E | doctor: every file but those of J2 | `human-view-door`: `board-check.ts`, `view-writer-check.ts` |
| J2 ports of the doctor, shared files | 6.3 | I | doctor `check.ts`, `run.ts`, `store-side-pass.ts`, `dream-owner-check.ts`, `dream-queue-check.ts`, `dream-replay-check.ts`, `dream-trigger-check.ts`, `inbox-archive-check.ts`, `migration-check.ts`; new `src/core/runtime/diagnostic-host.ts` | `dream-door`: the first eight; `topics-door` and `pulse-board-door`: `dream-owner-check.ts`, `dream-replay-check.ts`; `task-board-door`: the options of the pass in `run.ts` |
| L refusals of the doctor | 7.1, 7.2 | I, J1, J2, H | the doctor files of design Decision 5 | as J2 |
| M door, declaration, importers | 8.1 to 8.5 | L, H | new `index.ts`, `open.ts`, `module.json`; removed `src/core/brain/health/edit-history.ts` and doctor `health/iso-time.ts`; `src/core/store/state-digest-check.ts` and its new home; the commands and tools of design Decision 7 | `dream-door`: `summary.ts`; the generated files as in H |
| N acceptance | 9.1 to 9.7 | H, M | tests, contract pages, this folder | none |

**What can be coded side by side.** First K, A, B, F1, J1, C and E, seven pieces of work with no file in common except the orders named above. Then F2 and I, which share no file with each other, while D is rebased. The files that wait for a quiet moment of a neighbour are the four of F3 and the eight of J2; start them last. If `dream-door` is close to its merge, F3, F4 and J2 are better after it, since it gives `DoctorPolicy` and the two composers members of its own. Without it the edits are the same and only the rebase falls to the other side.

## 0. Base

- [ ] 0.1 Confirm by name that `search-door` and `upkeep-data-guards` are merged. Run `bun run boundaries:check -- --base origin/main`.
- [ ] 0.2 Repeat every figure of the design's Context and Decision 6 with its commands and `bun run boundaries:measure -- --save "$T/base"`. Trace also the routes Decision 6 lists as not traced. Ask again whether a declared module names a file of the two units in its `exceptions`. Correct the design where a figure differs.
- [ ] 0.3 Read every `catch` of both units and of their callers, and list which can hide a missing member. Compare with the table of Decision 5.
- [ ] 0.4 Record the compatibility evidence of Decision 9 on the base, over the three temporary brains.
- [ ] 0.5 Run the tests that reach the two units: `tests/core/brain/maintenance`, `tests/core/brain/doctor`, `tests/hooks/hygiene-digest*.test.ts`, the files named in Decision 2 and the contract tests of search, rules and notes. All pass before the first edit.

## 1. Tests first (design Decision 2)

- [ ] 1.1 G1 in `maintenance/lease-gate.test.ts`: while a migration holds the gate, a lane gets no lease and the lease file is not created.
- [ ] 1.2 G2, and the payload half of G3, in `payload-collection-race.test.ts`: a page gains the reference after the plan, before the lock; a vault with another identity. The other half of G3 in `maintenance/relink-identity.test.ts`.
- [ ] 1.3 G4 and G5 in `doctor/repair-evidence.test.ts`, on a store, with a shard lost and with a second writer between the plan and the write. G6 in `tests/mcp/repair-at-reach.test.ts` with a plan made at local reach.
- [ ] 1.4 G7 and G8 in `doctor/remediation-guards.test.ts`: a link in place of a folder after the plan; a rule that is not confirmed and carries a stamp.
- [ ] 1.5 G9 and G11 on present imports until the doors exist: `tests/contract/upkeep-two-vaults.test.ts` and `doctor-two-vaults.test.ts`. The brain named by the environment stays byte-identical. Two lanes with a custom command each run in one process, and the end of one does not end the command of the other.
- [ ] 1.6 G10 as tables of every entry and member; G12 as a table of every writing entry on a frozen vault, each first shown to write on a free one. G13 over a vault, a vault with a store and a switched machine, by a digest of every file before and after. G9 and G10 fail now, turn green with sections 3 to 7, and are merged only green.
- [ ] 1.7 Remove the guards of the rows Decision 2 marks as read only, and the second guard behind each row that survived. Record which test fails. Report a row that is red for another reason and add it to the correction.

## 2. Names, storage fact and read groups (Decisions 3 and 4)

- [ ] 2.1 Put the contents of the two location files into `index-location.ts`, point the importers at it and remove both. The test of the search configuration and the snapshot tests keep every assertion. Trace `brain storage`, `brain watchdog` and one search.
- [ ] 2.2 Move the names of Decision 3 into the three files of `core/paths` and export them. A test compares each value with the one used before. Remove the files Decision 3 names.
- [ ] 2.3 Point the help text, the hook library and the table of tool errors at the door. Trace `brain help`, the hygiene hook and one tool.
- [ ] 2.4 Remove the forwarders of the policy errors and of the repairs, point the value importers of the owner protection at the door, and take the time names from the door in the three files Decision 3 lists. Trace `brain help`, `brain page-dedup` and `brain doctor`: each total falls.
- [ ] 2.5 Add the read groups with their types. For each group a test shows the files it loads and that each member is identical to its owner's export. A trace of its first route shows that no file but the door and the opener arrives.

## 3. Ports of upkeep (Decision 4)

- [ ] 3.1 Convert the hygiene files, the lint and duplicate files, the storage files, the recovery, the scorecard and the watchdog. `configPath` and the platform folders are required.
- [ ] 3.2 Create `custom-task-host.ts` and `CustomTaskRunner`. The tests of the custom commands keep their assertions on names, limits, environment and redaction, and run through the host file. One test shows that two runners install one exit listener.
- [ ] 3.3 Pass `resolveConflict` and `snapshotGate` from the callers.
- [ ] 3.4 Convert the four shared files. `STORE_INIT_HOST` in `src/core/config.ts` is one frozen record of functions.
- [ ] 3.5 Extend the composers for commands and tools. The module listing shows no `inner` and no `host` line, and no carried line of C2 or C3 for upkeep.

## 4. Refusals of upkeep (Decision 5)

- [ ] 4.1 Check members first at each entry, before its early returns.
- [ ] 4.2 Rethrow `MissingOperationError` in every catch listed in 0.3. In the hygiene hook name the member on standard error and exit 0.
- [ ] 4.3 The table of 1.6 is green for upkeep. A missing member in a lane run leaves no lease, no journal row and no started command.

## 5. Door and declaration of upkeep (Decisions 7 and 8)

- [ ] 5.1 Write the door test and see it fail. Write `open.ts` and `index.ts`. Measure the closure of each group.
- [ ] 5.2 Put the contents of `probe.ts` into the watchdog, remove the file and its row. Write `module.json` from the measured lines and update the catalogue row.
- [ ] 5.3 Run `bun run boundaries:update -- --base origin/main`, `boundaries:check`, `boundaries:catalogue` and `boundaries:cycles`.
- [ ] 5.4 Move the commands and the hook of design Decision 7, one group for each action, and trace each. An importer that raises a total goes back to its recorded edge, and the design says so.
- [ ] 5.5 Move the tools and the library importers. Trace one tool that uses the module and one that does not.
- [ ] 5.6 Write `docs/modules/core/upkeep.md` and the promise test. Pin the remaining edges with their dispositions.

## 6. Ports of the doctor (Decision 4)

- [ ] 6.1 Convert the checks, the alias verdicts, the health files, the remediation and the repair. The two checks take the environment of their context.
- [ ] 6.2 Create `reader.ts` with the three questions and their time limits, and use it in the check through the port.
- [ ] 6.3 Add `DoctorHost`, its record and its members to the options of the pass, convert the shared files and the installation checks, and pass the three upkeep groups. The option `installationChecks` and its tests stay as they are.

## 7. Refusals of the doctor (Decision 5)

- [ ] 7.1 `runDoctor`, `computeSemanticHealth`, the store-side pass, the repair and the remediation check their members first. Every catch listed in 0.3 rethrows `MissingOperationError`.
- [ ] 7.2 The table of 1.6 is green for the doctor. A brain that lacks a file still gives the finding it gave before, never a refusal.

## 8. Door and declaration of the doctor (Decisions 7 and 8)

- [ ] 8.1 Write the door test, then `open.ts` and `index.ts`. The group `semantic` does not load `run.ts`.
- [ ] 8.2 Remove the forwarding file of the edit history and the ISO delegate. Move the state digest check to its new file and end its row. Write `module.json`, the catalogue row and the outcome of Hypothesis 15.
- [ ] 8.3 Run the four commands of 5.3.
- [ ] 8.4 Move the commands and tools of design Decision 7. `brain trigger` opens the doctor only for a scan. Trace each.
- [ ] 8.5 Write `docs/modules/core/brain/doctor.md` and the promise test.

## 9. Acceptance

Steps 9.1 to 9.6 are run for each of the two pull requests.

- [ ] 9.1 Compare loads with `$T/base` for every route of Decision 6. No total is above its base; lower the pins that gained slack.
- [ ] 9.2 Compare the evidence of 0.4 with the same runs on the head: equal byte by byte.
- [ ] 9.3 Record a disabled-behaviour run for each promise and guard, and run each violation of Decision 1's table.
- [ ] 9.4 Regenerate with `bun run scripts/pack-manifest.ts --write`, `bun run catalog:build` and `bun run sync-plugin-mirrors`. The surface snapshots and the golden store do not change.
- [ ] 9.5 Run type check, lint, `fmt:check`, `check:paths:strict`, the contract and architecture tests, then the whole suite once in four shards.
- [ ] 9.6 State the measured level and unmet conditions. Correct this folder and run `openspec validate upkeep-and-diagnostics-doors --strict`.
- [ ] 9.7 Archive the change after the second pull request, and after the changes that create the capabilities `policy-module`, `claims-light-door`, `rules-light-door` and `search-module`.
