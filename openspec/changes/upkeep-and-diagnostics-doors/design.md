# Design

## Context

`src/core/upkeep/` holds memory hygiene, the maintenance lane, storage measurement, the recovery of failed deliveries, the payload collection, page lint and the creation of a store. `src/core/brain/doctor/` holds the checks of a brain, their report and the approved repairs. The catalogue gives both layer `domain` and tier 1, upkeep before diagnostics.

M is a measurement, P a projection from the import graph. Loads were traced in a fresh process per route. The figures of this table were taken again on the merged base, with the search module and both corrections in it.

| Fact | Upkeep | Doctor |
| --- | --- | --- |
| Files | 55 | 74 |
| Files above 700 lines | 5: `page-lint.ts`, `dead-letter-recovery.ts`, `payload-inventory.ts`, `relink-anchors-task.ts`, `lane.ts` | 3: `run.ts`, `repair.ts`, `exits.ts` |
| Inner files of declared modules it imports | 45 | 64 |
| Host files it imports | 2: `src/core/config.ts` (from `init-store.ts`, `maintenance/custom-tasks.ts`, `maintenance/reindex-task.ts`), `src/core/runtime/platform-dirs.ts` | 9 (Decision 4) |
| `exception` lines | 105 | 147 |
| Declared modules it depends on (`allow` lines) | 11 | 12 |
| Later modules | 0 | 0 |
| Validated shims it imports | 1, `src/core/brain/time.ts` | the same |
| Carried baseline entries | 77: C2 and C3 of `custom-tasks.ts`, 3 of R4, the rest D1 | 113: C2 of `dream-queue-check.ts` and `rerank-health-check.ts`, C3 of `git-tracked-state-check.ts`, 4 of R4, the rest D1 |
| Edges from outside, those of shipped files | 307, 96 | 273, 18 |
| Changing module state | the exit hook and the list of running process groups in `custom-tasks.ts` | none |
| `require` | none | none |
| Catch blocks (lines with the word) | 103 | 107 |
| Cycles | none of its own; it lies in the large cycle of flat roots | none |

All rows are measured. One file of the doctor row lies outside its root: `src/core/brain/health/edit-history.ts`, a forwarding file to `src/core/rules/lifecycle/edit-history.ts`.

```sh
bun run boundaries:measure -- --module core/upkeep > "$T/upkeep.txt"
bun run boundaries:measure -- --module core/brain/doctor > "$T/doctor.txt"
grep -E '^(inner|host|later|shim|planned|carried|exception|allow)' "$T/upkeep.txt" "$T/doctor.txt"
grep '^incoming' "$T/upkeep.txt" "$T/doctor.txt" | grep -v ' tests/'
grep -rnE 'process\.|homedir\(|child_process|require\(' src/core/upkeep src/core/brain/doctor
grep -rnw catch src/core/upkeep src/core/brain/doctor
bun run boundaries:cycles
```

**What no longer holds in the agreed version of this change.**

| Agreed earlier | Now | Why |
| --- | --- | --- |
| Eleven earlier changes are preconditions, the doors of topics, the boards, the view and the dream among them | `search-door` and one correction | the relocations and kernel doors are merged, and a declaration may carry an exception for a unit that is not declared yet |
| Static doors that name about 100 values | `openUpkeep` and `openDoctor` with groups | a static door loads the whole unit at every caller of one name; the light door is the accepted pattern |
| One pull request for both modules | two | the ports into five modules with light doors are new work; together the files are too many for one careful reading (Decision 1) |
| The six installation and machine checks move to `core/install`, as Hypothesis 15 of the catalogue says | they stay in the doctor and get their host reads through a port | with the port they import no host file, so nothing is left that makes them host code. A move would make the doctor depend on a later module or on a registration nobody else needs |
| A pass that is given no installation checks runs without them | it runs the list of the module, as today (M), and the host reads those checks need are required | leaving checks out would change findings; the default is harmless once the checks import no host file |
| The host file `host-pressure-io.ts` | not needed | `host-pressure.ts` reads files and the platform, which neither C2 nor C3 forbids, and has injectable sources already (M) |
| The host file `conflict-resolver-host.ts` | the caller passes `runJsonCommandBridge` itself as one member | `src/core/reliability/command-bridge.ts` exists and is the host file; a second one would add a file and no rule |
| The ISO time parser has to move to the text kernel first | done; `src/core/brain/doctor/health/iso-time.ts` only delegates and is removed here | merged earlier |
| Accepted loads are listed in advance | none is accepted | no route may load more than its base; Decision 6 shows where the room comes from |
| `withholdsPrivate` moves to `src/core/graph/transport-reach.ts` | it stays in the doctor | that file only forwards to the `core/paths` door now, and the function takes the context of a store-side check, which is the doctor's own |

The agreed intent stays: upkeep before diagnostics; hygiene and maintenance are one module; no move of the units, one file of upkeep excepted (Decision 3); host inputs by subject and never by a global default; repairs change only what their plan names; and each guard shown to fail when it is removed.

**Preconditions.** `search-door`, which brings `MissingOperationError` and `requireOperationFacts`, and the correction of Decision 2.

## Decision 1. Two pull requests, after one correction

| Pull request | Work | Acceptance | A violation that must fail |
| --- | --- | --- | --- |
| 1, upkeep | tests of the rows of upkeep in Decision 2 | each passes | the guard of the row removed |
| 1 | shared names, forwarders, index location | equal values; `brain help` loads fewer files | a name declared twice |
| 1 | ports and refusals of upkeep | no `inner`, `host` or C2 and C3 line of `core/upkeep` | one member left out at one entry |
| 1 | door, declaration, importers | the gate accepts it; the door closure is two files; the limits of Decision 6 | a value exported by the door |
| 2, diagnostics | the same four for `core/brain/doctor` | the same | the same |

One pull request would touch both units, 53 importers in shipped code, three of them for types only, and the tests of five openers. The cut lies where the dependency lies: the doctor imports upkeep and nothing of upkeep imports the doctor (M). The ports of the doctor can still be written beside pull request 1, because they need only its slices B, C and E and the correction.

The correction is separate because it changes what is deleted and rewritten, while this change must be able to state that no result changes.

**`host-group-doors`** follows. It claims `src/core/runtime/custom-task-host.ts` with the runtime, the store creation with install and the git reader with the project history. `src/core/serving/diagnostic-host.ts` belongs to serving, which that change does not declare. If install is declared before the store creation has moved, install waits for that slice.

**No neighbour is waited for.** Imports of topics, the boards, the view and the dream are `exception` lines. The store migration is declared beside this change, so the doctor names its door in `allow`. Whichever change declares second turns the entry into an import of the door.

| Step of `docs/module-graduation.md` | Decided in |
| --- | --- |
| 1 measure | Context, task 0.2 |
| 2 level | Decision 8 |
| 3 dependencies | Decisions 3, 4 and 8 |
| 4 context, host inputs, state | Decisions 4 and 5 |
| 5 door and own imports | Decisions 3, 4 and 7 |
| 6 declaration | Decision 8 |
| 7 handlers and importers | Decision 7 |
| 8 contract page and tests | Decisions 8 and 9 |
| 9 tier 2 evidence | not needed, tier 1 |
| 10 records and loads | Decisions 6 and 8 |

## Decision 2. Data safety

**Held today.** Each guard was removed in a disposable copy and a test of the named file failed (M). Paths are under `tests/core/brain/` unless they begin with `tests/`.

