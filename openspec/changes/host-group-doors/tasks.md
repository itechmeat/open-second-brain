# Tasks for the host group doors

Read `docs/module-conventions.md`, `docs/module-graduation.md`, then `proposal.md`, `design.md` and `specs/`.

## Rules

1. The base of the first pull request is the merged `search-door`; of the second, the first and the six changes the proposal names. `$T` is a temporary folder of your own; remove it at the end.
2. Tests use temporary homes, vaults and stores from `tests/helpers/`, never the machine's configuration, vault, store or services.
3. Test first: see it fail for the reason it names, then write the code. A test of a guard that holds today is seen to fail with the guard removed.
4. No file moves, no shim, no edit of a file under `boundaries/` or `tests/contract/snapshots/` by hand.
5. Record each disabled-behaviour run in `evidence.md` of this folder: test, behaviour disabled, command, failed assertion, restored result.
6. A difference from the design is written into the design with its reason before the code follows it.

## Order of the slices

File names without a top folder are relative to `src/core/`. Every slice also carries the tests of the code it changes.

**Can start now, free of every neighbour:**

| Slice | Tasks | Files |
| --- | --- | --- |
| A safety tests | 1.2 to 1.5 | new test files only |
| D decision model probes | 3.4 | `install/doctor-readiness.ts` |
| E ownership reads | 3.3 | `install/ownership-measure.ts`, `src/cli/install/install.ts`, `src/cli/onboarding.ts`, the four test files that call `measureDataOwnership` |
| J token reads | 3.5 | `serving/token-source.ts` and its tests |
| Q history tools, second pull request | 9.3 | new `project-history/index.ts`, `open.ts`; `src/mcp/brain/synthesis-tools.ts`, `knowledge-truth-tools.ts` |

`src/cli/install/install.ts` is also changed by `human-view-door`, in other lines.

**Waits for the correction `host-file-and-history-guards`**, which edits the same files. Its merged diff is the list that counts: `fs-atomic.ts`, `config.ts`, `brain/policy/protect.ts`, `snapshots/snapshot.ts`, `runtime/device-config.ts`, `maintenance/upgrade.ts`, six files of `install/adapters/`, `project-history/git/ingest.ts` and `reader.ts`, the git command with its help, and tests.

| Slice | Tasks | Files |
| --- | --- | --- |
| B small folds | 2.1, 2.2 | `install/payload-host.ts`, `identity.ts`, `payload-equals.ts`, `semver.ts`, `grok-asset.ts`; `install/adapters/`: `_json-mcp.ts`, `codex.ts`, `copilot-cli.ts`, `grok.ts`, `opencode.ts`; `serving/shared/launch.ts`; `tests/core/install/adapters/json-mcp-custom-shape.test.ts`, `tests/core/repairs/mechanism.test.ts`, `update-from-earlier.test.ts`; `package-files.txt` |

**Can start now, but share a file with a neighbour.** The edits are additions or single imports; whichever merges second rebases.

| Slice | Tasks | Files | Shared with |
| --- | --- | --- | --- |
| C host backups | 2.3 | `brain/policy/trust.ts`, `install/pretool-host-backup.ts`, `tests/core/trust-conventions.test.ts`, the two censuses | the correction: rows of the censuses |
| F port constant | 2.4 | `pages/pulse/web-settings.ts`, `web-port.ts`, `watch.ts`, `src/cli/install/pulse-watch-unit.ts`, `brain/policy/destructive-sites.ts`, `tests/hooks/detect.test.ts` and the pulse tests that read the constant | `pulse-board-door`: the third and fourth; `topics-door`, `task-board-door`, `dream-door`: `watch.ts` |
| G kernel names | 2.5 to 2.7 | `paths/policy-vocabulary.ts`, `paths/secret-reference.ts`, `paths/index.ts`, `docs/modules/core/paths.md`, `brain/policy/blocks/install.ts`, `primary-agent.ts`, `field-checks.ts`, `defaults.ts`, `brain/secrets/secret-ref.ts`, `envelope.ts`, `install/grok-asset.ts` (after B), `install/settings.ts`, `install/friction.ts`, `install/init.ts`, `install/ownership-measure.ts` (after E), `runtime/vault-path-field.ts` | `dream-door`: four files of policy, `paths/index.ts`, `policy-vocabulary.ts`; `topics-door`, `task-board-door`, `pulse-board-door`, `human-view-door`: `paths/index.ts`; `upkeep-and-diagnostics-doors`: the same two and `install/init.ts` |
| H policy group | 3.1 | `brain/policy/open.ts`, `brain/policy/index.ts` | `dream-door`, `pulse-board-door`, `upkeep-and-diagnostics-doors` |
| I forwarders | 2.8, 2.9 | `brain/secrets/owner-protection.ts` and its type importers, `brain/policy/errors.ts`, `project-history/git/repo-root.ts`, `pulse/identity.ts`, `brain/secrets/token-store.ts`, `commitments/pledges.ts`, `claims/tensions.ts`, `search/schema.ts`, `tests/core/brain/git/repo-root.test.ts`, `package-files.txt` | `upkeep-and-diagnostics-doors`, slice D: the first two; `dream-door`: files of `dream/` that import a type; `pulse-board-door`: `pulse/identity.ts` |

