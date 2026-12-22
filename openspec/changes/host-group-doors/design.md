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
| Every domain door merges first | `search-door` for the first pull request, five named changes for the second | a declaration may list a file of an undeclared unit as an exception; only edges that a neighbour still adds force an order |
| One pull request, six declarations in catalogue order | two | the runtime still gains files and importers from open changes, while no open change adds an edge to an inner file of install, pages or serving (M) |
| Six static doors | one static door over light files (runtime), one static file with a loader (pages), three light doors, and the serving door as it is | a static door loads its whole unit at every caller of one name |
| A runtime file with a loader for each host file of the earlier doors | none | entry code imports those files by recorded edges, and no declared module needs them |
| The host files `conflict-resolver-host.ts` and `host-pressure-io.ts` are claimed | they will not exist | `upkeep-and-diagnostics-doors` found them unnecessary |
| The installation checks of the doctor move into install | they stay in the doctor and import no host file | decided in `upkeep-and-diagnostics-doors`; no edge of theirs is left to redirect |
| Pages are declared only when the board, the pulse board and the view import none of their files | true already | merged earlier |
| `core/pages` stands after maintenance | it moves before `core/maintenance` | maintenance builds the page operations and imports three page files; no page file imports maintenance (M) |
| Added loads are bounded per load point | none is added | no route may load more than its base; Decision 6 shows the room |
| `install/semver.ts` serves importers | only two tests import it | the version functions are in the `core/text` door |

The agreed intent stays: host modules of tier 1 in place, no source file moved, no shim, the serving door kept with every name, every installer write unchanged, the reach of OpenClaw guarded, and every guard shown to fail when it is removed.

## Decision 1. Two pull requests

| Pull request | Work | Acceptance | A violation that must fail |
| --- | --- | --- | --- |
| 1 | safety tests | every G row of Decision 2 marked 1 has a passing test | the guard of the row removed |
| 1 | names, operations, refusals | no `inner` line for install, pages, serving | one operation left out at one entry |
| 1 | pages, install, serving declared | the gate accepts three more modules | a value exported beside the pinned names of a door |
| 1, 2 | loads | the limits of Decision 6 | `web-port.ts` imported again by the uninstall command |
| 2 | runtime, project history, maintenance declared; the runtime door taken | the gate accepts six; no `inner`, `later` or `shim` line for any | a new importer of `runtime/platform-dirs.ts` outside the module |
| 2 | inventory rows | the inventory test passes with no expired row | one row left with the predicate of the runtime |

**Why not one.** `dream-door` adds 14 import edges to inner runtime files, `pulse-board-door` a runtime file with its importer, and `task-board-door` and `upkeep-and-diagnostics-doors` further host files. Once the runtime is declared, each such edge is a new finding of D1. One pull request would hold back the three modules that are free today until the last neighbour merges.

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
| A foreign `Host` is refused, and a bind beyond loopback without a credential does not start | `tests/mcp/http-transport.test.ts`, `tests/mcp/http-token-auth.test.ts` |
| The shared process does not inherit the identity of one session | `tests/core/pulse/watch-spawn-env.test.ts` |
| A program started with a secret gets a minimal environment | `tests/core/brain/secrets/exec.test.ts` |
| A program is ended with everything it started | `tests/core/process/run-program.test.ts` |
| A token map copied by a migration stays private | `tests/core/store-migration/device-config.test.ts` |
| An unreadable configuration is reported and does not throw | `tests/mcp/config-read-failure-tools.test.ts` |
| An unknown tool profile is refused at the start (R) | `tests/mcp/profiles.test.ts` |
| A malformed JSON configuration of a host is left untouched (seen by a probe) | `tests/core/install/json-merge.test.ts` |

**Repaired by the correction `host-file-and-history-guards`.** Both were reproduced on scratch data.

