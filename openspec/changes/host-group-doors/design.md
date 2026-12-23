# Design

## Context

Six units under `src/core/`, all of layer `host` and tier 1 in the catalogue: `runtime`, `maintenance`, `project-history`, `install`, `pages`, `serving`. File names below are relative to `src/core/` unless they start with another top folder.

M is a measurement, P a projection from the import graph, R is known by reading only. Loads were traced in a fresh process per route on the branch of the search module. Tasks 0.2 and 8.1 repeat every figure on the merged base.

| Fact (M) | runtime | maintenance | project-history | install | pages | serving |
| --- | --- | --- | --- | --- | --- | --- |
| Files | 15 | 9 | 16 | 54 | 18 | 23 |
| Inner files of declared modules it imports | 7 | 2 | 0 | 10 | 1 | 4 |
| `later`, `shim` lines | 0, 0 | 3, 1 | 0, 0 | 0, 0 | 0, 0 | 0, 0 |
| `exception` lines | 10 | 43 | 24 | 37 | 42 | 15 |
| `allow` lines | 3 | 5 | 2 | 10 | 2 | 3 |
| Carried baseline entries | 8 | 3 | 0 | 13 | 1 | 4 |
| Catch blocks, of these without a name for the error | 18, 11 | 39, 18 | 26, 12 | 114, 63 | 77, 51 | 31, 18 |

The table was measured before the first pull request. On the base of the second the four units it declares had grown by the host files of the neighbours, and the folds of this change took others away (M):

| Unit | Files on that base | Files of the head, door included | Files that arrived with the neighbours |
| --- | --- | --- | --- |
| runtime | 17 | 17 | `custom-task-host.ts`, `pulse-command.ts` |
| maintenance | 12 | 14 | `board-dream-work.ts`, `board-store.ts`, `view-pass-steps.ts` |
| project history | 18 | 17 | none |
| pages | 18 | 19 | none |

- 135 files with 38573 lines. Above 1000 lines: `install/doctor-readiness.ts` 2064, `install/ownership.ts` 1411, `pages/pulse/watch.ts` 1408, `project-history/architect/generate.ts` 1121.
- No file calls `require`. Two hold the word inside the text of a child program: `maintenance/o2b-command.ts` and `pages/opener.ts` (M).
- State that changes in a module: `runtime/connection-context.ts` (the connection), `owner-acl.ts` (identity, restricted paths), `permission-warnings.ts`, `process-identity.ts`; `maintenance/dependency-tree.ts`; the program runner in three install files; `pages/pulse/watch-state.ts` (services this process runs); `serving/shared/libc.ts` (M). It is process state of the host and stays; the contract pages name it.
- A hook loads up to 9 files of one unit, `o2b install` 40 files of install and 10 of pages (M).
- Sessions is the only declared module with an exception on one of the six: `runtime/host-facts.ts` (M).

```sh
bun run boundaries:measure -- --module core/install > "$T/install.txt"   # and the other five
grep -E '^(inner|host|later|shim|planned|carried|exception|allow)' "$T/install.txt"
grep '^incoming' "$T/install.txt" | grep -v ' tests/'
grep -rnw catch src/core/install
grep -n 'core/runtime' docs/module-store-remainder.md
```

**What no longer holds in the agreed version of this change.**

| Agreed earlier | Now | Why |
| --- | --- | --- |
| Every domain door merges first | `search-door` and the move of the store creation for the first pull request, six named changes for the second | install and serving keep no edge into a unit a neighbour declares; pages and maintenance keep about thirty (Decision 7) |
| One pull request, six declarations in catalogue order | two | install and serving can be declared today; the runtime still gains files and importers, and pages and maintenance need the doors of their neighbours |
| Six static doors | one static door over light files (runtime), one static file with a loader (pages), three light doors, and the serving door as it is | a static door loads its whole unit at every caller of one name |
| A runtime file with a loader for each host file of the earlier doors | none | entry code imports those files by recorded edges, and no declared module needs them |
| The host files `conflict-resolver-host.ts` and `host-pressure-io.ts` are claimed | they will not exist | `upkeep-and-diagnostics-doors` found them unnecessary |
| The installation checks of the doctor move into install | they stay in the doctor and import no host file | decided in `upkeep-and-diagnostics-doors`; no edge of theirs is left to redirect |
| Pages are declared only when the board, the pulse board and the view import none of their files | true already | merged earlier |
| `core/pages` stands after maintenance | it moves before `core/maintenance` | maintenance builds the page operations and imports three page files; no page file imports maintenance (M) |
| Added loads are bounded per load point | the total of a traced route never grows, and each added file is named | D6 compares sets, so the few files that arrive are accepted by name (Decision 6) |
| `install/semver.ts` serves importers | only two tests import it | the version functions are in the `core/text` door |

The agreed intent stays: host modules of tier 1 in place, no source file moved, no shim, the serving door kept with every name, every installer write unchanged, the reach of OpenClaw guarded, and every guard shown to fail when it is removed.

## Decision 1. Two pull requests