**Waits for one slice of a neighbour:** `upkeep-and-diagnostics-doors`, slice R, the move of `init-store.ts` to `install/`.

| Slice | Tasks | Files | Shared with |
| --- | --- | --- | --- |
| W claims at creation | 3.6 | `install/init-store.ts`, `install/init.ts` (after G), `src/cli/brain/verbs/init.ts`, `src/cli/dispatch.ts`, `src/cli/store-migration-host.ts`; `tests/core/vault-adapter/vault-adapter.test.ts` and the four test files that call `ensureBrainStore` | `dream-door`: the first; `topics-door`, `task-board-door`, `human-view-door`: `dispatch.ts`; `store-migration-door`: `store-migration-host.ts` |

**Wait for another slice of this change, first pull request:**

| Slice | Tasks | Waits for | Files | Shared with |
| --- | --- | --- | --- | --- |
| L install settings | 3.2 | G, H | `install/types.ts`, `env.ts`, `settings.ts`, `doctor-readiness.ts` (after D), `src/cli/bootstrap/run.ts`, `src/cli/install/init-interactive.ts`, `install.ts` (after E), `uninstall-target.ts`, `src/cli/setup.ts`, `src/cli/update.ts`, `src/mcp/wiring-tools.ts` | `pulse-board-door`: `update.ts`; `human-view-door`: `install.ts` |
| M refusals | 4.1 to 4.3 | L, W | `install/doctor-readiness.ts`, `install/init-store.ts`, new `tests/contract/host-missing-operation.test.ts` | none |
| O install and serving | 5.1 to 5.5 | B to M, W | new `install/index.ts`, `open.ts`, `module.json`; `install/launcher-check.ts`, `launcher-entry-state.ts`, `launcher-layout.ts`; `src/core/doctor.ts`; `serving/module.json`; two contract pages; `package-files.txt`; both forms of the catalogue; `boundaries/`; `accepted-loads.json` | `task-board-door`: the last two launcher files; every module being declared: the catalogue and `boundaries/`; generated files are rebuilt after a rebase |
| P acceptance 1 | 6.1 to 6.4 | all above | tests, `evidence.md` | none |

**Second pull request.** Only slice Q can be coded beside the first.

