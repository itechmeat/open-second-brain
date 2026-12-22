# Tasks for the host group doors

Read `docs/module-conventions.md`, `docs/module-graduation.md`, then `proposal.md`, `design.md` and `specs/`.

## Rules

1. The base of the first pull request is the merged `search-door`; of the second, the first and the five changes the proposal names. `$T` is a temporary folder of your own; remove it at the end.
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
| K correction | separate change | `fs-atomic.ts`, the writes of `install/adapters/`, `install/managed-block.ts`, `maintenance/upgrade.ts`, `project-history/git/ingest.ts`, `project-history/git/reader.ts` (the last also in `upkeep-and-diagnostics-doors`, slice J1: another function) |
| A safety tests | 1.1 to 1.5 | new test files only |
| B small folds | 2.1, 2.2 | `install/payload-host.ts`, `install/identity.ts`, `install/payload-equals.ts`, `install/semver.ts`, `install/grok-asset.ts`, five files of `install/adapters/`, `pages/pulse/web-board.ts`, `serving/shared/launch.ts`, two tests of `tests/core/repairs/` |
| C host backups | 2.3 | `brain/policy/trust.ts`, `install/pretool-host-backup.ts`, `tests/core/trust-conventions.test.ts`, the two censuses |
| D decision model probes | 3.4 | `install/doctor-readiness.ts` |
| E ownership reads | 3.3 | `install/ownership-measure.ts`, `src/cli/install/install.ts`, `src/cli/onboarding.ts` |

`src/cli/install/install.ts` is also changed by `human-view-door`, in other lines. K and B both edit `install/adapters/`: K is merged first, or B rebases one import per file.

**Can start now, but share a file with a neighbour.** The edits are additions or single imports; whichever merges second rebases.

| Slice | Tasks | Files | Shared with |
| --- | --- | --- | --- |
| F port constant | 2.4 | `pages/pulse/web-settings.ts`, `pages/pulse/web-port.ts`, `pages/pulse/watch.ts`, `src/cli/install/pulse-watch-unit.ts`, `brain/policy/destructive-sites.ts` | `pulse-board-door`: the third and fourth; `topics-door`, `task-board-door`, `dream-door`: `watch.ts` |
| G kernel names | 2.5 to 2.7 | `paths/policy-vocabulary.ts`, `paths/secret-reference.ts`, `paths/index.ts`, `docs/modules/core/paths.md`, `brain/policy/blocks/install.ts`, `primary-agent.ts`, `field-checks.ts`, `defaults.ts`, `brain/secrets/secret-ref.ts`, `envelope.ts`, `install/grok-asset.ts`, `install/settings.ts`, `install/friction.ts`, `install/init.ts`, `runtime/vault-path-field.ts` | `dream-door`: four files of policy, `paths/index.ts`, `policy-vocabulary.ts`; `topics-door`, `task-board-door`, `pulse-board-door`, `human-view-door`: `paths/index.ts`; `upkeep-and-diagnostics-doors`: the same two and `install/init.ts` |
| H policy group | 3.1 | `brain/policy/open.ts`, `brain/policy/index.ts` | `dream-door`, `pulse-board-door`, `upkeep-and-diagnostics-doors` |
| I forwarders | 2.8, 2.9 | `brain/secrets/owner-protection.ts` and its type importers, `brain/policy/errors.ts`, `project-history/git/repo-root.ts`, `pulse/identity.ts`, `brain/secrets/token-store.ts`, `commitments/pledges.ts`, `claims/tensions.ts`, `search/schema.ts` | `upkeep-and-diagnostics-doors`, slice D: the first two; `dream-door`: files of `dream/` that import a type; `pulse-board-door`: `pulse/identity.ts` |
| J token reads | 3.5 | `serving/token-source.ts`, `serving/http.ts`, `serving/load-transports.ts`, `serving/index.ts`, `src/mcp/token-source.ts`, `src/cli/dispatch.ts` | `topics-door`, `task-board-door`, `human-view-door`, `upkeep-and-diagnostics-doors`: `dispatch.ts` |

**Wait for another slice of this change, first pull request:**