- F1. `atomicWriteFileSync` replaces a file through a temporary one of mode 0644, and the installers pass no mode. A host configuration of mode 0600 therefore becomes 0644 when Open Second Brain is installed, and stays so after it is removed. Seen for `cursor`, `gemini-cli`, `opencode`, `grok` and `aider`, whose files may hold keys of other servers. The same write replaces a symbolic link by a file, so a configuration kept elsewhere stops following it. A write into a file that exists keeps its mode and goes through the link. The managed-file upgrade shares the cause and gets the same rule.
- F2. `ingestGitHistory` applies its bound to an incremental read as well. Git returns the newest commits, the watermark moves to the last one, and the older ones between are never read again. With a bound of 3 and 8 new commits, 3 were stored, a second run without a bound stored none, and no warning was given. An incremental read takes the whole range, and the watermark never passes a commit that was not stored.

Neither pull request waits for the correction. Its tests, G5 and G6, are written with it.

**Without a test today; written first here.** "Survived" means that the guard was removed and the test files that call the function still passed (M).

| Row | Pull request | Property | Today |
| --- | --- | --- | --- |
| G1 | 1 | `brain init` writes nothing into a vault whose migration gate is held | survived, 60 test files |
| G2 | 2 | An explicit upgrade of a frozen vault writes nothing and takes no snapshot | holds (M); the guard survived, 16 files; a second guard may stand behind it |
| G3 | 2 | Reading a git history into a frozen vault writes nothing, on a switched and an unswitched machine | holds (M); each of two guards survived alone, 13 files |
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

**Direct replacements.** `pages/pulse/web-board.ts` takes `scopedRuleKey` from the `core/text` door; `serving/shared/launch.ts` takes the type `HarnessId` from the rules door; `install/friction.ts` takes `BrainConfigError` from the `core/paths` door; `install/doctor-readiness.ts` opens the groups `config` and `diagnostics` of `openDecisionModel` inside its asynchronous probes; `maintenance/upgrade.ts` takes the time functions from the owner of the shim. The constant `PULSE_WEB_PORT` goes to `pages/pulse/web-settings.ts`.

## Decision 4. Operations from the caller

| Operation | Consumer | Filled from | Reason |
| --- | --- | --- | --- |
| `loadInstallBlockSafe`, a member of `InstallEnv` | `install/settings.ts` | the policy group `settingReads`, opened by the caller of `buildInstallEnv` | the reader is synchronous and opening a door is not |
| `keyPath`, `listSecrets`, `storeLockedForThisProcess` | `install/ownership-measure.ts` | the secrets door, opened by the caller only when a configured key is a reference to the store | the door loads the whole custody |
| `tokenMapReadPath`, `hasAnyAgentTokenAt`, `resolveAgentForTokenAt` | `serving/token-source.ts` | the secrets door, opened by `src/cli/dispatch.ts` in the branches that need the token map | the same |
| `loadBrainConfig` | `maintenance/upgrade.ts` | `settingReads`, opened by the upgrade command, the migration worker and the callers of `ensureVaultCurrent` | the plan is synchronous |
| `readSettingsInStore`, `readBrainSettingsFromStore` | `runtime/quote-check-modes.ts` | `settingReads`, opened by the two hooks | the same |
| the two paths of the token map | `runtime/device-config.ts` | the run of the store migration | the runtime needs two paths and no custody |

- `settingReads` gains `loadInstallBlockSafe` and `loadBrainConfig`. Both lie in `brain/policy/load.ts`, which the group loads already.
- `o2b aider` builds an install environment and asks for no setting (R), so it passes no reader. A setting asked for without one is refused by name.
- A value is read at the moment it is read today. `ownership-measure.ts` still reports a locked store as locked.

**The store created by `brain init` is not settled.** `install/init.ts` imports `upkeep/init-store.ts`, and `upkeep-and-diagnostics-doors` keeps that as a recorded edge. The conventions do not allow it once both units are declared: under D1 a declared module keeps no edge of its own to an inner file of another, and under M2 the exception ends when upkeep is declared. Passing the operation in would touch the 417 test files that call `bootstrapBrain` (M). "Open questions" has the recommended answer.

## Decision 5. Refusals

1. An entry point checks every operation its run needs before the first read, write, start or early return, with `requireOperationFacts`. It raises `MissingOperationError`. Serving checks when the transport starts, not at the first request.
2. A catch that would turn the error into another answer rethrows it first.
3. A hook or a worker whose own block is best effort names the member on standard error and keeps its exit code.