| Pull request | Work | Acceptance | A violation that must fail |
| --- | --- | --- | --- |
| 1 | safety tests | every G row of Decision 2 marked 1 has a passing test | the guard of the row removed |
| 1 | names, operations, refusals | no `inner` line for install and serving | one operation left out at one entry |
| 1 | install, serving declared | the gate accepts two more modules | a value exported beside the pinned names of a door |
| 1, 2 | loads | the limits and the accepted sets of Decision 6 | `web-port.ts` imported again by the uninstall command |
| 2 | runtime, pages, maintenance, project history declared; the runtime door taken by the declared modules | the gate accepts all four, 29 modules in total; no `inner`, `later` or `shim` line for any | a new importer of `runtime/platform-dirs.ts` outside the module |
| 2 | inventory rows | the inventory test passes with no expired row | one row left with the predicate of the runtime |

**Why not one.** `dream-door` adds 14 import edges to inner runtime files, `pulse-board-door` a runtime file with its importer, and `task-board-door` and `upkeep-and-diagnostics-doors` further host files. Once the runtime is declared, each such edge is a new finding of D1. Pages and maintenance read inner files of units those changes declare. One pull request would hold back install and serving until the last neighbour merges.

**What the second pull request found.** All six neighbours were merged. None added an edge to an inner file of the runtime or of the project history that a declared module keeps, so both could be declared at once. Pages still read 9 names of the board and 13 files of the pulse board; maintenance read the migration, the dream, the view, the search, the topics, the board and the pulse board. Every one of these edges ends in this pull request, as the tables of Decision 7 say.

**Order.** A unit can be declared only when it imports no inner file of a declared module, and a module that is declared later must first turn the exceptions that name its files into imports of its door (D1, M2). So an edge into a unit that a neighbour declares needs a decision whichever merges first.

| Unit | Edges into units that neighbours declare (M) | Declared when |
| --- | --- | --- |
| serving | `shared/watch-module.ts` to two files of `pulse/`, dynamic | at any time: `pulse-board-door` turns this file to its door itself |
| install | the launcher files to `board/regular-file.ts`; `init.ts` to the creation of a store | after `upkeep-and-diagnostics-doors` has moved that file to `install/init-store.ts` (its slice R), and after Decision 4 has taken its edges to the view and to `dream/owner/create.ts` away |
| runtime, project history | none | when no neighbour adds an edge to an inner file of theirs |
| pages | 9 files of `board/`, 13 of `pulse/`, 1 of `dream/` by value | after those three have doors (Decision 7) |
| maintenance | files of `store-migration/`, `dream/`, `view/`, and types of `board/` and `pulse/` | after those have doors, and last |

The move of the store creation is a relocation and lands as its own pull request (R1). It waits for nothing. If it is late, serving is declared alone in the first pull request and install goes to the second; no code changes for that.

| Step of `docs/module-graduation.md` | Decided in |
| --- | --- |
| 1 measure | Context, tasks 0.2 and 8.1 |
| 2 level | Decision 8 |
| 3 dependencies | Decisions 3, 4 and 8 |
| 4 context, host inputs, state | Context, Decision 4 |
| 5 door and own imports | Decisions 3, 4 and 7 |
| 6 declaration | Decision 8 |
| 7 handlers and importers | Decision 7 |
| 8 contract page and tests | Decisions 8 and 9 |
| 9 tier 2 evidence | not needed, tier 1 |
| 10 records and loads | Decisions 6 and 8 |

## Decision 2. Data safety

**Held today.** The guard was removed in a disposable copy and a test of the named file failed (M), except in the rows marked otherwise.

| Property | Held by |
| --- | --- |
| An adapter refuses a frozen vault before its first host write | `tests/core/install/adapters/frozen-vault.test.ts` |
| An instruction file is not written for a frozen vault | `tests/core/install/instruction-block.test.ts` |
| A plan shows no secret of another server | `tests/core/install/adapters/json-mcp-smoke.test.ts` |
| An upgrade plan edited after it was shown is refused, and an edit made during an upgrade is not overwritten | `tests/core/brain/upgrade.test.ts`, `tests/core/brain/upgrade-drift.test.ts` |
| The automatic upgrade writes nothing while a migration holds the gate | `tests/core/maintenance/self-heal-upgrade.test.ts` |
| A commit id that is not a full one never reaches git | `tests/core/brain/git/reader.test.ts` |
| The board page is private to its owner, and below local reach nothing is read or written | `tests/core/board/html-publish.test.ts` |
| The pulse page answers no request without its token | `tests/core/pulse/web-server.test.ts` |
| A foreign `Host` is refused on a loopback bind, and a bind beyond loopback without a credential does not start | `tests/mcp/http-transport.test.ts`, `tests/mcp/http-token-auth.test.ts` |
| The shared process does not inherit the identity of one session | `tests/core/pulse/watch-spawn-env.test.ts` |
| A program started with a secret gets a minimal environment | `tests/core/brain/secrets/exec.test.ts` |
| A program is ended with everything it started | `tests/core/process/run-program.test.ts` |
| A token map copied by a migration stays private | `tests/core/store-migration/device-config.test.ts` |
| An unreadable configuration is reported and does not throw | `tests/mcp/config-read-failure-tools.test.ts` |
| An unknown tool profile is refused at the start (R) | `tests/cli/mcp-scope-arg.test.ts` |
| A malformed JSON configuration of a host is left untouched (seen by a probe) | `tests/core/install/json-merge.test.ts` |

**Repaired by the correction `host-file-and-history-guards`.** Both were reproduced on scratch data.