| Property | Held by |
| --- | --- |
| An action on a private member below local reach is refused with one fixed answer and writes nothing | `tests/mcp/lane-reach-residuals-hygiene.test.ts` |
| A finding the reach withholds answers exactly as an id nobody issued | `tests/mcp/agent-scope-matrix.test.ts` |
| A hygiene apply without a policy member is refused by name, and one on a vault with another identity is refused | `notes/rules-operations-required.test.ts`, `applier-capability.test.ts` |
| One holder per lane lease; force passes the time window and the capacity gate, not the lease | `maintenance/maintenance.test.ts` |
| A release the migration gate refuses does not throw, and the lease expires | `maintenance/lease-gate.test.ts` |
| A measured load or a full disk stops the lane, and the journal says so | `maintenance-capacity-gate.test.ts`, `maintenance/maintenance.test.ts` |
| A custom command gets no variable that is named like a credential, and its error text is redacted | `maintenance/custom-tasks.test.ts` |
| A payload inside the grace period stays | `payload-registry.test.ts` |
| A delivery that arrived under its topic is not written again | `dead-letter-recovery.test.ts` |
| A signal a remote reader can list never gets the id of a private entity | `maintenance/relink-anchors.test.ts` |
| A repair writes only what the approved preview named | `tests/core/brain.diagnostics.test.ts` |
| A private rule stays private when its evidence is pruned | `store-only/doctor-repair-store-only.test.ts` |
| Below local reach no finding or count tells of the private partition, lost or held | `doctor-store.test.ts` |
| Withheld pages take no place in a list with a limit | `tests/mcp/doctor-counts-reach.test.ts` |
| A repair of evidence leaves a rule alone while a shard this machine has read is gone | `store-only/doctor-repair-store-only.test.ts` |
| A missing operation leaves the doctor's loop over its checks by name | `tests/contract/search-refusals.test.ts` |

Rows proved by a run with the guard removed (`evidence.md`): a removal takes a recovery point first, and a payload named inside another payload counts as referenced (`payload-registry.test.ts`, the second with a test of its own, since none noticed the missing guard); a custom command without its switch does not run (`maintenance/custom-tasks.test.ts`).

**Repaired by the correction `upkeep-data-guards`.** Each was reproduced on temporary brains. It is a change of its own; where its merged code says more than this table, the code is the base of this change.

| Id | What happens | What holds after it |
| --- | --- | --- |
| F1 | `runHealEnrichment` reads a page of the user with `parseFrontmatter` and writes it back with `writeFrontmatterAtomic`. YAML comments and nested values are dropped, a list of maps becomes a list of strings, and a block text becomes the string of its marker. The page lies outside `Brain/` | The step changes only the title line it adds and the body text it links. Every other byte stays. A page that cannot be edited without a loss, or that changed since it was read, is left alone and named in the result. The evidence repair and the stamp repair of the doctor edit pages by the same rule |
| F2 | `payload gc --apply` removes a payload whose only reference is in a page or a folder that cannot be read; the scan passes over both in silence | A scan that could not read something names the place, calls no payload unused, removes nothing and exits 1; the list names it too. The doctor reports it under a code of its own and reports no unused payload. **Below local reach that finding keeps its code and names no path, no reason and no number of places**, and a reference in the private partition or in the state of the machine is neither counted nor named |
| F3 | On a machine that keeps its memory in the store, references are searched in the vault folder only. Every payload older than ten minutes counts as unused, `brain doctor` recommends the collection, and it removes them all. `brain rollback` refuses on such a machine, so the recovery point cannot be used | References in the records and lane pages of every partition held here count too. A held partition that cannot be read whole makes the scan incomplete, as in F2 |
| F4 | On a frozen vault `lint --consolidate --apply` and `payload gc --apply` refuse with a stack trace. Nothing is lost | Both print the refusal line of the other writers, with their exit code |

**Without a test today; written first here.** "Survived" means that the guard was removed and every test file that names the function still passed (M). Whether a second guard stands behind it was not determined; the task finds out and tests the property, not the line.

| Row | Property | Today |
| --- | --- | --- |
| G1 | The lease of the lane is refused while a store is migrated | only its release is tested |
| G2 | A payload that gains a reference between the plan and the lock is kept | survived |
| G3 | The payload collection and the repair of entity links refuse a vault with another identity | survived, both |
| G4 | The same when the shard is lost between the plan and the write | survived: the check just before the write has no test, the one of the plan has |
| G5 | A repair of evidence leaves a rule alone that changed while the repair was derived | survived |
| G6 | An approved repair below local reach touches no private target, also when its plan was made at local reach | survived: the findings are filtered before the plan |
| G7 | A hardening of permissions follows no symbolic link | survived; the collector skips links too |
| G8 | A new content stamp is written only for a confirmed rule | survived |
| G9 | One configuration decides: with another brain in the environment nothing of it is read or written, except by the search for payload references on a machine whose vaults share one store | not held by the code: `runBrainWatchdog` locates the index by the default configuration, and `applyHygienePlan` and the clusters task take their recovery point by it, although a caller may have given another |
| G10 | Each missing member is refused by name before the first effect | not held: a hygiene detector files it as one error row, and nine other places hide it (Decision 5) |
| G11 | Two vaults in one process do not affect each other, the running commands of both lanes included | not probed |
| G12 | A frozen vault gets no content write from any entry of both units | holds for the entries probed (M); a forced maintenance run still writes its lease database before it is refused, by design of the lock |
| G13 | A whole pass of the doctor and a hygiene scan change no byte of the vault or the store. In the state folder only the bookkeeping of a pass may change: the pointer to the store, the marker of a switched machine and the notes of the shards a scan has read | held for single findings only (`doctor-store-migration.test.ts`) |

What the tests of section 1 found beyond this table:

- **G7 is red in one case.** When a folder that holds a planned entry is replaced by a link to another folder of the same vault before the write, the entry is changed through the link: the check looks at the last part of the path only, and the check of the vault's border lets a target inside the vault pass. The file loses the rights of the group and of others, its content stays. The correction `state-file-safety` repairs it: every part of the path is looked at right before the change. Task 1.4.2 holds it by a test.
- **G13 names the bookkeeping of a pass.** A first pass of the doctor may note in the state folder where the index belongs (`index/store-root`) and that the machine is switched (`store-only.json`); a hygiene scan also notes the shards it has read (`seen-shards-*.json`), as every reader does. The pass of the doctor records no shard as seen. The test names these files and allows no other.
- **G3 and G4 each have a second guard.** The recovery point refuses a vault with another identity, and a fold with a lost shard is never the same read twice. Each test fails when both are removed.

G9 and G10 turn green with Decisions 4 and 5 and are merged only green. A row that turns out red for another reason is a fault: it is added to the correction, not repaired silently here.

## Decision 3. Names that need no port

A name goes to a file its door loads already. No route gains a file.

| Names | Home |
| --- | --- |
| `HYGIENE_DETECTOR_IDS`, `DEFAULT_SCAN_IDS`, `isHygieneDetectorId`; the limits `MAINTENANCE_BUSY_MINUTES`, `MAINTENANCE_BUSY_MINUTES_MAX`, `MAINTENANCE_BUSY_THRESHOLD`, `MAINTENANCE_BUSY_THRESHOLD_MAX`; `MAINTENANCE_JOURNAL_CAP`, `CUSTOM_TASK_MAX`, `DEAD_WEIGHT_MAX_LIMIT`, `LANE_TASKS`; `LINT_CONSOLIDATE_KIND`; the nine codes of `src/core/brain/policy/signals/check-codes.ts` | `src/core/paths/policy-vocabulary.ts`, exported by the `core/paths` door. Help texts, tool schemas and a hook read them while they load |
| the four defaults of the storage block | `src/core/paths/health-defaults.ts`; policy imports them from there |
| `StorageCapacityError`, `STORAGE_ERROR_CODES` | `src/core/paths/policy-errors.ts`; the error table of the tools reads both while it loads |
| `BrainConfigError`, `BRAIN_CONFIG_SUPPORTED_VERSIONS`, `BRAIN_HEALTH_DEFAULTS`, `BRAIN_GUARDRAIL_DEFAULTS`, `resolvePermission`, `readLifecycleState`, `VALID_FROM_KEY`, `VALID_UNTIL_KEY`, `boundaryToMs`, type `OwnerProtection`, the marker, reach and agent scope names | the `core/paths` door; all but `BRAIN_CONFIG_SUPPORTED_VERSIONS` are exported by it today (M) |
| `isoSecond` and the other names of `src/core/brain/time.ts` | the `core/paths` door, whose `isoSecondAt` gives the same text for the instant it is handed, in both units and in eight more files: `src/cli/brain/helpers.ts`, `src/core/brain/manifest.ts`, `src/core/brain/idempotency-ledger.ts`, `src/core/brain/temporal-extract.ts`, and in `src/core/sources/` `distill/distill-source.ts`, `ingest/checkpoint.ts`, `ingest/ingest.ts`, `research/research.ts` |
| `isValidDeviceId`, `isWindowsReservedDeviceId` | the `core/paths` door, which declares them; `src/core/config.ts` only passes them on. They judge a string and are no host value |
| `parseIsoUtc`, `isValidIsoInstant` | the `core/text` door |