| Slice | Tasks | Waits for | Files |
| --- | --- | --- | --- |
| R token paths and quote modes | 8.3, 8.4 | `store-migration-door`, the correction | `runtime/device-config.ts`, `runtime/quote-check-modes.ts`, `src/cli/store-migration-host.ts`, `src/cli/brain/verbs/migrate-store-forms.ts`, `hooks/active-inject.ts`, `hooks/answer-quote-check.ts`, `hooks/lib/session-state.ts`. `dream-door`, `topics-door`, `task-board-door`: `active-inject.ts` |
| S runtime declared | 9.1, 9.2 | all six neighbours, R | new `runtime/index.ts`, `module.json`; `runtime/connection-context.ts`, `session-only-env.ts`, `owner-acl.ts`; the importers in sessions, install, pages, serving, project history, maintenance with their `module.json` |
| N pages | 9.4, 9.5 | `task-board-door`, `pulse-board-door`, `dream-door`, F, S | new `pages/index.ts`, `load-pages.ts`, `module.json`; every file of `pages/` that Decision 7 names; `pages/html-paths.ts` with three tests that name it; the openers of the board and the pulse board; `src/cli/brain/verbs/board.ts`, `pulse-watch.ts`, `src/mcp/brain/board-tools.ts`; `maintenance/pulse-operations.ts`, `serving/shared/watch-module.ts`; the catalogue |
| T upgrade | 8.5, 8.6 | `store-migration-door`, `dream-door`, the correction, H | `maintenance/upgrade.ts`, `self-heal-upgrade.ts`, `ensure-current.ts`, `src/cli/brain/upgrade-render.ts`, `src/cli/brain/verbs/upgrade.ts`, `src/cli/store-migration-host.ts`, `src/cli/mcp-shared.ts`, `src/cli/dispatch.ts`, `hooks/active-inject.ts` (after R) |
| U history, maintenance | 9.3, 9.6 to 9.8 | Q, S, N, T, task 7.3 | `project-history/module.json`; new `maintenance/index.ts`, `open.ts`, `module.json`; `maintenance/pulse-operations.ts`, `ensure-current.ts`, the two self-heal files, `detached-launcher.ts` and their callers; `serving/shared/watch-module.ts`; the catalogue, the inventory, `boundaries/`, `package-files.txt`, `accepted-loads.json` |
| V acceptance 2 | 10.1 to 10.4 | all above | tests, `evidence.md` |

## 0. Base of the first pull request

- [x] 0.1 Update the branch to the merged base; `bun run boundaries:check -- --base origin/main` is clean. Confirm that `search-door` is merged, and whether `init-store.ts` lies in `install/` and the correction is merged. The search door and the corrections are on `main`, `init-store.ts` lies in `install/`, and the check is clean. The branch holds the upkeep door as well, which is not on `main` yet. Done: both parts are on `main`, the upkeep door too.
- [x] 0.2 `bun run boundaries:measure -- --save "$T/base1" --base origin/main`. Repeat every count of the design. Trace the routes of Decision 6 and those it calls not traced, each in a fresh process on scratch homes. Correct the design where a figure differs. Saved and traced on the base with the corrections; `evidence.md` has the figures. The shared server and its clients, the installed watch service and the migration workers are not traced. Done in part: the shared server and its clients, the installed watch service and the migration workers were not traced.
- [x] 0.3 Read each catch block of install and serving, and each in their callers around an operation of Decision 4. Sort them by the three rules of Decision 5 and complete its table.
- [x] 0.4 On scratch homes save what install, a second install, check, uninstall and update print and write for every adapter. They are the comparison of 6.2.

## 1. Safety tests, before any change

- [x] 1.1 Take the tests of G1, G2 and G3 from the merged correction and see each fail with its guard removed.
- [x] 1.2 `tests/contract/openclaw-reach.test.ts` for G9: the exact list of files the entry reaches that import `node:child_process`, and no path of serving, `bun:ffi` or a host door.
- [x] 1.3 The parts of `tests/contract/host-two-vaults.test.ts` for install (G7, G8).
- [x] 1.4 The promise tests of install and serving through today's paths. Reuse a test the design names where it holds the promise, and say so in the file.
- [x] 1.5 The load test of the host routes with the traced figures of 0.2 as upper limits, in `tests/cli/install-verb.test.ts`, which starts the command line already, and the same figures in `evidence.md`.
- [x] 1.6 Report every row that turned red for a reason the design does not name. It goes into the correction `host-file-and-history-guards`.

## 2. Names

- [x] 2.1 Fold `install/identity.ts` and `install/payload-equals.ts` into `install/payload-host.ts`. Remove `install/semver.ts`; its two tests take the `core/text` door.
- [x] 2.2 `launch.ts` takes its type from the rules door.
- [x] 2.3 Move the layout of host backups. The hook keeps its own copy, as today, and the test that compares both keeps every assertion.
- [x] 2.4 Move `PULSE_WEB_PORT`. The install, uninstall, setup and update routes load none of the six page files.
- [x] 2.5 Move the install vocabulary and the line of the primary agent into `paths/policy-vocabulary.ts`, and add `BRAIN_CONFIG_SCHEMA_VERSION`, from which the default configuration of policy is built.
- [x] 2.6 Move the checks of a secret reference and the two errors into `paths/secret-reference.ts`. A test proves that both doors export the same class.
- [x] 2.7 The importers in install and `runtime/vault-path-field.ts` take the names from the `core/paths` door. Widen the pinned names of the door and its contract page.
- [x] 2.8 Move the type importers of `brain/secrets/owner-protection.ts`, then remove it and `brain/policy/errors.ts` if `upkeep-and-diagnostics-doors` has not. A file whose value importers are still there waits for that change. `upkeep-and-diagnostics-doors` removed `brain/policy/errors.ts` and moved the value importers of `owner-protection.ts`. The second pull request moved the last type importers and removed that file.
- [x] 2.9 The files Decision 6 names for room take their names from the kernel doors. Remove `project-history/git/repo-root.ts`; `pulse/identity.ts` takes the `core/fs` door, and so does the test of the removed file. The importers of policy, custody, claims, commitments and search are done. The second pull request moved `pulse/identity.ts` and removed `project-history/git/repo-root.ts`.
- [x] 2.10 After each removed or added file run `bun run scripts/pack-manifest.ts --write`.