- F1. `atomicWriteFileSync` replaces a file through a temporary one of mode 0644, and the installers pass no mode. A host configuration of mode 0600 therefore becomes 0644 when Open Second Brain is installed, and stays so after it is removed. Seen for `cursor`, `gemini-cli`, `opencode`, `grok` and `aider`, whose files may hold keys of other servers. The same write replaces a symbolic link by a file. The correction keeps the mode in the shared writer and follows the link for files of other programs, the machine configuration and the managed files of an upgrade.
- F2. `ingestGitHistory` applies its bound to an incremental read as well, takes the newest commits and moves the watermark past the older ones, without a warning. The correction keeps the bound, leaves the watermark until its range is read whole, reports what is left, and finds commits an earlier version passed over.

Neither pull request waits for the correction. It also writes the tests of G1, G2, G3, G5 and G6; a slice here that needs one of them before the correction is merged takes the test from it, not the code.

**Without a test on the base of this specification.** "Survived" means that the guard was removed and the test files that call the function still passed (M).

| Row | Pull request | Property | Today |
| --- | --- | --- | --- |
| G1 | correction | `brain init` writes nothing into a vault whose migration gate is held | survived, 60 test files |
| G2 | correction | An explicit upgrade of a frozen vault writes nothing and takes no snapshot | holds (M); the guard survived, 16 files; a second guard may stand behind it |
| G3 | correction | Reading a git history into a frozen vault writes nothing, on a switched and an unswitched machine | holds (M); each of two guards survived alone, 13 files |
| G4 | 1, 2 | Each missing operation is refused by name before the first effect | the operations do not exist yet |
| G5 | correction | A host configuration keeps its mode and its link | fails for F1 |
| G6 | correction | No commit between two reads is lost | fails for F2 |
| G7 | 1, 2 | One configuration decides: with another brain in the environment nothing of it is read or written | holds for the upgrade (M). `project-history/git/store.ts` asks for the switched state without a configuration path; the test records what the environment decides today |
| G8 | 1, 2 | Two vaults in one process do not affect each other: failure records, locks, history, installs | not probed |
| G9 | 1 | OpenClaw reaches exactly the files that import `node:child_process` today, and no host door | no test was found that names the list |
| G10 | 2 | The conditions of the collection of garbage and the modes of the quote check | no test imports the two files directly |

A row that turns red for another reason is a fault. It is reported and added to the correction, not repaired silently here.

## Decision 3. Names that need no port

**Facts of `core/paths`**, in files its door loads already, so that no route gains one:

| Names | From | To |
| --- | --- | --- |
| the three bounds of the hook time limit, `INSTALL_TOOL_PROFILE_DEFAULT`, `INSTALL_TOOL_PROFILE_NAMES`, `BRAIN_INSTALL_DEFAULTS` | `brain/policy/blocks/install.ts` | `paths/policy-vocabulary.ts` |
| `formatPrimaryAgentYamlValue` with its check of unsafe characters; the new constant `BRAIN_CONFIG_SCHEMA_VERSION` | `brain/policy/primary-agent.ts`, `field-checks.ts`, `defaults.ts` | the same |
| `parseSecretReference`, `invalidSecretReferenceBody`, `storeSecretName` and their type | `brain/secrets/secret-ref.ts` | `paths/secret-reference.ts` |
| `SecretStoreLockedError`, `SecretStoreKeyfileMissingError` and their codes | `brain/secrets/envelope.ts` | the same |

The former files import the names and keep exporting those that their own importers need. A class stays one binding, so `instanceof` gives the same answer. The manual page needs only `schema_version` of the configuration, so `install/init.ts` and `maintenance/upgrade.ts` take the constant instead of the default configuration.

**The layout of host backups** (`backupFolderStamp`, `backupRootFor`, `ensureBackupRootIgnored` and their two constants) goes from `brain/policy/trust.ts` into `install/pretool-host-backup.ts`, their only production user (M).

**Forwarding files.** None holds logic of its own.

| File | Its importers take the names from |
| --- | --- |
| `brain/policy/errors.ts` | the `core/paths` door. `upkeep-and-diagnostics-doors` removes the same file |
| `brain/secrets/owner-protection.ts` | the same. That change moves its 14 value importers; the type importers are moved here |
| `install/semver.ts` | the `core/text` door; only two tests import it |
| `project-history/git/repo-root.ts` | the `core/fs` door |

Whichever change merges second drops the edits the other made. Validated shims stay.

**Small files folded into the file that is loaded with them:** `install/identity.ts` and `install/payload-equals.ts` into `install/payload-host.ts`; `pages/html-paths.ts` into the loader file of the pages door; `runtime/session-only-env.ts` into `runtime/connection-context.ts`. Nothing is left at the old path.

**Folds made for the room of a door.** A door taken in place of an inner file adds one or two files to a route. The room is found by folding small files into the one that is always loaded with them, not by raising a limit. No name and no value changes, and each door keeps its exports.

| Folded | Into |
| --- | --- |
| `runtime/collect-garbage.ts` | `runtime/process-alive.ts` |
| `text/schema-token.ts`, `setting-key.ts`, `entity-commands.ts`, `write-refusal-exit.ts` | the new `text/shared-names.ts` |
| `text/tag-value.ts` | `text/tags.ts` |
| `text/session-scope.ts` | `text/session-stamp.ts` |
| `text/scoped-key.ts` | `text/slug.ts` |