`check-codes.ts`, `lint-kinds.ts`, `src/core/upkeep/storage/capacity-error.ts` and `src/core/brain/doctor/health/iso-time.ts` are removed; their importers take the names from the door. The changed inventory of the door gets a delta for `kernel-doors`.

**Where the search index lies is a fact of storage.** `src/core/search/paths.ts` and `src/core/search/brain-store/location.ts` read only store and kernel files and are used by the snapshot, the storage report and the watchdog. Their contents become `src/core/store/index-location.ts`, and the two files are removed. The three constants of the location go with it; the others of `brain-store/constants.ts` stay. The storage report then opens no search door, and search and snapshots carry an exception for a storage file in place of an inner edge. The move has two steps, because two corrections change the snapshot: first `location.ts` with the constants, which leaves no forwarding file and needs no edit of the snapshot, then `paths.ts`. After the first step `brain storage` loads 351 files and `brain watchdog` 350, two fewer than before each, and a search loads as many as before (M). The group `storeRecords` of the search handle keeps its members and takes two of them from the storage file.

**The time shim stays.** 89 source files load it (M). With both units and the eight files above changed, it leaves the commands that have no slack (`brain help`, `storage`, `watchdog`, `dead-letters`, `lint`, `validate`, `page-dedup`, `actions`, `recall-telemetry`) and the hygiene hook. Every other route still loads it through other files, `brain vitals` and `brain clusters` among them, and no saving is counted there.

**Forwarders leave the routes.** The 33 files that load `src/core/brain/policy/errors.ts`, 27 of them in the policy folder by a relative path and `open.ts` by a dynamic import, take the names from the `core/paths` door, and the file is removed. The 14 value importers of `src/core/brain/secrets/owner-protection.ts` do the same; that file stays for the 33 files that take only its type, most of them in units of the neighbours, and no route loads it any more. `src/core/repairs/requirements.ts` and the doctor take the names of `src/core/repairs/requirement-gate.ts` from the storage file it forwards to, and that forwarder is removed. `src/core/brain/policy/vault-scope/index.ts` takes `loadBrainConfig` from `load.ts`, where it is declared, and no longer through `config-exports.ts`. Three files the doctor imports only forward: `src/core/view/board-names.ts` to the board, `src/core/view/target.ts` to the paths door and the configuration, `src/core/view/writer-fold.ts` to the topics. It takes the names from their owners; `human-view-door` removes the three files itself, and whichever merges second drops the edit.

**The forwarding file `src/core/brain/health/edit-history.ts`** has no importer that loads it (M). It is removed with its row in `docs/modules/forwarding-paths.md`, once the open pull request that row names no longer imports it; so the doctor has no file outside its root.

**Two rows of `docs/module-store-remainder.md`** end when the doctor is declared:

- `src/core/reliability/probe.ts` has one importer, `src/core/upkeep/watchdog.ts`, which may not import the later doctor. Its status list, three types and helper go into the watchdog, and the file is removed.
- `src/core/store/state-digest-check.ts` has one importer, `src/core/brain/doctor/store-check.ts`, and imports storage only. Its contents go into the new file `src/core/brain/doctor/state-digest.ts`, and the old one is removed.

**The creation of a store moves to `core/install`.** `src/core/upkeep/init-store.ts` has three importers: `src/core/install/init.ts` and two files of the command line, `src/cli/dispatch.ts` and `src/cli/store-migration-host.ts`. No file of upkeep imports it, and it reads the device, the agent and the vault from the configuration, which a host module may do. A recorded edge from install into upkeep could not stay once both are declared (D1, M2). It cannot go lower, because it claims the roles of the dream and of the view. So it becomes `src/core/install/init-store.ts` by the direct relocation of the repository's own tool, before upkeep is declared, with its text unchanged but for import paths. The change `init-store-home` made this move. The edges of the two entry files then lead to install and are its to record.

## Decision 4. Ports

Each function declares a `Pick` of the port, holding only what its run uses. The port types lie in the two modules and hold no value. There is no common container.

**Operations of other modules.** The groups that exist are too wide: for the doctor they would add 16 files, for a hygiene scan 33 (P). Each handle therefore gets read groups that repeat bindings over files these runs load today.

| Handle | New group | Holds | Taken by |
| --- | --- | --- | --- |
| policy | `upkeepSettings` | `loadBrainConfig`, `loadBrainConfigDetailedAt`, `resolveHealth`, `resolveStorage`, `loadMaintenanceConfigSafe`, `loadStorageConfigSafe`, `readSettingsInStore`, `capOutput`, and what the strict read of the storage block needs | lane, storage, admission, baseline, watchdog |
| policy | `diagnosticSettings` | the readers of the configuration and of the permissions document the checks call | a pass of the doctor |
| policy | `diagnosticSignals` | the codes of the repairs and the next step of a finding | a repair |
| claims | `upkeepReads` | the entity names, index, lexicon and status scope | apply, the lane |
| claims | `upkeepScan` | `computeTruthStateWithConflicts`, `readClaimEvents`, `ENTITY_STATUS_SCOPE`, `entityStatusInScope`, `BRAIN_ENTITY_KIND` | the hygiene scan |
| claims | `diagnosticReads` | the entity index, aliases, label and person checks, schema audit folder, the recorded dead ends | the doctor |
| rules | `upkeepScan` | `memoryFromStore`, `storePagesIn`, `parsePreference`, `parsePreferenceMeta`, `findMergeCandidates`, `readRuleSubjects`, `ruleSummaryOf`, `classifyRetrievalTrust` | the hygiene scan |
| rules | `upkeepRecords` | `memoryFromStore`, `parsePreference`, `storePreferenceRecords` | vitals |
| rules | `upkeepWork` | `mergePreferences` with its member list, `storePreferencePages`, `storePreferenceEntry` | apply |
| rules | `upkeepRecovery` | the capture boundary, durability, the commit of extracted signals, the dead letter lanes | the recovery of a dead letter |
| rules | `diagnosticReads`, `diagnosticWork` | the readers the checks call; the writers a repair and a remediation call | the doctor |
| search | `diagnostics` | the sunset surveys, the chunk and vector counts, `extractEntities`, `readFreshenState`, the endpoint check, the configuration reader, the rerank registry, the exclusion of held chunks, the summary of the recall telemetry | the doctor |