| Slice | Tasks | Waits for | Files | Shared with |
| --- | --- | --- | --- | --- |
| L install settings | 3.2 | G, H | `install/types.ts`, `env.ts`, `settings.ts`, `doctor-readiness.ts` (after D), `src/cli/bootstrap/run.ts`, `src/cli/install/init-interactive.ts`, `install.ts` (after E), `uninstall-target.ts`, `src/cli/setup.ts`, `src/cli/update.ts`, `src/mcp/wiring-tools.ts` | `pulse-board-door`: `update.ts`; `human-view-door`: `install.ts` |
| M refusals | 4.1 to 4.3 | E, J, L | `serving/http.ts`, `install/doctor-readiness.ts`, `install/ownership-measure.ts` | none |
| N pages | 5.1, 5.2 | F | new `pages/index.ts`, `load-pages.ts`, `module.json`; `pages/html-paths.ts`, `pages/html-state.ts`, `maintenance/pulse-operations.ts`, `serving/shared/watch-module.ts`, three tests that name `html-paths.ts` | `human-view-door`, `pulse-board-door`: `pulse-operations.ts`; `pulse-board-door`: `watch-module.ts` |
| O install and serving | 5.3 to 5.6 | B, C, D, E, G, I, J, L, N | new `install/index.ts`, `open.ts`, `module.json`; three launcher files, `src/core/doctor.ts`; `serving/module.json`; both forms of the catalogue; `boundaries/` | every module being declared: the catalogue and `boundaries/`; generated files are rebuilt after a rebase |
| P acceptance 1 | 6.1 to 6.3 | all above | tests, `evidence.md` | none |

**Second pull request.** Slice Q shares its files with nobody unfinished and can be coded beside the first; the others wait for neighbours.

| Slice | Tasks | Waits for | Files |
| --- | --- | --- | --- |
| Q history tools | 9.3 | nothing | new `project-history/index.ts`, `open.ts`; `src/mcp/brain/synthesis-tools.ts`, `src/mcp/brain/knowledge-truth-tools.ts` |
| R runtime inputs | 8.3, 8.4 | `store-migration-door` | `runtime/device-config.ts`, `runtime/quote-check-modes.ts`, `store-migration/` (the run), `hooks/active-inject.ts`, `hooks/answer-quote-check.ts`, `hooks/lib/session-state.ts`. `dream-door`, `topics-door`, `task-board-door`: `active-inject.ts` |
| S runtime declared | 9.1, 9.2 | all five neighbours, R | new `runtime/index.ts`, `module.json`; `runtime/connection-context.ts`, `session-only-env.ts`, `owner-acl.ts`; the importers in sessions, install, pages, serving, project history, maintenance with their `module.json` |
| T upgrade | 8.5, 8.6 | `store-migration-door`, `dream-door`, H | `maintenance/upgrade.ts`, `self-heal-upgrade.ts`, `ensure-current.ts`, `src/cli/brain/upgrade-render.ts`, `src/cli/brain/verbs/upgrade.ts`, `src/cli/store-migration-host.ts`, `src/cli/mcp-shared.ts`, `src/cli/dispatch.ts`, `hooks/active-inject.ts` (after R) |
| U history, maintenance | 9.3 to 9.6 | Q, S, T | new `maintenance/index.ts`, `open.ts`, `module.json`; `project-history/module.json`; `maintenance/pulse-operations.ts`; `serving/shared/watch-module.ts`; the catalogue, the inventory, `boundaries/` |
| V acceptance 2 | 10.1 to 10.4 | all above | tests, `evidence.md` |

## 0. Base of the first pull request

- [ ] 0.1 Update the branch to the merged base; `bun run boundaries:check -- --base origin/main` is clean. Confirm that `search-door` is merged and that no other neighbour is assumed.
- [ ] 0.2 `bun run boundaries:measure -- --save "$T/base1" --base origin/main`. Repeat every count of the design. Trace the routes of Decision 6 and those it calls not traced, each in a fresh process on scratch homes. Correct the design where a figure differs.
- [ ] 0.3 Read each catch block of install, pages and serving, and each in their callers around an operation of Decision 4. Sort them by the three rules of Decision 5 and complete its table.
- [ ] 0.4 On scratch homes save what install, a second install, check, uninstall and update print and write for every adapter. They are the comparison of 6.2.