**Direct replacements.** `pages/pulse/web-board.ts` takes `scopedRuleKey` from the `core/text` door; `serving/shared/launch.ts` takes the type `HarnessId` from the rules door; `install/friction.ts` takes `BrainConfigError` from the `core/paths` door; `install/doctor-readiness.ts` opens the groups `config` and `diagnostics` of `openDecisionModel` inside its asynchronous probes; for the two files that brings, `install/identity.ts`, until it is folded, takes the agent name rule from the `core/paths` door and `brain/policy/signals/table-states.ts` its command name from the `core/text` door; `maintenance/upgrade.ts` takes the time functions from the owner of the shim. The constant `PULSE_WEB_PORT` goes to `pages/pulse/web-settings.ts`.

## Decision 4. Operations from the caller

| Operation | Consumer | Filled from | Reason |
| --- | --- | --- | --- |
| `loadInstallBlockSafe`, a member of `InstallEnv` | `install/settings.ts` | the policy group `settingReads` | the reader is synchronous and opening a door is not |
| `claimViewWriter` and `viewWriterRole`, the operations of that role from the topics door; `claimDreamOwnerOnCreate`, for a new brain | `install/init-store.ts` | their owners, by the callers of the creation | install may keep no edge into the view and the dream once those are declared, and the creation is synchronous. The claim of the dream is a member of `dreamOwnerFor`, which only the creation of a new brain sets, so the type and the refusal ask for it exactly there |
| `loadBrainConfig` | `maintenance/upgrade.ts` | `settingReads` | the plan is synchronous |
| `readSettingsInStore`, `readBrainSettingsFromStore` | `runtime/quote-check-modes.ts` | `settingReads` | the same |
| `tokenStorePath` and `deviceTokenStorePath`, the two paths of the token map | `runtime/device-config.ts` | the secrets door | the runtime needs two paths and no custody |

**Entries.** The table test G4 has one row for each entry and operation named here, and a census finds an entry that is missing.

| Operation | Entries that pass it |
| --- | --- |
| install settings | the callers of `buildInstallEnv`: `src/cli/install/install.ts`, `init-interactive.ts`, `uninstall-target.ts`, `src/cli/setup.ts`, `src/cli/update.ts`, `src/cli/bootstrap/run.ts`, `src/mcp/wiring-tools.ts`, and `install/doctor-readiness.ts`, which builds its own environment and opens the policy door inside its asynchronous probe |
| the claim of the view | `src/cli/brain/verbs/init.ts`, `src/cli/dispatch.ts`, `src/cli/store-migration-host.ts`. `bootstrapBrain` creates a store only when it is called without a vault (M) |
| the claim of the dream | `src/cli/brain/verbs/init.ts`, when it is called without a vault, and `src/cli/dispatch.ts`, both from the group `creation` of the dream door. The migration moves a brain that exists and binds no owner at the creation |
| configuration of an upgrade | `src/cli/brain/verbs/upgrade.ts`, `src/cli/brain/upgrade-render.ts`, `src/cli/store-migration-host.ts`, and `ensureVaultCurrent`, which opens the policy door itself before its first step. An apply that is given its plan reads no configuration and asks for no reader |
| settings of the quote check | `hooks/active-inject.ts`, `hooks/answer-quote-check.ts` |
| paths of the token map | copying: `src/cli/store-migration-host.ts`, which serves `migrate-store` with and without `--resume`, the update and the worker. Undoing asks for no path: a rollback hands back the files that the record of the migration names (M). The removal of the legacy tree reads no token path (M) |

- `settingReads` gains `loadInstallBlockSafe` and `loadBrainConfig`. Both lie in `brain/policy/load.ts`, which the group loads already.
- `store-migration-door` makes the composer of the migration asynchronous and lets it await the secrets door; the two paths join the members it binds there.
- `o2b aider` builds an install environment and asks for no setting (R), so it passes no reader.
- A value is read at the moment it is read today.

**No port where the module may open a door itself.**

- `serving/token-source.ts` takes its three token reads from the secrets door by a static import. The file is loaded only with a transport, and serving may import custody.
- `install/ownership-measure.ts` becomes asynchronous and opens the secrets door at the one place where a configured key turns out to be a reference to the store. Both callers are asynchronous already (M). Without such a key no file of custody is loaded. It prints what it prints today for a locked store, a missing name and a missing key file.

## Decision 5. Refusals

1. An entry point checks every operation its run needs before the first read, write, start or early return, with `requirePolicyOperations`. It raises `MissingOperationError`. One operation is needed only under a condition: the install settings, when the payload of a target is built or its hook limit is read. It is checked at that point, which lies in the plan and therefore before the first host write. The self-test of rule 2 is the one check after it.
2. A catch that would turn the error into another answer rethrows it first. The self-test at the end of `o2b setup --apply` is the exception: it runs after the writes, so its refusal is a failed step that names the member and the report of what was written is kept.
3. A hook or a worker whose own block is best effort names the member on standard error and keeps its exit code.