## 3. Operations of the first pull request

- [x] 3.1 Add `loadInstallBlockSafe` and `loadBrainConfig` to `settingReads`, with the comparison against their owner in the door test of policy.
- [x] 3.2 `InstallEnv` carries the reader of the install settings. Every caller of `buildInstallEnv` that asks for a setting passes it. `settings.ts` refuses by name without it.
- [x] 3.3 `measureDataOwnership` becomes asynchronous and opens the secrets door only for a key that is a reference to the store. The assertions of its tests stay; a test shows that no custody file is loaded without such a key.
- [x] 3.4 `doctor-readiness.ts` opens the two groups of the decision model inside its probes.
- [x] 3.5 `token-source.ts` imports its three reads from the secrets door. The two exports of the serving door keep their names; the shim `src/mcp/token-source.ts` keeps its target.
- [x] 3.6 `ensureBrainStore` takes the two claims, and `bootstrapBrain` passes them on when it is called without a vault. The entries pass them from the owners, or from their doors once those exist: the claim of the view writer from the view, the claim of the owner of the dream from the group `creation` of the dream door, for a new brain alone. The messages and the order of claim and binding stay.

## 4. Refusals of the first pull request

- [x] 4.1 Table test `tests/contract/host-missing-operation.test.ts` first: each operation left out at each entry of the table of Decision 4. It expects `MissingOperationError` with the name of the member, no write to a host file and no new store (G4).
- [x] 4.2 Add the entry checks. The check of the install settings stands where the payload is built, before the first write.
- [x] 4.3 Change the catches of the table of Decision 5 in install. A test of serving holds that an unreadable token map still refuses callers and still accepts the shared key.

## 5. Declarations of the first pull request

- [x] 5.1 The three launcher files take the pure functions of `core/paths` and the file readers of `core/fs`. `checkLauncher` requires `dirs`; its one caller, `src/core/doctor.ts`, passes them with the home folder the environment names, as the default does today. 1.2 stays green. `launcher-check.ts` and `checkLauncher` are done. The second pull request moved the other two.
- [x] 5.2 Confirm that `install/init-store.ts` has no edge into the view and none into the dream (3.6). If the file has not moved yet, install is declared in the second pull request and 5.3 moves with it.
- [x] 5.3 Door test of install first; then `index.ts`, `open.ts`, `module.json`.
- [x] 5.4 `serving/module.json`; the test of its door pins the names it has today.
- [x] 5.5 Two contract pages of at most 80 lines; the recorded edges of shipped importers with their dispositions in the door tests; the forms of `until` as `docs/module-graduation.md` gives them; `bun run boundaries:update -- --base origin/main`; `bun run boundaries:catalogue`; `bun run scripts/pack-manifest.ts --write`. The door tests of install and serving do not list the edges; Decision 9 says where they stand.

## 6. Acceptance of the first pull request

- [x] 6.1 Run `--compare` against `$T/base1` with `--declared 2`, write `accepted-loads.json` from its `added` lines, and check each file against the table of Decision 6. A file the table lacks is removed from the load, not added to the table.
- [x] 6.2 No `inner` line for the two modules; `bun run boundaries:check -- --base origin/main` reports no finding; `--compare` with `--accept` reports none.
- [x] 6.3 Repeat 0.4 and compare: bytes, modes, links and printed text are equal, or differ only by the merged correction.
- [x] 6.4 The violations of Decision 1 for this pull request, each seen to fail and restored. The checks of `CLAUDE.md` and the package list: type check, lint, catalogue, mirrors, OpenClaw bundle when its bytes change, the whole suite in four shards. The whole suite ran once, for both pull requests together, on the state of 10.4.