## 1. Safety tests, before any change

- [ ] 1.1 `tests/core/install/init-gate.test.ts` for G1: every file of the vault is compared before and after a refused `brain init`.
- [ ] 1.2 `tests/contract/openclaw-reach.test.ts` for G9: the exact list of files the entry reaches that import `node:child_process`, and no path of serving, `bun:ffi` or a host door.
- [ ] 1.3 The parts of `tests/contract/host-two-vaults.test.ts` for install and pages (G7, G8).
- [ ] 1.4 The promise tests of install, pages and serving through today's paths. Reuse a test the design names where it holds the promise, and say so in the file.
- [ ] 1.5 `tests/contract/host-loads.test.ts` with the traced figures of 0.2 as upper limits.
- [ ] 1.6 Report every row that turned red for a reason the design does not name. It goes into the correction `host-file-and-history-guards`.

## 2. Names

- [ ] 2.1 Fold `install/identity.ts` and `install/payload-equals.ts` into `install/payload-host.ts`. Remove `install/semver.ts`; its two tests take the `core/text` door.
- [ ] 2.2 `web-board.ts` and `launch.ts` take their name from the doors of Decision 3.
- [ ] 2.3 Move the layout of host backups. The hook keeps its own copy, as today, and the test that compares both keeps every assertion.
- [ ] 2.4 Move `PULSE_WEB_PORT`. The install, uninstall, setup and update routes load none of the six page files.
- [ ] 2.5 Move the install vocabulary and the line of the primary agent into `paths/policy-vocabulary.ts`, and add `BRAIN_CONFIG_SCHEMA_VERSION`, from which the default configuration of policy is built.
- [ ] 2.6 Move the checks of a secret reference and the two errors into `paths/secret-reference.ts`. A test proves that both doors export the same class.
- [ ] 2.7 The importers in install and `runtime/vault-path-field.ts` take the names from the `core/paths` door. Widen the pinned names of the door and its contract page.
- [ ] 2.8 Move the type importers of `brain/secrets/owner-protection.ts`, then remove it and `brain/policy/errors.ts` if `upkeep-and-diagnostics-doors` has not. A file whose value importers are still there waits for that change.
- [ ] 2.9 The files Decision 6 names for room take their names from the kernel doors. Remove `project-history/git/repo-root.ts`; `pulse/identity.ts` takes the `core/fs` door.

## 3. Operations of the first pull request

- [ ] 3.1 Add `loadInstallBlockSafe` and `loadBrainConfig` to `settingReads`, with the comparison against their owner in the door test of policy.
- [ ] 3.2 `InstallEnv` carries the reader of the install settings. Every caller of `buildInstallEnv` that asks for a setting passes it. `settings.ts` refuses by name without it.
- [ ] 3.3 `ownership-measure.ts` takes the three reads of the secret store. The caller opens the secrets door only for a key that is a reference to the store. A locked store, a missing name and a missing key file print what they print today.
- [ ] 3.4 `doctor-readiness.ts` opens the two groups of the decision model inside its probes.
- [ ] 3.5 `token-source.ts` takes the three token reads. `src/cli/dispatch.ts` passes them where a server starts or the start check needs the map. The two exports of the serving door keep their names; the shim `src/mcp/token-source.ts` keeps its target.

## 4. Refusals of the first pull request

- [ ] 4.1 Table test `tests/contract/host-missing-operation.test.ts` first: each operation of 3 left out at each entry. It expects `MissingOperationError` with the name of the member, no write to a host file and no open port (G4).
- [ ] 4.2 Add the entry checks. An HTTP server checks before it listens.
- [ ] 4.3 Change the catches of the table of Decision 5 in install and serving. A test holds that an unreadable token map still refuses callers and still accepts the shared key.

## 5. Declarations of the first pull request