- **The scan has groups of its own because of the hook.** With merge and extraction in the same group the hygiene hook loads 38 files more than its base, with `upkeepScan` and the removals of Decision 3 none (T, Decision 6).
- `upkeepRecords`, `upkeepWork` and `upkeepRecovery` are three groups because each route loads only the files of its own: with the recovery in one group with the merge an apply gains 23 files and a recovery 36 (M).
- **Groups that exist serve where they add no file.** `appendClaimEvent` comes from the claims group `ledger`, `buildAnchorables` from `extraction`, the schema pack of the page lint from `schemaPack`. `brain lint --consolidate` takes the rules group `preferencePages`; page duplicates, the forget plan and the stale dependencies take `pages`; the link repair also takes `signals`.
- **Two policy members have the name of the function that takes its place as an argument**, `readSettingsInStore` and `loadBrainConfigDetailedAt`, because the handle has members of the shorter names that take none. For the same reason the existing groups gain `walkVaultScopePaths`, `setBrainSettingAt` and `unsetBrainSettingAt`, which the dead weight report and the health baseline call.
- The existing groups `advisory`, `verdicts` and `questions` of the decision model serve both units. They are opened only on a run that asks for verdicts.
- The doctor takes three upkeep groups, `payloads`, `storageSizes` and `staleDependencies`, through the same port, since `runDoctor` is synchronous.
- **A pass and a repair have ports of their own.** `DoctorPolicy` holds what a pass reads. `DoctorRepairPolicy` adds `DoctorRepairPort`: the rules group `diagnosticWork` and the policy group `diagnosticSignals`. With one port for both, `brain health`, `brain summary`, a trigger scan and five tools loaded up to five files more than their pins (M). For the same reason `DoctorPolicy` does not include the whole rule policy, whose writers of settings and claims no check calls.
- The thesis functions of `health/thesis.ts` take `ThesisCommitmentPort`, the two readers of the commitment tier, from their caller.
- **Who composes.** The commands compose in `src/cli/brain/helpers.ts`, the tools in `src/mcp/rule-claims-operations.ts`, which hold such functions already, and every command and tool loads them. The hook `hooks/hygiene-digest.ts` composes for itself, after its gates and beside the search operations it composes today: the two `upkeepScan` groups. `src/core/brain/temporal/operator-snapshot.ts` receives the scan and its operations from the three files that build a snapshot (`verbs/status.ts`, `verbs/explorer.ts`, `src/mcp/brain/health-tools.ts`), as it receives the pass of the doctor today. `DoctorPolicy` in `check.ts` stays the one type of what a pass reads and grows; `dream-door` adds its members to the same type.
- **A binding is compared, not trusted.** A test shows that every member is identical to the export of its owner. The policy handle wraps its members, so there the test compares results.
- Members are loaded before the first write, so an installation replaced during a run does not change its code half way.

**Host values.**

| Port | Members | Filled from |
| --- | --- | --- |
| `maintenanceEmbeddings` | `(configPath) => boolean`, read when the reindex task runs; a member of the lane's options for `maintenance/reindex-task.ts` | `resolveMaintenanceEmbeddings` of `src/core/config.ts`, by the maintenance command and tool |
| `customTaskSettings` | the key and the environment variable of the switch of the configured commands, and its reading over the settings of a configuration file; required by `buildLaneTasks` and `resolveCustomTasks` | `src/core/config.ts`, by the maintenance command and tool |
| `resolveVault` | the vault a configuration names, for the scan of references in the store, which the correction adds | `src/core/config.ts`, by the callers of the payload inventory |
| `platformDirsEnv`, `configPath` | values, required | every caller of the watchdog, the storage report, the admission and the lane |
| `customTaskRunner` | `(resolution) => CustomTaskRunner`, with `environment()` and `run(id, { env, signal })`; a required member of `buildLaneTasks`, also when no command is configured | `createCustomTaskRunner` of the new host file `src/core/runtime/custom-task-host.ts` |
| `resolveConflict` | the call of the configured command | `runJsonCommandBridge`, from the hygiene command and tool |
| `snapshotGate` | the gate of the recovery point | the caller, with its configuration path. Today `applyHygienePlan` and the clusters task build it from the default configuration although they were given one |
| `newSnapshotGate` | builds that gate for the clusters task, asked once in each of its runs, so that a later run never removes behind the point of an earlier one | the same |
| `DoctorMigrationPort` | what `migration-check.ts`, `lane-id-check.ts` and `uncertainty-probes.ts` read of the store migration; a part of `DoctorPolicy` | the groups `diagnostics`, `report` and `sizes` of the `core/store-migration` door, by the two composers |
| `DoctorHost` | the 14 members of the next table | one record in the new host file `src/core/serving/diagnostic-host.ts`, loaded through the operation `loadDiagnosticHost` of the `core/serving` door, passed by the callers of `runDoctor` and `applyRepair` |

| Check of the doctor | Members of `DoctorHost` it takes |
| --- | --- |
| `device-state-check.ts` | `readDeviceId` |
| `discipline-check.ts` | `findLegacyDisciplineJobs`, `runDisciplineReport`, `yesterdayWindow` |
| `dream-queue-check.ts`, `rerank-health-check.ts` | `discoverConfig` |
| `git-tracked-state-check.ts` | `derivedStoreGitState` |
| `lessons-block-check.ts` | `readRulesBlock`, `RulesBlockError` |
| `migration-check.ts` | `resolveAutoLegacyRemoval`, `migrationSite` |
| `lane-id-check.ts` | `migrationSite` |
| `permissions-check.ts` | `resolveAgentName`, `permissionWarningSinkFor` |
| `recall-channel-coverage.ts` | `resolveRecallInjectEnabled` |
| `repair.ts` | `resolveAgentName` |
| `store-integrity.ts` | `resolveAgentName`, `permissionWarningSinkFor` |
| `uncertainty-probes.ts` | `selfHealUpgradeLockAdvice`, `migrationSite` |

`migrationSite` is composed of three host values, the machine of a configuration, the process and the root of its state, which is what the store migration takes from its caller.

These are all value imports the doctor has from host files that no other owner exports, and the three git questions as one member. Four names of the host files are taken from the files that declare them, which are not host files: `sessionIdOf` from the continuity records of `core/audit`, `gitStoreRootDir` from the attestation facts, and `RULES_BLOCK_ID` from the `core/paths` door. The path and the reader of the upgrade lock arrive with `DoctorMigrationPort`. `store-trust-check.ts` needs no member: its two names come from the `core/paths` door (Decision 3).

- **The record of the doctor lies in `core/serving`.** It imports sessions, maintenance, install and project history, which the catalogue places after the runtime; a runtime file with these imports would keep the runtime from being declared. Every caller of `runDoctor` and `applyRepair` is a command or a tool (M), and rule Y2 lets no entry unit import another: a record in `src/mcp/` would be six new breaches of the command line (M). The catalogue plans what both entries share in `core/serving`, whose place in the order allows these imports. The file is loaded at the call through the operation `loadDiagnosticHost`, so no server loads it at start. The type `DoctorHost` lies in the doctor, in the new file `src/core/brain/doctor/host.ts`.