| Place | What a missing operation looks like without the rule |
| --- | --- |
| `install/doctor-readiness.ts`: the plan and the check of an adapter, the run of the probes | a failed probe that blames the adapter |
| `install/doctor-selftest.ts`: the run of a stage | a failed stage |
| `install/update.ts`: the hash of the payload of a target | a target that cannot be updated |
| `src/cli/setup.ts`: the step for a host | a host that failed |
| `src/cli/brain/verbs/init.ts` and `src/cli/dispatch.ts`: the creation of a store | a store that could not be created, for a reason of the machine |
| `maintenance/upgrade.ts`: the plan of one file | an error of the user's configuration |
| `maintenance/ensure-current.ts`: the steps for the upgrade, the migration and the owner of the dream | one more line in the list of errors; the step for the index rethrows already |
| `maintenance/self-heal-upgrade.ts`: the failure record | a cooldown for a fault that no wait repairs |
| `maintenance/pulse-operations.ts`: the loader of the board page | a page step that fails later |
| `src/cli/dispatch.ts`, `src/cli/mcp-shared.ts`: the silent catch around the refresh of the vault | nothing at all |

The tests that hold these rows stand where the entry already has a test: `tests/contract/host-missing-operation.test.ts` for the entries of maintenance and the worker, `tests/core/runtime/garbage-and-quote-modes.test.ts` for the modes of the quote check, `tests/core/store-migration/device-config.test.ts` for the token map, and `tests/cli/mcp-stdio-vault-refresh.test.ts` and `tests/hooks/active-inject-dream-day.test.ts` for the two entries that go on and name the member.

`ensureVaultCurrent` never throws for a step that fails. It checks its operations before its first step, as it checks those of the search today (M), and a missing one stays its only rejection. The remaining catch blocks guard file, lock, network and parse errors (R). Four more were read and stay: the build of the payload in the readiness check calls no operation; the apply of an update follows the hash that needs the settings; the readiness and self-test commands of the dispatcher name the error on standard error and exit as an incomplete probe. In serving no catch changes the refusal into another answer: a refused launch and a watch module that cannot start both pass on its message, and the reads of the token map take no operation from a caller. Tasks 0.3 and 8.2 read all 305 again on their merged bases. The second reading, of runtime, maintenance and project history, found one more: the loader of the board page in `maintenance/pulse-operations.ts` kept every error for a later step. It rethrows a missing operation now; every other error keeps its way.

## Decision 6. Loads

Two rules hold together. The total of a traced route never grows. And D6 compares sets: a file that is added at a load point and is neither a door nor a kernel file is accepted by name, with its reason, or the import is not made.

Total files at each route. The last two columns are projections. They leave out the doors of the neighbours that pages and maintenance take (Decision 7), which only the base of the second pull request can show.

| Route | Total (M) | After pull request 1 | After pull request 2 |
| --- | --- | --- | --- |
| `o2b --version`, `setup --help` | 122 | the same | the same |
| `o2b doctor` | 252 | 250 | 251 |
| `o2b doctor --readiness` | 497 | 495 | 496 |
| `o2b install` without `--apply`, its check, one target | 500 | 494 | 495 |
| `o2b install --apply` | 532 | 522 | 523 |
| `o2b uninstall` of one target | 501 | 495 | 496 |
| `o2b setup` | 508 | 502 | 503 |
| `o2b update` | 725 | 719 | 720 |
| `o2b onboarding` | 575 | 571 | 572 |
| `o2b bootstrap` of one target | 367 | 366 | 367 |
| `o2b aider` | 293 | 291 | 292 |
| `o2b settings list` | 360 | 358 | 359 |
| `o2b status` | 576 | 574 | 575 |
| `o2b brain upgrade` | 520 | 518 | 520 |
| `o2b brain git ingest`, `brain architect` | 336, 335 | 334, 333 | 335, 334 |
| `o2b brain board`, `brain pulse --json` | 485, 471 | 483, 469 | 484, 471 |
| MCP over standard input | 1583 | 1579 | 1581 |
| hook active inject | 856 | 854 | 856 |
| hook answer quote check | 265 | 263 | 265 |
| hook session capture | 491 | 489 | 491 |
| hook view render | 487 | 485 | 487 or fewer |
| hook pulse reply, session end | 533, 525 | 531, 523 | 533, 525 |
| hook stop | 511 | 509 | 510 |
| hooks after a write, host backup, pulse gate | 84, 74, 76 | the same | the same |

- **Where the room comes from.** The two forwarding files of policy and custody leave nearly every route that loads the configuration. `src/cli/install/pulse-watch-unit.ts` takes one constant from `pages/pulse/web-port.ts` and loads six page files for it: `web-app.ts`, `web-page.ts`, `web-port.ts`, `web-seen-body.ts`, `web-server.ts` and `web-write-gate.ts`. They leave the install, uninstall, setup and update routes. The two folded install files leave wherever a payload is built.
- **What arrives.** The policy door brings four files where it is not loaded yet: `index.ts`, `open.ts`, `protect-targets.ts` and `safeguard.ts`. The door of the decision model brings two, at the readiness probes. The secrets door brings three over MCP, and up to seven at an ownership statement with a key that is a reference. The runtime door brings one file wherever one of its importers is loaded; two at the session capture and three at the view render, which do not load `host-facts.ts` and, in the second case, `short-name.ts` today. The pages door is one more file where maintenance loads the page operations.
- **Accepted sets.** Each pull request commits `accepted-loads.json`, written from the output of `--compare` with exactly the files below for each point, and nothing else. A file outside this list stops the slice.