| Place | What a missing operation looks like without the rule |
| --- | --- |
| `serving/http.ts`: both catches around the token map | an unreadable token store: every valid token is refused |
| `install/doctor-readiness.ts`: the plan and the check of an adapter, the payload | a failed probe that blames the adapter |
| `install/ownership-measure.ts`: the catches of the two keys | "could not be read" |
| `maintenance/upgrade.ts`: the plan of one file | an error of the user's configuration |
| `maintenance/ensure-current.ts`: the steps for the upgrade, the migration and the owner of the dream | one more line in the list of errors; the step for the index rethrows already |
| `maintenance/self-heal-upgrade.ts`: the failure record | a cooldown for a fault that no wait repairs |
| `maintenance/pulse-operations.ts`: the loader of the board page | a page step that fails later |
| `src/cli/dispatch.ts`, `src/cli/mcp-shared.ts`: the silent catch around the refresh of the vault | nothing at all |

`ensureVaultCurrent` never throws for a step that fails. It checks its operations before its first step, as it checks those of the search today (M), and a missing one stays its only rejection. The remaining catch blocks guard file, lock, network and parse errors (R). Tasks 0.3 and 8.2 read all 305 again on their merged bases.

## Decision 6. Loads

Total files at each route. The last two columns are projections.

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
- **What arrives.** The policy door brings four files where it is not loaded yet: `index.ts`, `open.ts`, `protect-targets.ts` and `safeguard.ts`. The door of the decision model brings two, at the readiness probes. The secrets door brings three over MCP and up to seven at the ownership statement, only when a key is a reference. The runtime door brings one file wherever one of its importers is loaded; two at the session capture and three at the view render, which do not load `host-facts.ts` and, in the second case, `short-name.ts` today. The pages door is one more file where maintenance loads the page operations.
- **Routes without slack after the second pull request:** `o2b bootstrap`, `brain upgrade`, `brain pulse --json`, and the hooks active inject, quote check, session capture, view render, pulse reply and session end. Their room is named:
  - bootstrap: `brain/secrets/token-store.ts` takes the agent name check from the `core/paths` door, so `agent-identity.ts` leaves;
  - quote check: four files arrive with the policy door; the two forwarders leave, and so do `brain/session-scope.ts` and `brain/time.ts`, whose names the hook and its library take from their owners;
  - upgrade and view render: `commitments/pledges.ts`, `claims/tensions.ts` and `search/schema.ts` take the names of `graph/visibility.ts`, `graph/privacy-markers.ts` and `agent-identity.ts` from the `core/paths` door, and `pulse/identity.ts` takes the repository root from the `core/fs` door.
- **An ownership statement with a key kept in the store** loads the secrets door and has no measured base. Task 0.2 measures it, and the statement may load no more than then.
- **Not traced:** serving over HTTP, the shared server and its clients, the watch service, the upgrade and migration workers, a bootstrap that mints a token, an uninstall that removes something. Tasks 0.2 and 8.1 trace them on scratch homes.

If a trace exceeds its base, an importer outside the declared modules keeps its recorded edge, or room is found first. A pin is never raised.

## Decision 7. Doors

**Runtime: `index.ts`, static**, with the names that declared modules use from `connection-context.ts`, `host-facts.ts`, `platform-dirs.ts`, `process-alive.ts`, `process-identity.ts` and `owner-acl.ts`. All but one route that loads an importer loads at least five of the six already (M), so one file is cheaper than an opener. `run-program.ts`, `collect-garbage.ts`, `quote-check-modes.ts`, `vault-path-field.ts`, `device-config.ts`, `permission-warnings.ts`, `secret-invocation.ts`, `markdown-neutralize-mode.ts` and the host files of the neighbours stay behind recorded edges of entry code and of undeclared units.

**Pages: `index.ts` and `load-pages.ts`.** The first exports `pulsePageHost` from `pulse/watch-state.ts` and, from the second, `boardHtmlPath`, `BOARD_HTML_REFRESH_MIN_MS` and `openPages` with the groups `boardPage`, `watch`, `unit`, `webSettings` and `opener`. Maintenance needs the first three in a synchronous record, which is why the door is not light. Loading it loads no server and no renderer.