- **`custom-task-host.ts`** takes from `custom-tasks.ts` the start and end of a command, the home folder, the environment and the state of the exit hook: one exit listener per process, as today. The module keeps the resolution of the configured tasks, the names, the time limits, the filter of the child's environment and the redaction of its error text, so both guards stay where their tests are. The runner refuses an id its resolution does not hold. `run` answers how the command ended (`exited`, `timed-out`, `aborted`, `no-home`, `not-started`) and leaves the wording of the error to the module, which also redacts the error output it is handed. The text of `not-started` is the exception: the host file words it from the id, the working folder and the error of the start, it holds no output of a command, and the module passes it on as it is. The host file is created before its caller changes, so until task 3.4 both files hold the start and end of a command, each with its own exit listener. This ends C2 and C3 of upkeep.
- **`src/core/project-history/git/reader.ts` exists**, reads commits, tags and the layout of a repository, and is loaded by every pass of the doctor today (M). It gains one function, `derivedStoreGitState`, with the three read-only questions of `git-tracked-state-check.ts`: the same arguments and answers, and no time limit, as today. The third question reads the exit code of git, which the file's own helper does not return, so that question keeps its own call. No present function changes. This ends C3 of the doctor.
- `payload-store-references.ts`, which the correction adds to upkeep, is a member of the group `payloads`: its function `outsideReferences` reaches the scan through `PayloadReferencesPort`, and no file imports it as a value. So it loads where payloads are listed, collected or judged by the doctor, and not with every tool call. The check of remote readability moves to a file of its own, so that a remote read still does not load it.
- `dream-queue-check.ts` and `rerank-health-check.ts` read `process.env` although the pass holds `ctx.env`. They take the value of the context. For the entries of today the value is the same (M). This ends C2 of the doctor.
- **The installation checks** `discipline-check.ts`, `lessons-block-check.ts` and `uncertainty-probes.ts` take `DoctorHost`. Their registration `installationChecks()` and the option of the same name stay as they are. The probe of the upgrade lock keeps giving its advice only for the exact path the host returned.
- A value read at the moment of use today stays a function in the port and is called there.

## Decision 5. Refusals

1. An entry checks every member its run needs before the first read, write, start or early return, with `requirePolicyOperations` or `requireOperationFacts`. It raises `MissingOperationError`.
2. A catch around a call that takes a port rethrows that error first. What it absorbs for another reason stays absorbed.
3. A caller whose own block is best effort checks the members before that block. A hook names the member on standard error and exits 0.

**Which entry checks the lane.** `buildLaneTasks` checks everything the tasks call, the runner included, before it reads the configuration. Both callers build the tasks before they call `runMaintenance` (M), so a lane without a runner reaches neither the gates nor the lease nor the journal. `runMaintenance` checks the members it reads, `capOutput` and the two setting readers, before it reads a setting; its capacity measurement is optional and defaults to the gate of the module. The journal rows it writes today before the lease, for a gate that could not measure and for a skip, stay: they belong to a run whose members were complete.

**A refusal must not pass for a quiet hook.** The hygiene hook exits 0 and prints nothing in three cases today: nothing to report, a crash, and a refusal. So exit 0 proves nothing. The test of the composition is a run with a finding: `tests/hooks/hygiene-digest.test.ts` holds that such a run prints one line and writes the ledger, and it fails when the hook gives no operations. It gains the assertion that standard error is empty, and the traced run of Decision 6 asserts the line too. The catch at the end of the hook, silent today, names a missing member and stays silent for every other error.

Ten catches rethrow it today: the two loops of `run.ts` and the one of `store-side-pass.ts` over the checks, `chunk-holds-check.ts`, `embeddings-health-check.ts`, `embedding-sunset-check.ts`, `rerank-health-check.ts`, the two duplicate detectors and one view of the hygiene tool (M). These do not:

| Place | What a missing member looks like without the rule |
| --- | --- |
| `hygiene/scan.ts`, the loop over detectors; the summary of rule subjects | one error row, a scan with fewer findings; no summary |
| `hygiene/apply.ts`, the loop over findings | one finding's error; the entry checks the members of the policy value only |
| `hygiene/dedup-verdicts.ts`, `entity-alias-verdicts.ts` | verdicts off |
| `maintenance/lane.ts`, a task that failed | a failed task, and after three nights a stopped one |
| `maintenance/lane-tasks.ts`, `reindex-task.ts` | a task with nothing to do |
| `maintenance/collect.ts`, `page-lint.ts`, `page-lint-widening.ts`, `lint-consolidate.ts` | a closed error, a skipped page, no candidates |
| `vitals.ts`, `stale-dependency.ts`, `dead-letter-recovery.ts` | a zero in the scorecard, a read error, a letter that cannot be recovered |
| `storage/forecast.ts`, `watchdog.ts` | an unmeasured tier, a warning |
| `run.ts`: the semantic report, the trust figures, the instruction warnings, the verification counts | a report without the part |
| `run.ts`: `resolveContext` | a brain without a configuration |
| `store-check.ts`, `link-checks.ts`, `attestation-check.ts`, `board-check.ts`, `permissions-check.ts`, `record-checks.ts`, `rule-subjects-check.ts`, `lane-id-check.ts`, `active-budget-check.ts`, `inbox-archive-check.ts` and the five installation checks | no finding, or a finding about the brain |
| outside: `operator-snapshot.ts`, the digest and the trigger scan | "hygiene scan failed to run" as a finding, or a warning |
| outside: the last catch of the hygiene hook | silence |

**Without a port, so without a refusal:** the heal step (`heal-run.ts`, `heal-enrich.ts`) calls no operation of a declared module but one constant that goes to Decision 3's door, and `maintenance/dream-pass-steps.ts` only binds functions of upkeep, the topics, the board and the view (M). The catch around the heal step in `src/core/dream/` can therefore hide no missing member and is not touched. `init-store.ts` leaves the unit (Decision 3).

The remaining catches guard file, lock and parse errors and call no member. Task 0.3 reads all of them again and records each as one of the two kinds.

`StorageCapacityError`, `StorageGateConfigError`, `StaleDependencyReadError` and the refusals of the freeze, the migration gate and the vault identity keep their present class and text.

## Decision 6. Loads

Total source files at each route, and files of upkeep and the doctor (M). The projection counts what leaves and what arrives for certain. Rows marked T were traced on a disposable copy with the names, forwarders, index location, read groups and doors in place.

| Route | Total, upkeep, doctor | After (P) |
| --- | --- | --- |
| hook active inject | 867, 2, 0 | the same or fewer; both edges stay |
| hook hygiene digest, stopped at a gate | 160, 1, 0 | 159 |
| hook hygiene digest, past every gate, with a finding | 494, 12, 0 | 494 (T), the same line printed |
| hook session capture, both events | 491, 1, 0 | the same or fewer; the edge stays |
| hook pulse reply, hook view render, hook stop, model off | 533, 487, 511; none | the same or fewer |
| `o2b --version`, `brain help`, `brain note` | 122, 306, 409; 0, 1, 1 | 122, 302, 406 or fewer |
| `brain doctor`, with `--repair`, with `--remediate` | 993, 10, 71 | 991 or fewer |
| `brain health` | 958, 8, 67 | 955 |
| `brain status`, `brain explorer` | 1038, 1037; 19, 67 | 1035, 1034 |
| `brain summary` | 1003, 12, 67 | 999 |
| `brain trigger list` | 939, 8, 67 | about 370; a scan 939 |
| `brain vitals` | 926, 9, 67 | about 400 |
| `brain hygiene scan`, `apply --dry-run` | 558, 586; 17, 0 | 497 (T), 586 |
| `brain maintenance status`, `run --force` | 860, 927; 18, 0 | at most 780, 927 |
| `brain storage`, `watchdog` | 353, 4, 0; 352, 2, 0 | 352, 352 |
| `brain inbox-drain --dry-run` | 464, 5, 0 | 464 |
| `brain dead-letters`, `payload list`, `payload gc`, `clusters list` | 431, 378, 378, 440; 2 each | 429, 376, 376, 438 |
| `brain lint --consolidate`, `actions`, `page-dedup`, `validate` | 340, 352, 314, 357; 2 to 4 | 339, 351, 314, 357 |
| `brain forget-source`, `digest` | 449, 550; 2, 5 | 449, 550 |
| `brain health-baseline`, `recall-telemetry` | 357, 360; 2 each | the same; the edge to the unit stays |
| `brain dream --dry-run`, `dream status` | 829, 804; 5 each | 828, 803 |
| tools that use neither module | 1495, 48, 70 | about 1220, 1 of upkeep |
| `brain_doctor`, `brain_health`; `brain_status` | 1517; 1523; 48, 70 | below the base by what the call does not use |
| `brain_hygiene`, with `apply`; `brain_dream`, `brain_context` | 1496, 1507; 1502 | the same |