| Files | Reason |
| --- | --- |
| `brain/policy/`: `open.ts`, `protect-targets.ts`, `safeguard.ts` | the opener of `settingReads` and what the policy door loads with it |
| `decision-model/open.ts` | the readiness probes open this light door |
| the files of `brain/secrets/` that its static door loads and the point lacks, and `core/strings.ts`, from which the program runner of custody takes one function | the token reads of a transport. The traced routes of a transport load no more files in total, because the forwarding files leave |
| `open.ts` of install, maintenance and project history, `pages/load-pages.ts` | the opener beside each new door |
| the seven light files of `runtime/`, `short-name.ts` | the static runtime door at every point that took one inner file of it |
| `board/constants.ts` | the machine settings of the board take a constant from it that the page needs as well |
| the openers of the doors in Decision 7 | pages and maintenance leave the inner files of their neighbours |

- **Routes without slack after the second pull request:** `o2b bootstrap`, `brain upgrade`, `brain pulse --json`, and the hooks active inject, quote check, session capture, view render, pulse reply and session end. Their room is named:
  - bootstrap: `brain/secrets/token-store.ts` takes the agent name check from the `core/paths` door, so `agent-identity.ts` leaves;
  - quote check: four files arrive with the policy door; the two forwarders leave, and so do `brain/session-scope.ts` and `brain/time.ts`, whose names the hook and its library take from their owners;
  - upgrade and view render: `commitments/pledges.ts`, `claims/tensions.ts` and `search/schema.ts` take the names of `graph/visibility.ts`, `graph/privacy-markers.ts` and `agent-identity.ts` from the `core/paths` door, and `pulse/identity.ts` takes the repository root from the `core/fs` door.
- **The readiness check keeps its total without the other slices** (M). The door of the decision model and its opener arrive; `agent-identity.ts` and `brain/policy/write-refusal-exit.ts`, which only repeat names, leave, because on this route each had one importer.
- **The codegraph report over MCP keeps its total** (M). The door of project history and its opener arrive; `brain/session-scope.ts`, which only repeats names of the `core/text` door, leaves, because its two importers on this route, `brain/session-summary.ts` and `src/mcp/brain/workspace-tools.ts`, take the names from that door.
- **An ownership statement with a key kept in the store** loads the secrets door. On the base an apply that makes it loaded 539 files with such a key and 532 without, and the onboarding checklist 581 and 575 (M). The statement may load no more than then.
- **Not traced:** serving over HTTP, the shared server and its clients, the watch service, the upgrade and migration workers, a bootstrap that mints a token, an uninstall that removes something. Tasks 0.2 and 8.1 trace them on scratch homes.

**Measured after the second pull request.** The projections of the table are superseded by the traces in `evidence.md`, which keeps the figures of the base and of the head for every route the load tests hold. No route is above its base. The room did not come from the forwarders alone, as the first pull request had taken most of them: it came from the folds of Decision 3.

If a trace exceeds its base, an importer outside the declared modules keeps its recorded edge, or room is found first. The limits of the load test were the traced figures of the base and are lowered to those of the head once traced; `evidence.md` keeps both, and the acceptance compares them, so a raised limit is seen.

## Decision 7. Doors

**Runtime: `index.ts`, static**, over exactly seven files, with the names that declared modules use from `connection-context.ts`, `host-facts.ts`, `platform-dirs.ts`, `process-alive.ts`, `process-identity.ts`, `owner-acl.ts` and `load-permission-warnings.ts`. The seventh is a loader of one function: install and pages need the sink of permission warnings, whose file reads the configuration, and a door may hold only names of its own files. It cannot lie in `owner-acl.ts`, because the entry of OpenClaw reaches that file and would reach the sink through it (M). All but one route that loads an importer loads at least five of the six already (M), so one file is cheaper than an opener. `run-program.ts`, `quote-check-modes.ts`, `vault-path-field.ts`, `device-config.ts`, `permission-warnings.ts`, `secret-invocation.ts`, `markdown-neutralize-mode.ts` and the host files of the neighbours stay behind recorded edges of entry code and of undeclared units.

**Pages: `index.ts` and `load-pages.ts`.** The first exports `pulsePageHost` from `pulse/watch-state.ts` and, from the second, `boardHtmlPath`, `BOARD_HTML_REFRESH_MIN_MS` and `openPages` with the groups `boardPage`, `watch`, `unit`, `webSettings` and `opener`. Maintenance needs the first three in a synchronous record, which is why the door is not light. Loading it loads no server and no renderer.

**Install, maintenance and project history: light doors** `openInstall`, `openMaintenance` and `openProjectHistory`, each an `index.ts` with types and an `open.ts` with literal dynamic imports.

| Door | Groups |
| --- | --- |
| `openInstall` | `environment`, `adapters`, `aider`, `instructions`, `rulesBlock`, `orient`, `versions`, `launchers`, `update`, `brain`, `store`, `boardHost`, `ownership`, `readiness`, `resolverParity`, `selftest`, `friction` |
| `openMaintenance` | `pulse`, `board`, `viewPass`, `current`, `programs`, `upgrade`, `upgradeState`, `reindex`, `dependencies`. The groups `board` and `viewPass` hold the files the task board and the human view brought |
| `openProjectHistory` | `repository`, `history`, `architecture`, `noteHistory`, `codegraph` |