## 7. Before the second pull request

- [x] 7.1 Confirm that the first and the six neighbours are merged. Read the edges they added into the four units and the edges of these units into theirs; correct the tables of Decisions 1 and 7.
- [x] 7.2 Confirm that no file of `runtime/` imports sessions, maintenance, install or project history, and that `src/mcp/diagnostic-host.ts` takes install through its door.
- [x] 7.3 Measure the two last rows of the table of edges in Decision 7 in a throw-away tree: the hooks active inject, pulse reply, session end and view render, with the openers they would gain and the files that would leave. Write the result into the design. If a hook grows, maintenance is not declared, and 9.6 and the maintenance parts of 9.8 and 10 fall away.

## 8. Safety, names and operations of the second pull request

- [x] 8.1 Repeat 0.1 and 0.2 on the new base, saved in `$T/base2`.
- [x] 8.2 Repeat 0.3 for runtime, maintenance and project history.
- [x] 8.3 Tests of G10 and the remaining parts of G7 and G8. Then `quote-check-modes.ts` takes its two reads from the hooks, and `device-config.ts` the two token paths from the composer of the migration and from the rollback form. The tests of G10 and of G8 for the project history are done.
- [x] 8.4 The quote check hook and its library take the names of `session-scope.ts` and `time.ts` from their owners, for the room of Decision 6. The hook loads 263 files instead of 265; its pin stays the limit for the door of policy.
- [x] 8.5 `planUpgrade`, `applyUpgrade` and `runSelfHealUpgrade` take `loadBrainConfig`. `upgrade.ts` leaves the shim of the time functions and the default configuration.
- [x] 8.6 Entry checks and catches of the table of Decision 5 in maintenance, `dispatch.ts` and `mcp-shared.ts`; the table test of 4.1 gains their rows. The server still starts when the refresh of the vault is refused, and names the member on standard error.

## 9. Declarations of the second pull request

- [x] 9.1 Fold `session-only-env.ts` into `connection-context.ts`. Door test of the runtime first; then `index.ts` and `module.json`.
- [x] 9.2 Every declared module that lists a runtime file takes the door and drops the exception: sessions, install, serving. The launcher files of install keep the kernel names of 5.1.
- [x] 9.3 Door test of project history first; then its `index.ts`, `open.ts`, `module.json`. The two MCP tool files take the door. Its promise test is `tests/contract/project-history-promises.test.ts`.
- [x] 9.4 End the edges of pages by the table of Decision 7, with the stated additions to the doors of the board and the pulse board and to `core/paths`. `web-board.ts` takes `scopedRuleKey` from the `core/text` door. `web-board.ts` is done.
- [x] 9.5 Move the pages row in both forms of the catalogue and drop maintenance from its intended dependencies. Door test of pages first; then `index.ts`, `load-pages.ts` with the content of `html-paths.ts`, and `module.json`. No server file is in the closure of the door. `watch-module.ts` and `pulse-operations.ts` take the door.
- [x] 9.6 End the edges of maintenance by the same table. A test calls `ensureVaultCurrent` in the background without awaiting it, lets one turn of the event loop pass and requires the recorded starts. Then its door test, `index.ts`, `open.ts`, `module.json`; `watch-module.ts` opens this door.
- [x] 9.7 Resolve the five rows of the inventory that wait for the runtime, as Decision 8 says.
- [x] 9.8 The contract pages, recorded edges, forms of `until`, `bun run boundaries:update -- --base origin/main`, `bun run boundaries:catalogue`, `bun run scripts/pack-manifest.ts --write`.

## 10. Acceptance of the second pull request

- [x] 10.1 As 6.1 and 6.2 against `$T/base2`, with the number of modules declared here. No `inner`, `later` or `shim` line for any of them.
- [x] 10.2 The load test green on every route of Decision 6, with limits equal to the figures of the head and none above those of 8.1 in `evidence.md`.
- [x] 10.3 The violations of Decision 1 and one disabled-behaviour run for each promise, recorded in `evidence.md`.
- [x] 10.4 The checks of 6.4. Archive after the changes that create `policy-module`. The checks are run, the whole suite included; the archive is open. Done: archived with the other merged changes.