- **Where the room comes from.** Every command of `o2b brain` loads four files it does not need: `hygiene/types.ts` for the names in the help text, two forwarders, and the time shim on the routes Decision 3 names. The location of the index saves up to two more. The narrow commands can open a door only after these files are gone, so slices B, C and D come first.
- **Arrivals.** The doors and openers of the modules a route opens, `custom-task-host.ts` at the lane, `diagnostic-host.ts` at the doctor. Nothing else.
- **The hygiene hook past its gates.** Seven files arrive: the doors and openers of claims, rules and upkeep, and `index-location.ts`. Seven leave: `config-exports.ts`, `errors.ts`, `owner-protection.ts`, the time shim, the two former location files and `hygiene/types.ts`. Every one of the seven is needed, so slices B, C and D come before the hook is changed. If a trace on the merged base is higher, the hook keeps its recorded edge to `hygiene/scan.ts`, which saves the two files of the upkeep door; it still composes the operations.
- **No slack:** the hygiene hook past its gates, `hygiene apply`, `watchdog`, `inbox-drain`, `page-dedup`, `validate`, `forget-source`, `digest`, a trigger scan and a forced lane run. If a trace of one is above its base, its importer keeps the recorded edge to the unit, which saves two files, and the design is corrected.
- **After the correction** the payload routes and the doctor load its new file and what it reads. The figures of this table are from before it; the measured table below takes the base after it.
- **Not traced:** the vault status hook with the model on, which needs a decision model that answers.

A pin is lowered where files leave and is never raised.

**After the doors of upkeep.** Total source files at each route on the merged base, with both corrections, and on the head (M, a fresh process per route). No route loads more than its base; the tool server loads 14 files of upkeep before a call instead of 50.

| Route | Base | Head |
| --- | --- | --- |
| `hygiene digest`, stopped at a gate; past every gate, with a finding | 170, 504 | 167, 503 |
| Hook active inject; session capture | 885, 496 | 880, 492 |
| Hook pulse reply; view render; stop, model off | 544, 491, 521 | 542, 489, 519 |
| `o2b --version`, `brain help`, `brain note` | 122, 306, 409 | 122, 302, 406 |
| `brain doctor`, with `--repair`, with `--remediate` | 994, 994, 994 | 985, 972, 972 |
| `brain health`, `status`, `explorer`, `summary` | 959, 1039, 1038, 1004 | 952, 1034, 1033, 998 |
| `brain trigger list`, a scan that runs; `vitals` | 940, 967, 927 | 933, 960, 924 |
| `brain hygiene scan`, `apply --dry-run` | 558, 586 | 528, 583 |
| `brain maintenance status`, `run --force` | 860, 927 | 519, 925 |
| A lane with a custom command, the index and every other task | 927 | 925 |
| `brain storage`, `watchdog`, `inbox-drain` | 351, 350, 527 | 350, 349, 524 |
| `brain dead-letters`; a recovery that applies | 431, 431 | 429, 429 |
| `brain payload list`, `payload gc`, `clusters list` | 382, 382, 440 | 382, 382, 434 |
| `brain lint --consolidate`, `actions`, `page-dedup`, `validate` | 340, 352, 314, 374 | 340, 352, 314, 354 |
| `brain forget-source`, `digest` | 474, 550 | 473, 548 |
| `brain health-baseline`, `recall-telemetry` | 357, 355 | 349, 312 |
| `brain dream --dry-run`; `dream status`, which ends as a usage error | 829, 829 | 826, 740 |
| `store init` on a store that exists; one that creates it | 538, 538 | 534, 534 |
| `search` on the command line | 578 | 574 |
| A tool server that calls no tool; `brain_note`, `brain_search` | 1584, 1587, 1652 | 1506, 1509, 1577 |
| `brain_doctor`, `brain_health`, `brain_status` | 1606, 1606, 1609 | 1530, 1528, 1550 |
| `brain_hygiene`, `brain_maintenance`, `brain_storage`, `brain_watchdog` | 1585, 1584, 1584, 1584 | 1531, 1516, 1509, 1509 |

**After the host values of the doctor.** The head of the table above against the head with `DoctorHost` (M). The file of the record arrives at each pass; the parser of times, which only delegated, and the host files a route does not need leave.

| Route | Doors of upkeep | Host values |
| --- | --- | --- |
| `brain doctor`, with `--repair`, with `--remediate` | 985, 972, 972 | 981, 968, 968 |
| `brain health`, `status`, `explorer`, `summary` | 952, 1034, 1033, 998 | 948, 1030, 1029, 994 |
| `brain trigger list`, a scan that runs; `vitals` | 933, 960, 924 | 912, 956, 903 |
| A tool server that calls no tool; `brain_note`, `brain_search` | 1506, 1509, 1577 | 1490, 1493, 1561 |
| `brain_doctor`, `brain_health`, `brain_status` | 1530, 1528, 1550 | 1530, 1528, 1550 |
| `brain_hygiene`, `brain_maintenance`, `brain_storage`, `brain_watchdog` | 1531, 1516, 1509, 1509 | 1515, 1500, 1493, 1493 |

**After the door of the doctor.** The merged base, the head after the doors of upkeep, and the head with the door and the declaration of the doctor (M, a fresh process per route). Three files of the secrets door arrive where a check imported two inner files before, and the doors of the doctor and of upkeep; the writers of settings, claims and rules leave. `brain status` keeps the whole rule policy, because its review queue is a dry run of the dream; it stays below the merged base and is one file above the doors of upkeep. No other command is above either.

| Route | Merged base | Doors of upkeep | Head |
| --- | --- | --- | --- |
| `brain doctor`, with `--repair`, with `--remediate` | 994, 994, 994 | 985, 972, 972 | 968, 961, 959 |
| `brain health`, `status`, `explorer`, `summary` | 959, 1039, 1038, 1004 | 952, 1034, 1033, 998 | 945, 1035, 701, 989 |
| `brain trigger list`, a scan that runs; `vitals` | 940, 967, 927 | 933, 960, 924 | 419, 953, 552 |
| `brain_doctor`, `brain_health`, `brain_status` | 1606, 1606, 1609 | 1530, 1528, 1550 | 1437, 1435, 1462 |
| `brain_trigger` with a scan; `brain_brief` for the operator | not traced | not traced | 1435, 1439 |

The route tests of the commands and tools hold these figures; a list of triggers loads no file of the doctor, and the scorecard loads neither the pass, the repair nor the installation checks. The explorer is measured on the brain of that test, whose live view stops before it serves.

**After the final merge of both corrections and the declaration.** 35 routes were traced on five trees: the main branch, each correction alone, this branch before the merges and this branch with them. No route gained a file. The commands lost 9 to 11 files, ten of them the files of the launcher and its installation, which one of the corrections took off these routes, and every tool lost `src/core/search/paths.ts`, which the storage file of the index took over. Total source files (M):

| Route | Main | Before the merges | Head |
| --- | --- | --- | --- |
| `brain storage`, `watchdog` | 359, 358 | 350, 349 | 339, 338 |
| `search` | 865 | 807 | 796 |
| `brain doctor`, `health`, `status` | 1064, 1033, 1106 | 985, 952, 1034 | 975, 942, 1024 |
| `brain hygiene scan`, `maintenance status` | 725, 984 | 528, 519 | 517, 509 |
| `brain payload list`, `payload gc` | 381, 381 | 382, 382 | 371, 371 |
| `brain_storage`, `brain_watchdog`, `brain_doctor` | 1582, 1582, 1602 | 1420, 1420, 1441 | 1419, 1419, 1440 |
| `brain_write_session` that submits | not traced | 1427 | 1426 |