The door tests pin the members of each group. A name that only tests import gets no place.

A group loads all its files at once, so files that one route needs and another does not lie in groups of their own: the wrapper of aider, the order of the hooks before a tool call, the creation of the store, the host that opens the board, and the comparison of the resolvers. The door of install is taken by `src/cli/dispatch.ts`, whose routes found the room for its two files; the other commands and hooks keep their recorded edges.

**Serving** keeps its door, its names and its laziness. In the first pull request it lists its three page files and the page operations as exceptions. In the second `shared/watch-module.ts` loads the pages door where it loads page files today and opens the maintenance door for the page operations.

**OpenClaw.** Its entry reaches `src/core/doctor.ts` and through it five files of install, three of project history and six of the runtime (M). Two of the six start programs: `owner-acl.ts`, and `process-identity.ts`, which the resolver of secrets reaches by a `require` when it needs the store. A door would bind the entry to every file behind it, also to one that starts to import a program starter later. So `install/launcher-check.ts`, `launcher-entry-state.ts` and `launcher-layout.ts` take the pure functions from the `core/paths` door, and the environment as a required value of type `PlatformDirsEnv` from their callers. `src/core/doctor.ts` is unclaimed and keeps its recorded edges.

**Importers that move:** serving and maintenance as above; the sessions module, whose imports of `host-facts.ts` become imports of the runtime door; `src/mcp/brain/synthesis-tools.ts` and `src/mcp/brain/knowledge-truth-tools.ts` to project history. Other commands and hooks keep recorded edges with disposition 5: a light door needs two files, and their routes have room for one or none.

**Edges of pages and maintenance into units that neighbours declare.** Their specifications keep these edges until the host module is declared, so the second pull request ends them. A name the door lacks is added to it as a stated addition, as `task-board-door` foresees for the pages.

As built, this table replaces the plan of passing members down through synchronous helpers. **A file whose functions answer synchronously and are called from many places loads the groups it needs together with itself**, by an `await` at the top of the file, as `brain/sdk.ts` does already. It keeps every signature, the file is loaded only where its functions run, and a missing group fails the load by name instead of a later call. The files are `install/board-host.ts`, `maintenance/board-dream-work.ts`, `self-heal-upgrade-state.ts` and `pages/html-state.ts`, `render-html.ts`, `pulse/watch-state.ts`, `web-board.ts`, `web-wake.ts` and `watch.ts`. No declared door is awaited in a circle: the gate reports no cycle of files.

| Edge | Ends by |
| --- | --- |
| types of `board/`, `pulse/`, `store-migration/` | type imports of their doors, which load nothing |
| `board/constants.ts`, `BOARD_OPEN_TARGET`, `BOARD_SLICES` | the constants the board door exports statically, with these added |
| `board/regular-file.ts`, `state-destination.ts` | the doors of `core/fs` and `core/paths`, whose names both files only forward |
| `html-state.ts`, `render-html.ts`: the reads and renderers of the board | a new group `page` of the board door, which both files open while they load. The work operations of the daily pass, which maintenance registers, are the group `dreamWork` |
| `watch.ts`, `web-board.ts`, `web-wake.ts` to `pulse/` | each opens the groups it needs of the pulse door while it loads; the order of the projects is the new group `order` |
| `watch-state.ts` to `pulse/` | the names of the three watch files are read by nothing else and are declared in `watch-state.ts`. The name of the state folder stays with the pulse board: the function `pulseStateFolder` of its group `wake` gives the folder of a store. A fact of `core/paths` was planned; it would have named the folder of one domain module in the kernel for the sake of three importers, all of which open the pulse door anyway |
| `watch.ts` to `dream/trigger/forget.ts` | the dream door, opened where the order is carried out |
| `pulse-operations.ts` to `view/pulse-page.ts` | the four functions come from the caller of the record, by a group of the view door |
| `ensure-current.ts`, the two self-heal files to `store-migration/`, `search/` and `dream/owner/gate.ts` | `ensureVaultCurrent` opens the policy, the search, the migration (new group `start`) and the dream (new group `ownerStep`) itself, side by side and before its first step. No await is added between the steps, so the background path still starts its workers before a hook ends (`tests/core/maintenance/ensure-current-auto-migrate.test.ts`). The state of the self-heal upgrade takes the new group `upgradeRecord` of the migration |

The last two rows were not proven to fit, since they bring the openers of doors to hooks without slack. Task 7.3 measured them first: they fit with the folds of Decision 3, no traced route is above its base, and `core/maintenance` is declared.

**Recorded edges from domain units**, which may not import a host module:

| Importer | Edge to | Disposition |
| --- | --- | --- |
| `brain/session-lifecycle.ts` | `project-history/git/reader.ts` | 3: when its owner receives the reader from the caller. The board and the migration receive theirs already |
| `brain/gitignore-guard.ts` | `install/managed-block.ts` | 3: when its owner is declared |

The edges of the doctor to install, maintenance and project history end with `upkeep-and-diagnostics-doors`. If install is declared before that, the one edge from the lessons check is recorded until then, and the new entry file `src/mcp/diagnostic-host.ts` takes the three names of the rules block from the group `rulesBlock` of `openInstall`: a new import of the inner file would be a finding of D1.

## Decision 8. Declaration and records