**Install, maintenance and project history: light doors** `openInstall`, `openMaintenance` and `openProjectHistory`, each an `index.ts` with types and an `open.ts` with literal dynamic imports.

| Door | Groups |
| --- | --- |
| `openInstall` | `environment`, `adapters`, `instructions`, `rulesBlock`, `versions`, `launchers`, `update`, `brain`, `ownership`, `readiness`, `selftest`, `friction` |
| `openMaintenance` | `pulse`, `current`, `programs`, `upgrade`, `upgradeState`, `reindex`, `dependencies` |
| `openProjectHistory` | `repository`, `history`, `architecture`, `noteHistory`, `codegraph` |

The door tests pin the members of each group. A name that only tests import gets no place.

**Serving** keeps its door, its names and its laziness. In the first pull request `shared/watch-module.ts` loads the pages door where it loads page files today; in the second it opens the maintenance door for the page operations.

**OpenClaw.** Its entry reaches `src/core/doctor.ts` and through it five files of install, three of project history and four of the runtime (M). The runtime door would bring `process-identity.ts`, which starts programs. So `install/launcher-check.ts`, `launcher-entry-state.ts` and `launcher-layout.ts` take the pure functions from the `core/paths` door, and the environment as a required value of type `PlatformDirsEnv` from their callers. `src/core/doctor.ts` is unclaimed and keeps its recorded edges.

**Importers that move:** serving and maintenance as above; the sessions module, whose imports of `host-facts.ts` become imports of the runtime door; `src/mcp/brain/synthesis-tools.ts` and `src/mcp/brain/knowledge-truth-tools.ts` to project history. Other commands and hooks keep recorded edges with disposition 5: a light door needs two files, and their routes have room for one or none.

**Recorded edges from domain units**, which may not import a host module:

| Importer | Edge to | Disposition |
| --- | --- | --- |
| `board/project-resolver.ts`, `brain/session-lifecycle.ts` | `project-history/git/reader.ts` | 3: when their owners receive the reader from the caller |
| `store-migration/lane-map.ts` | `project-history/git/store.ts` | 3: when `core/store-migration` is declared with its host operations |
| `brain/gitignore-guard.ts` | `install/managed-block.ts` | 3: when its owner is declared |

The edges of the doctor to install, maintenance and project history end with `upkeep-and-diagnostics-doors`. If install is declared before that, the one edge from the lessons check is recorded until then.

## Decision 8. Declaration and records

- Each `module.json` has layer `host`, tier 1, the measured `allow`, and one entry in `exceptions` per remaining `exception` line, in the forms of M1. The order is pages, install, serving; then runtime, maintenance, project history.
- `core/pages` moves before `core/maintenance` in both forms of the catalogue and loses `core/maintenance` from its intended dependencies. Without the move maintenance has `later` lines and cannot be declared.
- While the runtime is undeclared, install, pages and serving list its files as exceptions with the condition that its door is used. The second pull request removes every one of them, as M2 asks, together with that of the sessions module.
- `src/core/config.ts` and `src/core/doctor.ts` stay unclaimed: more than 300 files import the first (M). Modules list them as exceptions, as today.
- **Host files of the neighbours are claimed by the declaration, because they lie in the unit:** `runtime/custom-task-host.ts` and `runtime/diagnostic-host.ts` of `upkeep-and-diagnostics-doors`, `runtime/pulse-command.ts` of `pulse-board-door` and `runtime/board-store.ts` of `task-board-door`. The three git questions of the doctor are added to `project-history/git/reader.ts`, which exists and holds the reading of commits and tags; none of its functions is replaced.
- **A limit for `diagnostic-host.ts`.** It is planned as one record of reads that include the session logs, the upgrade lock and the index of the project history. Sessions, maintenance and project history stand after the runtime in the catalogue. A runtime file that imports them gives `later` lines, and then the runtime cannot be declared. The runtime is declared only when no such line is printed.
- **Inventory.** `docs/module-store-remainder.md` has ten rows owned by `core/runtime`. Five end with its declaration: `brain/sync-lockfile.ts`, `reliability/command-bridge.ts`, `store/gc-hint.ts`, `store/holder-liveness.ts` and `store/process-lock.ts`. No file moves here, so each stays where it is, with the predicate of the change that will move it. The five rows that end when symbols are gone stay as they are.
- Six contract pages under `docs/modules/core/`, at most 80 lines each, with the promises below and the process state of Context.
- The level is the one the report prints. Unmet conditions are stated in the pull request.