**After the merge of the final search door.** `payload-store-references.ts` had come to every tool call through the static import of `payload-checks.ts`; the caller now passes its function. The table gives the pin of the search door, the figure of this branch before that merge, and the head (M, the pin tests):

| Route | Search door | Before | Head |
| --- | --- | --- | --- |
| `brain_note`, `brain_search` | 1497, 1562 | 1417, 1485 | 1416, 1484 |
| `brain_write_session` that submits | 1506 | 1426 | 1425 |
| the tools `brain_health` and `brain_trigger` with a scan | 1516, 1516 | 1436, 1436 | 1438, 1438 |
| `brain health`, `brain explorer`, `brain trigger scan` | 958, 1034, 966 | 942, 991, 950 | 944, 993, 952 |
| `brain doctor --repair`, with and without `--apply` | 993, 993 | 962, 962 | 964, 964 |

The routes of the last three rows run the doctor and had not opened the door of upkeep. They now load its two files, `index.ts` and `open.ts`, to take the group, and stay below the search door. Every other pinned route is at or below its earlier figure.

**After the corrections of diagnosis, reach, configuration and start cost.** The joined base and the head were traced on the same brains (M). 286 routes of the pin tests are measured on both trees: 195 load as many files, 91 load fewer and none loads more; the same holds against the main branch, for 263 routes.

| Route | Joined base | Head |
| --- | --- | --- |
| `brain status` | 1024 | 1024 |
| `brain doctor`, with `--repair`, with `--remediate` | 975, 964, 964 | 957, 950, 948 |
| `brain health` | 944 | 934 |
| `brain trigger list`, `brain vitals`, `brain explorer` | not measured, 913, 993 | 348, 541, 690 |
| `brain_status`, `brain_doctor`, `brain_health`, `brain_brief` for the operator | 1463, 1440, 1440, 1440 | 1462, 1437, 1435, 1439 |

`brain doctor` and `brain status` open the pass, and the pass imports each of its checks with the operations they need. About half of what they load holds code that neither a vault nor a switched brain without a finding ever calls: the write and embedding files of the search index, the store migration apart from its report, the providers and questions of the decision model, the ingestion of sources and the writers of the boards. Ending that needs checks that open their operations at the point of use, or read groups in those modules. It is outside this change.

The pins of the command and tool routes hold the measured figures of the head. A tool call still loads the payload scan, because `payload-checks.ts` of the doctor imports it statically; the second change ends that import by taking the group `payloads` through the operations of its caller. A remote read of a payload takes the group `payloadReach` and adds no file.

## Decision 7. The doors

`index.ts` exports the opener and types. `open.ts` has `groups` and one method per group, each with literal relative dynamic imports.

`openUpkeep()`:

| Group | Holds |
| --- | --- |
| `hygieneScan` | `runHygieneScan`, `resolveConflictFindings` |
| `hygieneApply` | `buildHygienePlan`, `applyHygienePlan`, `assertRecompileEntryAtReach` |
| `hygieneVerdicts` | `annotateDedupFindings` |
| `captureScope` | `auditArchiveStamps` |
| `lane` | `runMaintenance`, `buildLaneTasks` |
| `laneState` | `currentLease`, `MAINTENANCE_LEASE_NAME`, `listJournal`, `journalEntryWithoutCapacityReading`, `recordedPriceSource`, `customTasksOffNotice`, `isCustomLaneTask`, `resolveCustomTasks`; the last is here and not in `lane` because the status of the lane reads the configured tasks and starts none |
| `dreamSteps` | `dreamPassHost`, `dreamPassHostAtStart`; both bind the heal step, so `heal-run.ts` and `heal-enrich.ts` are reached through this group and need none of their own. The declaration of the dream adds `dreamPassHostFor` and `runHealEnrichment`, which its callers take from here |
| `actions` | `collectMaintenanceActions`, `operatorSummaryMaintenance`, `closedCollectError`, `scoreActions` |
| `pageLint` | `lintWrittenPages`, `pageLintField`, `PAGE_LINT_SKIP_REASON`, `collectWideningCandidates`, `wideningUnavailable`, `failureCode` |
| `consolidate` | `lintConsolidate`, `MERGED_LINK_POLICY_MEMBERS` |
| `pageDuplicates` | `findDuplicateCandidates`, `mergePage`, `PAGE_MERGE_POLICY_MEMBERS`, `PatchWikilinksError` |
| `deadLetters` | `planRecovery`, `applyRecovery`, `classifyDeadLetter`, `DEAD_LETTER_ITEM_VERDICT`, `DeadLetterRecoveryError` |
| `payloads` | `buildPayloadInventory`, `collectPayloadGarbage`, `findOversizedContinuityRows`, `MORE_UNREAD`, `outsideReferences` |
| `payloadReach` | `isPayloadRemotelyReadable`, alone, so that a remote read loads no scan |
| `storage` | `buildStorageReport` |
| `storageSizes` | `forecastStorageUsage`, `measureStorageUsage`, `STORAGE_FORECAST_TIER`, without the report, for the pass of the doctor |
| `admission` | `evaluateIngestAdmission`, `evaluateCapacityGate`, `CAPACITY_GATE_DECISION`, `loadGateStorageConfig`, `StorageGateConfigError` |
| `staleDependencies` | `auditStaleDependencies`, `StaleDependencyReadError` |
| `sourceRemoval` | `storeUnreachable` |
| `staleness`, `vitals`, `watchdog` | `evaluateStaleness`, `MATERIALIZE_FRESHNESS`, `stalenessReason`; `computeVaultVitals`; `runBrainWatchdog` |

`openDoctor()`:

| Group | Holds |
| --- | --- |
| `pass` | `runDoctor` |
| `exits` | `NO_EXIT_KEY`, `noExitReasons` |
| `semantic` | `computeSemanticHealth`, `foldSemanticHealthVerdict`, from their own files and without `run.ts` |
| `repair` | `applyRepair` |
| `remediation` | `planRemediation`, `applyRemediation`, `collectDriftedSlugs`, `collectWidePermissions` |
| `aliasVerdicts` | `annotateEntityAliasIssues` |

The door tests pin the members and the files of each group. Names that only tests import get no place; tests keep their recorded edges.

**Importers that move.** The commands and tools of the measured `incoming` lines, each at the point inside its asynchronous function where the group is used: `actions`, `clusters`, `dead-letters`, `doctor`, `dream`, `explorer`, `health`, `hygiene`, `inbox-drain`, `lint`, `maintenance`, `page-dedup`, `payload`, `status`, `summary`, `trigger`, `validate`, `vitals`; in `src/mcp/brain/` `admin-tools.ts`, `brief-tools.ts`, `brief-view-tools.ts`, `dream-tools.ts`, `health-tools.ts`, `hygiene-tools.ts`, `ingest-source-tools.ts`, `notes-write-tools.ts`, `recall-session-tools.ts`, `storage-tools.ts`, `workspace-tools.ts`; `src/mcp/watchdog-tools.ts`, `src/cli/dream/run.ts` and `src/core/brain/temporal/operator-snapshot.ts`. The last takes the scan and its operations from its caller. The types `ActionItem`, `MaintenanceCollectError` and `MaintenanceCollectSignal` are taken from the rules door and `MaintenanceSpendReceipt` from the search door, which declare them. The runner of configured commands is a port in `ports.ts` of the unit, and `src/core/runtime/custom-task-host.ts` declares the same shape itself: an import from the door would close a cycle of modules through the runtime. The compiler compares the two wherever a caller passes the runner. A synchronous helper takes the members from its asynchronous caller. Type imports move to the doors, because a type loads nothing.