- [ ] 5.1 Door test of pages first; then `index.ts`, `load-pages.ts` with the content of `html-paths.ts`, and `module.json`. No server file is in the closure of the door.
- [ ] 5.2 Move the pages row in both forms of the catalogue and drop maintenance from its intended dependencies. `watch-module.ts` loads the pages door; `pulse-operations.ts` takes it.
- [ ] 5.3 The three launcher files take the pure functions of `core/paths` and a required `PlatformDirsEnv`; `src/core/doctor.ts` and the other callers pass it. 1.2 stays green.
- [ ] 5.4 Door test of install first; then `index.ts`, `open.ts`, `module.json`. If `core/upkeep` is declared by then, the first open question of the design is settled before this task; otherwise `upkeep/init-store.ts` is an exception whose condition names it.
- [ ] 5.5 `serving/module.json`; the test of its door pins the names it has today.
- [ ] 5.6 Three contract pages of at most 80 lines; the recorded edges of shipped importers with their dispositions in the door tests; `bun run boundaries:update -- --base origin/main`; `bun run boundaries:catalogue`.

## 6. Acceptance of the first pull request

- [ ] 6.1 No `inner` line for the three modules; `bun run boundaries:check -- --base origin/main` reports no finding; `--compare` against `$T/base1` with `--declared 3`.
- [ ] 6.2 Repeat 0.4 and compare: bytes, modes, links and printed text are equal, or differ only by the merged correction.
- [ ] 6.3 The violations of Decision 1 for this pull request, each seen to fail and restored. The checks of `CLAUDE.md`: type check, lint, catalogue, mirrors, OpenClaw bundle when its bytes change, the whole suite in four shards.

## 7. Before the second pull request

- [ ] 7.1 Confirm that the first and the five neighbours are merged. Read the edges they added into the three units.
- [ ] 7.2 Confirm that no file of `runtime/` imports sessions, maintenance, install or project history. If `diagnostic-host.ts` does, the runtime is not declared until its reads are put together elsewhere; report it, do not work around it.

## 8. Safety, names and operations of the second pull request

- [ ] 8.1 Repeat 0.1 and 0.2 on the new base, saved in `$T/base2`.
- [ ] 8.2 Repeat 0.3 for runtime, maintenance and project history.
- [ ] 8.3 Tests of G2, G3, G10 and the remaining parts of G7 and G8. Then `quote-check-modes.ts` takes its two reads from the hooks, and `device-config.ts` the two token paths from the run of the migration.
- [ ] 8.4 The quote check hook and its library take the names of `session-scope.ts` and `time.ts` from their owners, for the room of Decision 6.
- [ ] 8.5 `planUpgrade`, `applyUpgrade` and `runSelfHealUpgrade` take `loadBrainConfig`. `upgrade.ts` leaves the shim of the time functions and the default configuration.
- [ ] 8.6 Entry checks and catches of the table of Decision 5 in maintenance, `dispatch.ts` and `mcp-shared.ts`; the table test of 4.1 gains their rows. The server still starts when the refresh of the vault is refused, and names the member on standard error.

## 9. Declarations of the second pull request

- [ ] 9.1 Fold `session-only-env.ts` into `connection-context.ts`. Door test of the runtime first; then `index.ts` and `module.json`.
- [ ] 9.2 Every declared module that lists a runtime file takes the door and drops the exception: sessions, install, pages, serving. The launcher files of install keep the kernel names of 5.3.
- [ ] 9.3 Door tests of project history and maintenance first; then their `index.ts`, `open.ts`, `module.json`. The two MCP tool files take the project history door.
- [ ] 9.4 `watch-module.ts` opens the maintenance door for the page operations.
- [ ] 9.5 Resolve the five rows of the inventory that wait for the runtime, as Decision 8 says.
- [ ] 9.6 Three contract pages, recorded edges, `bun run boundaries:update -- --base origin/main`, `bun run boundaries:catalogue`.

## 10. Acceptance of the second pull request

- [ ] 10.1 No `inner`, `later` or `shim` line for the six modules; the gate without findings; `--compare` against `$T/base2` with `--declared 3`.
- [ ] 10.2 The load test green on every route of Decision 6, with no raised pin.
- [ ] 10.3 The violations of Decision 1 and one disabled-behaviour run for each promise, recorded in `evidence.md`.
- [ ] 10.4 The checks of 6.3. Archive after the changes that create `policy-module`.