| Module | Promises |
| --- | --- |
| Runtime | a program gets its arguments unchanged and no shell; its deadline ends all it started; a program that cannot start is reported as not started; inside a connection the folder and environment are that connection's; an unpublished limit of a host is unknown, not unlimited |
| Maintenance | bringing a vault current neither fails nor waits for a step; a repeated failure doubles the cooldown and an explicit upgrade clears it; at most one upgrade worker per vault; an upgrade keeps values, order and comments; it writes nothing over a malformed file, into a frozen vault or under a held gate; vaults do not affect each other |
| Project history | a read changes nothing in the repository; an unsafe commit id is refused before git starts; no history and an empty one differ; a record is stored once; text of the operator in an architecture note survives; a frozen vault gets nothing; vaults do not affect each other |
| Install | a second apply changes nothing; what the user wrote is kept; a malformed configuration is refused untouched; text outside the managed block is kept; a check writes nothing; a frozen vault stops an install before its first host write; a plan shows no secret |
| Pages | the promises of `board-html-page`, `board-show` and `pulse-page` that its files hold: private to the owner, private partition required, one publisher at a time, no request answered without the token |
| Serving | a transport without its operations refuses; the door loads no transport; an unknown profile is refused; a foreign host and an open bind without a credential are refused; a missing token reader is never read as an unreadable or empty map |

## Decision 9. Tests

- Per module `tests/contract/<name>-door.test.ts` pins names, groups, closure and the recorded edges of shipped importers with their dispositions, and `tests/contract/<name>-promises.test.ts` has one part per promise, through the door.
- `tests/contract/host-loads.test.ts` pins the routes of Decision 6, `host-two-vaults.test.ts` holds G7 and G8, `openclaw-reach.test.ts` G9, and `host-missing-operation.test.ts` G4 as a table of every operation of Decision 4 at every entry.
- `tests/core/install/init-gate.test.ts` holds G1, `tests/core/maintenance/upgrade-frozen.test.ts` G2, `tests/core/brain/git/ingest-frozen.test.ts` G3, `tests/core/runtime/garbage-and-quote-modes.test.ts` G10.
- Existing tests keep every assertion and change imports or pass an operation. The censuses move with the code they count.
- The tests of services run for the Linux, macOS and Windows forms as today.
- Every guard and promise has one recorded disabled-behaviour run. For G2 and G3 the run removes both guards, since one alone proves nothing.

## Risks

- **A host configuration is the user's file.** A change of its bytes is a fault even when the program still starts. The comparison of installs before and after covers every adapter, with a second apply and an uninstall.
- **The projection of loads is static.** Only traces decide, and nine routes have no slack.
- **Two changes remove the same forwarders.** The second to merge finds them gone; its task then only checks.
- **The second pull request waits for five changes.** Its preparation that shares no file is coded beside the first.

## Open questions

1. **Who owns `upkeep/init-store.ts`.** Decision 4 shows that install and upkeep cannot both be declared while install imports it. Storage cannot take it, because it imports the owner of the dream and the writer of the view (M). The recommended answer is `core/install`: the file is the creation of a new brain, a host module may import both, and its other two importers are entry code, which keep recorded edges. One relocation of one file before the second of the two declarations settles it. If `upkeep-and-diagnostics-doors` merges first, the declaration of install waits for this, and pages and serving do not.
2. **Where the reads of `diagnostic-host.ts` are put together.** Decision 8 gives the limit. The answer belongs to `upkeep-and-diagnostics-doors` and is needed before the runtime is declared.