**Importers that stop.** `src/mcp/brain/ingest-source-tools.ts` takes `MAINTENANCE_CAPACITY_REMEDY` from its owner `src/core/sources/capture/capacity-remedy.ts`, which the lane only passes on, and the doctor takes `watchdogFallbackAuditDir` from `src/core/audit/attestation/store-facts.ts`, both files their routes load already. `src/cli/brain/help-text.ts`, `hooks/lib/hygiene-digest-text.ts` and `src/mcp/tool-error-codes.ts` take their names from the `core/paths` door.

**Recorded edges**, with the disposition of `docs/module-graduation.md`:

| Importer | Edge to | Disposition |
| --- | --- | --- |
| `src/core/brain/session-recall.ts`, `src/core/delivery/anticipatory-cache.ts` | `hygiene/session-recall-search.ts` | 5: loaded by two hooks and every tool, which have no room for two files. The file searches session records and shares nothing with the unit; its owner is decided when the sessions module takes `session-recall.ts` |
| `src/cli/brain/verbs/health-baseline.ts` | `health-baseline.ts` | 5: no room for two more files |
| `storage.ts`, `watchdog.ts` and `forget-source.ts` of `src/cli/brain/verbs/` | `storage/report.ts`, `storage/forecast.ts`; `watchdog.ts`; `governance/store-unreachable.ts` | 5: with the door each loads one file more than its base |
| `hooks/hygiene-digest.ts` | `hygiene/scan.ts` | 5: the same; with the door the run past every gate loads two files more than its base, without it one fewer |
| `src/core/brain/review-candidates.ts` | `page-lint.ts` | 5: the same |
| `src/cli/brain/verbs/recall-telemetry.ts`, `src/mcp/brain/recall-bench-tools.ts` | `dead-weight.ts` | 5: the same |
| `src/core/delivery/digest-collect.ts` | `lint-consolidate.ts`, `maintenance/collect.ts` | 3: a synchronous reader, when `core/delivery` is declared |
| `src/core/delivery/digest.ts`, `src/mcp/resources-digest-readers.ts` | `maintenance/collect.ts` | 3: the same |
| `payload-checks.ts`, `run.ts`, `stale-dependency-check.ts` and `storage-capacity.ts` of the doctor | `payload-inventory.ts`, `stale-dependency.ts`, `hygiene/stale-dependency-join.ts`, `storage/forecast.ts`, `storage/usage.ts` | the doctor receives the groups `payloads`, `storageSizes` and `staleDependencies` from its caller in the second pull request |
| `src/cli/dispatch.ts`, `src/cli/store-migration-host.ts`, `src/core/install/init.ts` | `init-store.ts` | ended with the move of the creation of a store to `core/install` |

## Decision 8. Declarations, records and contract pages

- Each `module.json`: `layer` `domain`, `tier` 1, `allow` the `allow` lines printed after Decisions 3 and 4, one `exceptions` entry per remaining `exception` line. No entry names a shim, and one entry of upkeep names a host file: `hygiene/resolve-conflicts.ts` takes the types of the resolver call from `core/reliability/command-bridge.ts`, which the caller runs. `core/upkeep` is an `allow` entry of the doctor from the start.
- The level is the one the report prints. Conditions that stay unmet are stated in the pull request with the change expected to meet them.
- The two catalogue rows lose the mark `hypothesis`, and `core/brain/health` as a unit with its last file, the forwarder of the edit history. The text of Hypothesis 15 gets its outcome: the checks stay, their host reads arrive through a port. `core/install` keeps no dependency on the doctor.
- The two rows of `docs/module-store-remainder.md` go with their files (Decision 3).
- Every `exceptions` entry of another module that names a file of the two units is a forced move under M2; none exists today (M). Task 0.2 asks again, because neighbours are being declared.

`docs/modules/core/upkeep.md`, at most 80 lines. State: the lease database and the journal of the lane, the baseline of health, the storage samples and the audit rows of hygiene. Seven promises:

1. A hygiene scan is read-only and repeatable, and a plan routes no finding that only a person may decide.
2. An apply runs exactly the planned actions; a dry run writes nothing; a page an action takes away is kept whole in the archive, and any other removal waits for a recovery point.
3. One lane runs per vault. Force passes the time window and the load gates, never the lease, and never a freeze or a migration.
4. A capacity decision rests on a fresh measurement; heavy work and imports stop before the disk is full.
5. Nothing referenced is collected, a failed delivery is recovered at most once, and what could not be read is never taken for absent.
6. Private text and private targets stay out of findings, actions and links below local reach, and a custom command gets no credential of the process.
7. Values and operations come from the caller, a missing one is refused by name before any effect, and vaults do not affect each other.

`docs/modules/core/brain/doctor.md`, at most 80 lines. State: the log rows and content of the repairs it applies. Six promises:

1. A pass runs each check once, in the order of the registry, and writes nothing.
2. A check that fails does not hide the findings of another, and a brain that cannot be read is never reported as healthy.
3. Every code has either a next command or a recorded reason why there is none.
4. A repair changes only what its plan and the approval name; a preview writes nothing; what changed meanwhile is left for the next run.
5. Below local reach no finding, count or verdict tells of a private record, page or partition, and a private rule stays private when it is repaired.
6. Values and operations come from the caller, a missing one is refused by name before any effect, and vaults do not affect each other.

Neither page has a `## Exceptions`.

## Decision 9. Tests

- `tests/contract/upkeep-door.test.ts` and `doctor-door.test.ts` pin the inventory, the files of each group, the closure, the identity of members and the recorded edges with their dispositions.
- `tests/contract/upkeep-loads.test.ts` pins the imports of each group and the files of the module behind it. The routes of Decision 6 are pinned where routes are traced: the hooks in `tests/hooks/hook-load-pins.test.ts`, the commands in the route tests of `tests/cli/`, with `upkeep-routes.test.ts` for the storage report, the watchdog and the state of the lane, and the tools in the route tests of `tests/mcp/`. A route no test names was traced by hand. `doctor-loads.test.ts` comes with the door of the doctor.
- `tests/contract/upkeep-promises.test.ts` and `doctor-promises.test.ts` have one part per promise, through the doors; `upkeep-two-vaults.test.ts` and `doctor-two-vaults.test.ts` hold G9 and G11.
- `tests/core/brain/upkeep-missing-operation.test.ts` and `tests/core/brain/doctor/missing-operation.test.ts` are tables of every entry and member. Each asserts that nothing was read, written or started.
- The other rows of Decision 2 get the files `tasks.md` names.
- **Compatibility evidence.** Before the first edit and after the last one, `brain doctor`, `brain health`, `brain hygiene scan`, `brain maintenance status` with `--json` and the tools `brain_doctor`, `brain_health` and `brain_hygiene` run at local and remote reach over three temporary brains: one vault, one vault with a store, one switched machine. With times, ids and paths replaced, the answers are equal byte by byte.
- Existing tests keep every assertion and only pass the new ports. Censuses move with the code they count; no count is loosened.
- Every guard and promise has one recorded disabled-behaviour run.

## Risks

- **A port with many members is filled wrongly.** The compiler checks the type; the identity test compares every binding; the entry check names what is absent.
- **Narrow routes have no slack.** The traces decide, and an importer can go back to its recorded edge.
- **`dream-door` widens the same type and the same two composers.** Both add members. The second to merge rebases; none needs the result of the other.
- **The kernel grows by names of maintenance.** They are values read while tables load. A rule that decides something stays in its unit.
- **Two guards may stand behind one property.** Then removing one proves nothing. The disabled-behaviour run removes both.

## Open questions

None needs an answer before coding. Two are dated with the merge and read again when the module catalogue is next revised: the owner of `session-recall-search.ts`, and whether the lease of the lane should ask for a freeze before it writes its database.