- Each `module.json` has layer `host`, tier 1, the measured `allow`, and one entry in `exceptions` per remaining `exception` line, in the forms of M1. The order is install, serving; then runtime, project history, pages, maintenance.
- `core/pages` moves before `core/maintenance` in both forms of the catalogue and loses `core/maintenance` from its intended dependencies. Without the move maintenance has `later` lines and cannot be declared.
- While the runtime is undeclared, install and serving list its files as exceptions with the condition that its door is used. The second pull request removes every one of them, as M2 asks, together with that of the sessions module.
- `src/core/config.ts` and `src/core/doctor.ts` stay unclaimed: more than 300 files import the first (M). Modules list them as exceptions, as today.
- **Host files of the neighbours are claimed by the declaration, because they lie in the unit:** `runtime/custom-task-host.ts` and `install/init-store.ts` of `upkeep-and-diagnostics-doors`, `runtime/pulse-command.ts` of `pulse-board-door`, and in maintenance `board-store.ts` and `board-dream-work.ts` of `task-board-door` and `view-pass-steps.ts` of `human-view-door`. That change also adds the function `derivedStoreGitState` to the existing `project-history/git/reader.ts`, before the second pull request. The record of the doctor's host reads was planned as an entry file; it lies in `serving/diagnostic-host.ts`, so serving claims it, and it takes maintenance, the runtime, the project history and install through their doors.
- **An exception for a file that a neighbour still owns** takes the form the gate checks. For a file of `core/pulse` in serving that is `core/pulse claims this file and the import uses its door`, and the like for the others.
- **Inventory.** `docs/module-store-remainder.md` has ten rows owned by `core/runtime`. Five end with its declaration: `brain/sync-lockfile.ts`, `reliability/command-bridge.ts`, `store/gc-hint.ts`, `store/holder-liveness.ts` and `store/process-lock.ts`. No file moves here, so each stays where it is, with the predicate of the change that will move it. The five rows that end when symbols are gone stay as they are.
- A contract page for each declared module under `docs/modules/core/`, at most 80 lines each, with the promises below and the process state of Context.
- The level is the one the report prints. Unmet conditions are stated in the pull request.

| Module | Promises |
| --- | --- |
| Runtime | a program gets its arguments unchanged and no shell; its deadline ends all it started; a program that cannot start is reported as not started; inside a connection the folder and environment are that connection's; an unpublished limit of a host is unknown, not unlimited |
| Maintenance | bringing a vault current neither fails nor waits for a step; a repeated failure doubles the cooldown and an explicit upgrade clears it; at most one upgrade worker per vault; an upgrade keeps values, order and comments; it writes nothing over a malformed file, into a frozen vault or under a held gate; vaults do not affect each other |
| Project history | a read changes nothing in the repository; an unsafe commit id is refused before git starts; no history and an empty one differ; a record is stored once; text of the operator in an architecture note survives; a frozen vault gets nothing; vaults do not affect each other |
| Install | a second apply leaves every file of the host as it was, and the record of installs in the vault may take its time; what the user wrote is kept; a malformed JSON configuration is refused untouched, and a TOML or YAML one is kept and given back; text outside the managed block is kept; a check writes nothing; a frozen vault stops an install before its first host write; a plan shows no secret |
| Pages | the promises of `board-html-page`, `board-show` and `pulse-page` that its files hold: private to the owner, private partition required, one publisher at a time, no request answered without the token |
| Serving | a transport without its operations refuses; the door loads no transport; an unknown profile is refused; a foreign host on a loopback bind and an open bind without a credential are refused; an unreadable token map is never read as an empty one |

## Decision 9. Tests

- Per module `tests/contract/<name>-door.test.ts` pins names, groups, closure and the recorded edges of shipped importers with their dispositions, and `tests/contract/<name>-promises.test.ts` has one part per promise, through the door. The first pull request differs in two points. The door tests of install and serving do not list the recorded edges: those stand in `boundaries/baseline/`, where the gate refuses a new one, and their dispositions in Decision 7. There is no promise test of serving, and that of install names the tests that hold the remaining promises; the contract page of each module names the test of every promise.
- A table in `tests/cli/install-verb.test.ts`, which starts the command line already, pins the routes of Decision 6, `host-two-vaults.test.ts` holds G7 and G8, `openclaw-reach.test.ts` G9, and `host-missing-operation.test.ts` G4 as a table of every operation of Decision 4 at every entry.
- G1, G2, G3, G5 and G6 are held by the tests of the correction. `tests/core/runtime/garbage-and-quote-modes.test.ts` holds G10.
- Existing tests keep every assertion and change imports or pass an operation. The censuses move with the code they count.
- The tests of services run for the Linux, macOS and Windows forms as today.
- Every guard and promise has one recorded disabled-behaviour run. The runs of G1, G2 and G3 are the correction's.

## Risks

- **A host configuration is the user's file.** A change of its bytes is a fault even when the program still starts. The comparison of installs before and after covers every adapter, with a second apply and an uninstall.
- **The projection of loads is static.** Only traces decide, and nine routes have no slack.
- **Two changes remove the same forwarders.** The second to merge finds them gone; its task then only checks.
- **The second pull request waits for six changes.** Its preparation that shares no file is coded beside the first.

## Open questions

None. The one question, whether maintenance fits, is answered by the measurement of task 7.3: it does, and the module is declared.
