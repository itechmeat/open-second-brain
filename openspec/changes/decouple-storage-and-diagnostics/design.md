# Design

## Context

This is PR 3. Start only after `relocate-serving-and-migration` merges on top of `decouple-store-and-diagnostics`. It is delivered as three pull requests in a fixed order, Parts 1 to 3 under Decision 7. Each part starts after the previous one merges. The change stays active until Part 3, which archives it. Decisions 1 to 6 retain their original numbering. The first two changes already establish launcher and feature ownership, serving facts, transport inversion, disclosure, lower issue vocabulary, operational status ownership, mechanical relocation and machine-state settlement. Treat them as regression constraints. Do no mechanical relocation here.

Use the original figures for reconciliation across the sequence and the actual merged tree for the before and after comparison of each part. At the first branch checkpoint the entry counts were zero except for 17 CLI-to-MCP pairs. Fourteen belong to PR 2: thirteen follow the serving files it relocates, and the pair from `src/cli/dispatch.ts` to `src/mcp/profiles.ts` goes with its profile cut. The remaining three have the individual removal conditions below. The correction for status alone changes the raw doctor rows to 27, 17 and 8. Account separately for subsequent extractions, moves and retained bindings.

### What the first change left

The first change ends with 17 direction faults, all `cli->mcp`. PR 2 removes 14 of them. Thirteen go when its rewrite points their importers at the serving files it relocates into `src/core/serving/`. The fourteenth, `src/cli/dispatch.ts` to `src/mcp/profiles.ts`, goes with the profile cut of PR 2 Decision 5: the profile choice moves into the new `src/core/serving/tool-profiles.ts` below the entries, and `src/mcp/profiles.ts` stays in `src/mcp/` because its windows are built from the MCP tool registrations. The other three are the conditional rows of Decision 1. On `main` with the first change merged the design measurement gives `unit` 28, `rest` 17, `doctor-core` 20, `doctor-cli` 11, `doctor-mcp` 7 and `signals` 3. Besides its 20 retired direction pairs, the first change removed 16 of the 23 measured pairs assigned to it. The other seven remain. This change takes them over in Decision 3 under "Rows the first change handed over". Its share becomes 75 original pairs across 95 distinct endpoints: the 68 pairs assigned at the checkpoint and these seven.

The first change already supplies the transport contract in `src/core/serving/transport-contract.ts`, the JSON-RPC facts in `src/core/serving/json-rpc.ts`, `loadMcpAssembly` in `src/cli/dispatch.ts`, `evaluateToolSurface` in `src/mcp/tools.ts` and `TransportAssemblyMissingError` for a transport started without its operations. It also supplies the signal facts under `src/core/brain/policy/signals/`, the stale-dependency join in `src/core/brain/hygiene/stale-dependency-join.ts`, the legacy permission conflict predicate in `src/core/brain/permissions/legacy-conflict.ts`, the read-only layout in `src/core/state/layout.ts` and the pass recording in `tests/fixtures/doctor-passes/recording.json` with `tests/core/brain/doctor-pass-recording.test.ts`. Verify and reuse them. Do not rebuild them.

Open Second Brain has one source package. The rules in `docs/module-conventions.md` apply with the reach stated there.
The planned owners and their order come from `docs/module-catalogue.json`. A valid declaration takes precedence where one exists.

### The measurement

Run `bun run boundaries:report -- --json` at the repository root.
At the checkpoint, before the first change, its `directionFaults` held 37 pairs, comprising `core->cli` 3, `cli->mcp` 33 and `openclaw->mcp` 1. On `main` with the first change merged it holds 17, all `cli->mcp`. PR 2 leaves 3.
The report counts a pair once even when it carries both a type and a dynamic import.

For the original pairs and their planned owners, run the following command at the same revision.
The program uses the graph behind the report. It prints a label, the number of pairs, the number of importing files and the pairs.

    bun -e '
    import {buildGraph} from "./scripts/boundaries/graph.ts";
    import {modules} from "./docs/module-catalogue.json";
    const g=buildGraph(".");
    if(g.errors.length) throw Error(JSON.stringify(g.errors));
    const owner=p=>modules.find(m=>m.units.some(u=>p.startsWith("src/"+u+"/")) ||
      m.groups.some(s=>new Bun.Glob("src/"+s).match(p)));
    const sets=new Map(), files=new Set();
    function add(k,a,b){
      if(sets.has(k)===false) sets.set(k,[]);
      sets.get(k).push([a,b]); files.add(a);
    }
    for(const {from:a,to:b,external} of g.edges){
      if(external) continue;
      const x=owner(a)?.name, y=owner(b), u=a.split("/")[1], v=b.split("/")[1];
      if([u,"core"].includes(v)===false) add(u+"->"+v,a,b);
      if(x==="core/store" && y?.layer==="domain")
        add(a.startsWith("src/core/store/")?"unit":"rest",a,b);
      if(x==="core/store" && y?.layer==="host") add("host",a,b);
      if(y?.name==="core/brain/doctor" && (x==="core/brain/doctor")===false) add("doctor-"+u,a,b);
      if(b==="src/core/brain/diagnostics.ts") add("signals",a,b);
    }
    for(const [k,e] of sets) console.log(k,e.length,new Set(e.map(r=>r[0])).size,JSON.stringify(e));
    console.log("distinct importers",files.size);'

Beside the directions above, the result was:

| Set | Checkpoint pairs | Checkpoint importing files | Pairs on `main` | Importing files on `main` |
| --- | ---: | ---: | ---: | ---: |
| `unit` | 28 | 18 | 28 | 18 |
| `rest` | 19 | 12 | 17 | 11 |
| `doctor-core` | 28 | 23 | 20 | 18 |
| `doctor-cli` | 18 | 13 | 11 | 6 |
| `doctor-mcp` | 11 | 7 | 7 | 3 |
| `signals` | 14 | 14 | 3 | 3 |

`unit` and `rest` together give 47 storage-to-domain pairs at the checkpoint and 45 on `main`. `signals` overlaps the doctor rows.
These are raw measurements before the ownership corrections and binding classification in Decision 4.
The union of all the importing files was 86 at the checkpoint and 61 on `main`, the `cli->mcp` importers included. Both figures leave out the set `host`.

The set `host` was added after the checkpoint. It is the existing storage host residue: every pair from a file owned by `core/store` to a file of a module of layer `host`. On `main` with the first change merged it holds 41 pairs from 35 importing files, all to `core/machine`: 22 to `src/core/config.ts`, 18 to `src/core/platform-dirs.ts` and 1 to `src/core/runtime/connection-context.ts`. These are the 41 imports against the plan that `docs/module-catalogue.md` records from `core/store` to `core/machine`, among them `core/store/reader.ts` reading `isValidDeviceId` from `core/config.ts`. With the set the union of importing files on `main` is 83. This change neither removes nor extends the residue. Decision 2 bounds it. The original 70 to 90 target is a planning estimate. Report actual changed files for each part separately.
The measurement excludes tests, hooks, scripts and plugins. Their compatibility imports matter separately under D1, R3 and R4.
An unclaimed flat-root file has no planned owner. Report such endpoints separately when deciding where extracted code belongs.

### Required phase 1 contracts

Implementation depends on the following contracts on the merged base.

1. The graph exposes resolved source pairs, their import kinds, extraction errors, exact path spelling, declaration ownership and recognised shims. The boundary check reads a tracked baseline, checks host classification and can remove obsolete records without adding allowances.
2. The cycle report identifies the tracked cuts and rejects new forbidden cycles. The relocation tool implements the separate steps of R3.
3. The host policy can classify a new host directory and distinguish the transfers of existing lock observations and owner protection from a new portable process use. The declaration and baseline rules must permit the transfers described in Decision 2 without a new exception.
4. The state migration prerequisite in Decision 2 leaves storage with no effective dependency on migration orchestration, including through a shim. Its contract preserves automatic settlement, read-only location queries and owner-only access.
5. The in-process harness can supply an entry runner explicitly, invoke CLI and MCP assembly independently and dispose of each invocation's state. Production entry selection remains independent of the harness.
6. The verification toolchain supplies surface snapshots, start-up smoke tests, stored-data fixtures and upgrade cases for supported releases.

Resolve the actual commands, paths, policy format and harness interfaces in task 0.3. The present `boundaries:report` command alone does not establish these contracts.
A missing contract blocks its dependent tasks. Do not invent a gate format, assume a declaration exception or weaken a behavioural check to proceed.

## Goals / Non-Goals

Remove the composition faults outside the three bounded temporary `cli->mcp` dynamic imports in Decision 1, planned storage imports of domain code outside the two temporary storage exceptions in Decision 2 and dependencies of lower code on diagnostic implementations.
Preserve public entry paths, lazy loading, command and tool behaviour, stored bytes and the order of irreversible effects.
Leave unrelated cycles, declaration of planned modules, general flat-root reorganisation, final host lock and ACL injection and physical relocation of installation checks to their own changes.

## Decisions

### Decision 1. Composition

#### Preserve the running process

Cut imports at the existing call sites. Keep the executable, entry path, argument vector, environment, working directory, streams, signals, exit status and process count of each route. There is no new executable entry, relay, process replacement or preload.

| Route | Invariant |
| --- | --- |
| `bin/o2b.js`, `bin/o2b-mcp.js` and `bin/_launch.js` | The Bun launcher keeps its existing `Bun.spawn` child running `src/cli/main.ts`, waits and forwards signals. Preserve `macosEnvironment`, the hook path and the single implicit `mcp` for `o2b-mcp`. Add no timer or session edits here. The child owns any watch PID. |
| `scripts/o2b` and `scripts/o2b-mcp` | Keep the prechecks, environment preparation, `_shared-forward.sh` and existing exec into Bun on `src/cli/main.ts` when forwarding returns. With sharing on, the shell sets `BUN_GC_TIMER_DISABLE=1` and removes `SHARED_SESSION_ONLY_ENV` before Bun starts for exactly `brain pulse watch` or the `mcp shared serve` prefix. Keep both Windows command scripts unchanged. |
| `native/forward/o2b-forward.c` | Preserve eligibility, own-server fallback, detached `mcp shared serve`, existing pre-start environment and both CLI targets. Keep the forwarder's start lock distinct from the serving process lock. |
| Installed shell service | On Linux and macOS the exec path leaves one resident Bun process. Its PID is systemd's `MainPID` or launchd's `pid` and the PID in `watch-state.json`. Do not extend this assertion to the package launcher. |
| Direct CLI and bootstrap | Preserve absolute CLI invocations including `core/install/grok-asset.ts`. `src/cli/deps-bootstrap.ts` installs missing dependencies before loading the CLI and stdout guard and calls `main` in the same process. Keep the caller's environment. |
| Detached watch | Keep `src/core/pulse/watch.ts` calling `spawnSelfDetached([...o2bCommand(), "brain", "pulse", "watch"], ...)` once. Preserve `src/core/maintenance/o2b-command.ts` runtime selection, CLI, bootstrap and fallback forms, log bounds and append mode. No second command prefix. |

Keep `pulseWatchSpawnEnv` before the detached spawn. Preserve inheritance, the config override and shared selection by switch or explicit request. A shared start removes session-only values and sets `OPEN_SECOND_BRAIN_SHARED_SERVER=on`, `BUN_GC_TIMER_DISABLE=1` and `O2B_PULSE_WATCH_STAND_IN=1` before Bun starts. On a successful new start the returned PID, the serving process PID, the state PID and the PID reported by `shared_mcp.watch_started` where emitted agree. Preserve the existing already-running and failure paths.

#### In-process dispatch

Keep `src/cli/main.ts` and its current static imports. Leave `parseFlags`, `CliError`, stdout flushing and EPIPE guards, signal exit codes, `wantsJsonFlag`, `ownsInternalJson`, `withJsonFallback` and error mapping in the CLI. Keep help before the dynamic dispatch import, origin selection and the single JSON decision. Non-probe `mcp` JSON requests including shared and token errors get one fallback envelope. Probes and `tool-call` keep internal JSON.

Keep both cases in `src/cli/dispatch.ts` and its `src/core/secret-resolver.ts` side effect before configuration use or launch resolution. Keep `handleMcpTokenCommand`, `MCP_TOKEN_VERBS`, `TOKEN_EXIT`, `SHOWN_ONCE_NOTICE` and `HTTP_BOUNDARY_NOTICE` in CLI bootstrap. Dispatch token and shared management before ordinary flag parsing. Preserve `serve`, `status`, `drain` and `handover` and their stop behaviour. Keep `resolveMcpLaunch` and `runSharedProcess` at their existing CLI call sites.

Keep MCP tool origin for `mcp` and CLI origin for `tool-call` and watch dispatch. Validate tool name and arguments before loading `MCPServer`. Preserve prototype-key refusals, value decoding, CLI reach, working-folder guard, `brain_pulse` workspace handling, output and usage and execution exits.

Keep `runAsSharedProcess` in `src/cli/brain/verbs/pulse-watch.ts`. Only the exact watch start with sharing on under Linux or macOS takes the shared branch. Open the configured pulse store first. Check `ensurePrivateFolder` on `watchServicePaths(configPath).dir`. For a running watch require matching socket and state PIDs and either automatic mode or a held stand-in being replaced by a non-stand-in. Otherwise report the running PID and return `0`. Check `loadLibc` after that decision. If the folder or libc is unavailable, clear timer and stand-in variables and run the existing standalone `startPulseWatch` in this process.

Keep `paths`, `configPath`, `watch: "held"`, `takeOver: true`, logging and disabled idle exit for a held start. Preserve `flock` before listening, contention, takeover, socket ownership, per-connection `resolveMcpLaunch` in the connection context, admission, authentication, isolation, refusal of unsupported launches, automatic idle exit, signals, handover, drain and cleanup. Preserve exits `0` for normal stop, `75` after handover and `78` for watch configuration failure.

#### Imports and start-up cost

Keep the existing host unit `src/core/serving/` registered in the host policy and the planned row's `units` in `docs/module-catalogue.json`. Reconcile affected importers and Hypothesis 21 in both catalogue forms. Its only external door `src/core/serving/index.ts` contains explicit local re-exports under D1 and D3. Export types with whole type declarations. Only lightweight facts and functions may be statically reachable. Keep heavy implementations internal, reached by literal dynamic imports in local functions at the existing demand points. For synchronous operations needed after an asynchronous load, return the operations from that load. Preserve synchronous contracts.

The mechanical rewrite targeted files in the undeclared serving unit. Finish the boundary now. Turn self-door imports inside serving into direct local imports. On `main` six of the files PR 2 relocates import the door, among them `src/mcp/drain.ts`, which becomes `src/core/serving/drain.ts`. The local functions that hold the literal dynamic imports live in internal leaf files of `src/core/serving/`, and the door re-exports them by name, because D3 allows no local declaration in a door and D4 no import of a unit's own door. Replace external deep imports with local named door exports and lightweight lazy operations for HTTP, stdio, token lookup, drain, shared control, lock, libc, handover, listener and watch. The profile choice needs no new operation: PR 2 Decision 5 already supplies `src/core/serving/tool-profiles.ts` through the door, and dispatch resolves through it at the existing point. Keep `src/mcp/profiles.ts` and the windows built from the tool registrations in MCP. Keep shared implementation files under `core/serving/shared/`. Keep real server bindings inside MCP and pass them from dispatch at the established demand points. A direct export of a heavy implementation would make loading the door eager.

| Cut or preserved extraction | Dependency limit |
| --- | --- |
| `core/install/launcher-check.ts` to CLI layout, entries and launcher | Retain layout names and script rendering as data and string operations. Path comparison, entry inspection and pointer reads use path, filesystem and existing installation readers only. Exclude publication, command dispatch and installers. |
| CLI `batch-plan`, `changes` and `storage` to MCP tools | Keep `serializeBatchPlan` in ingestion with plan data and census serialization only. Keep `buildBrainChanges` in search and `buildStorageReport` in storage measurement with their existing query, policy and reach inputs. Keep these reads on their verb or tool paths. Neither needs tool registration, transport or a command parser. |
| CLI `truth` to MCP tools | `statedClaimEntities` uses entity selection and projection. `claimEventsReport` uses claim reads, reach filters, paging and provenance. `parseTimeBounds` uses the existing search time grammar and clock. Keep these in the respective domain operations without tool tables, protocol errors or CLI rendering. |
| Version, scope, profile and launch values | Read the existing core version. Keep scope literals and membership in serving leaves using data and type-only inputs. Keep the profile choice in `src/core/serving/tool-profiles.ts` as PR 2 left it, importing only files of its own unit and not its door. The windows of named profiles stay in `src/mcp/profiles.ts`, expanded by `evaluateToolSurface`. Launch, capability window, fault count, status and handover types carry no runtime imports. Keep tool registration and capability evaluation in MCP. |
| Shared protocol, control, drain and watch | Protocol names, socket keys and paths need only constants, session names, path and filesystem facts. Drain state and descriptions use counts and results. Load control and handed-over process inspection only on demand so socket and session dependencies stay local. Defer lock, libc, shared listener and watch module separately to their current calls. Keep pulse implementation imports lazy inside the watch module. |
| HTTP, stdio and shared serving | Use the relocated transport mechanics in serving with supplied server construction, request and response operations. Keep wire constants independent of assembly. Token lookup uses the existing token map reader behind the HTTP load. Load HTTP and token lookup only on their current branches, stdio only for its consumers and shared serving only after lock acquisition. No static path from the door to transport, drain installation, `node:http`, `node:net`, `bun:ffi`, config, install environment, token store or pulse watch. |
| `openclaw/index.ts` to `mcp/vault-path-field.ts` | Keep `vaultPathField`, `hostPathReference` and `foldHostHome` in the `core/machine` leaf `src/core/runtime/vault-path-field.ts`. Field selection uses existing config and error facts, disclosure uses host policy and the opaque reference, and folding uses string escaping. No tool, serving or launcher imports. OpenClaw and MCP consume the leaf directly. Keep `VAULT_PATH_OUTPUT_SCHEMA` in MCP and preserve permitted, opaque, unresolved and absent fields. |

Keep `src/mcp/index.ts` limited to named MCP-owned implementations and genuine wrappers binding MCP operations. Keep cross-owner forwarding absent, including the previous `slugify` re-export from `core/vault.ts`. Neither door may disguise forwarding with aliases. Check transitive resolution, including re-exports, against the original route. A default-transport probe still resolves configuration, profiles, tools and capabilities. It skips served transports and signal drain. Stdio still loads its server and stdio transport without HTTP. Preserve existing refresh timing.

#### Temporary entry dependencies

Production starts inside the CLI. The harness can supply operations per invocation, but no earlier production caller in the current launch path can register MCP assembly in that process. Retain only these existing literal dynamic pairs from `src/cli/dispatch.ts` while their concrete operations lack an independent in-process supplier. Each row ends when that supplier is available on every existing route at the stated load point without a process or start-up change.

| Target | Kind, operation and removal condition |
| --- | --- |
| `src/mcp/dream-executor.ts` | Dynamic only. Loads `DREAM_EXECUTOR_PROFILE` and `serveDreamExecutor` for the explicit profile check and isolated executor. Remove when the profile and live-run executor are supplied at the same flag check. |
| `src/mcp/tools.ts` | Dynamic only. Loads `evaluateToolSurface`, which the first change built from `buildToolTable` and `evaluateToolCapabilities`. Keep the separate CLI capability import absent. Retire the tools edge when the selected surface can be probed in process after vault resolution without loading a server or transport. |
| `src/mcp/server.ts` | Dynamic only, at two load points. `loadMcpAssembly` loads `MCP_ASSEMBLY`, which the first change passes to the HTTP, stdio and shared transports through `src/core/serving/transport-contract.ts`, including the shared start after its lock. A validated tool call loads `MCPServer`. Remove when the same assembly and call operations are supplied at those points, including held watch and bootstrap starts. |

These three rows are exactly the rows of the first change's inventory that name this change. Its other 14 remaining rows belong to PR 2: 13 to its relocation and rewrite and the `src/mcp/profiles.ts` row to its profile cut. Verify the transport contract, `loadMcpAssembly` and `evaluateToolSurface` from the first change instead of building them again.

Pass operations explicitly per invocation. Keep independent harness assembly and disposal. A missing supplier cannot yield a successful probe, empty tool table or successful call. No global registration, computed import, alternate loader, outside-tree bridge or type-only substitute.

These are existing Y2 debts, with no new baseline permission. Keep each original record only while its pair remains. List the active subset explicitly in the graph assertion. Reject any unlisted pair, different import kind or eager use. At task 2.6, at 6.3 in Parts 2 and 3 and in future changes, review each removal condition across all production routes. Part 1 records no removal condition and cannot edit `src/cli/dispatch.ts`. When it holds, remove the import, list entry and Y2 record in the same change. Record each remaining pair and its removal condition in section 7. A permitted pair does not block task 2.6, the final gate or archive.

### Decision 2. Storage

#### Ownership corrections and prerequisites

Apply the cut to genuine storage in `core/store`, `core/vault-adapter`, `core/reliability`, the layout and settlement code in `core/state` and the claimed storage flat-root files.
Keep `core/migration-gate.ts`, `core/state/layout.ts`, `core/state/surfaces.ts` and `core/brain/log*.ts` in scope.

Verify the completed migration assignment and correct the remaining four assignments in `docs/module-catalogue.json` and `docs/module-catalogue.md`. Record the reasons, measured dependencies and effect on the original pairs.

| Source relative to `src/core/` | Planned owner and evidence |
| --- | --- |
| Original `state/migrate.ts` | The command uses the search writer lock and is now `core/store-migration/state-migrate.ts`. |
| `state/machine-state.ts` and `state/state-moves.ts` | Both remain in `core/store`. Hypothesis 3 keeps the former in storage. Its only imports from migration supplied four directory names now in `state/layout.ts`. The latter stays with its sole caller for automatic settlement because its only project dependency was owner protection, now in host `core/runtime/owner-acl.ts`. Verify this revision to Hypothesis 3 in both catalogue forms. |
| `brain/init-store.ts` | `core/upkeep`. Store creation coordinates identity, view-writer and dream-owner claims. |
| `brain/shared-namespace.ts` | `core/rules`. Mirroring publishes signals under namespace policy. |
| `brain/payload-inventory.ts` | `core/upkeep`. Inventory and collection coordinate continuity references and the destructive snapshot gate. Narrow the earlier `payload-*.ts` group so the other payload files retain their owners. |
| `brain/store-record-visibility.ts` | `core/brain/notes`. The reach projection uses the memory-page representation already owned there. |

The catalogue assigns a complete non-flat unit to exactly one module. Its `measure.py` resolves `core/state` by unit before considering flat-root groups. A pair of file patterns cannot split that unit.

Verify the R1 to R5 moves are merged, including importer rewrite and retirement of all incoming shim edges. The distinct pre-existing `core/store-migration/migrate.ts` remains. No caller can use a shim to supply a higher operation. Dormant R2 shims remain subject to R3 removal outside this change.

Storage's `core/state/machine-state.ts` settles ordinary lookups, including direct calls. Inventory peeks use layout without settling. Recheck adoption, seeding, backup restoration, retry, marker idempotence, conflict handling, writer exclusion and owner-only access before task 3.4 in Part 2 and again before the storage tasks of Part 3. Verify that `state-moves.ts` still calls `restrictToOwner` at the protected publication boundary. Preserve Windows protection and warning behaviour without threading temporary ACL callbacks through portable path callers.
Block the storage cut if the merged base lacks this contract.

#### Storage operations

| Importing files relative to `src/core/` | Mechanism |
| --- | --- |
| `store/appender.ts`, `store/content-write-gates.ts`, `brain/log.ts` | Storage reads device-local `repairs/requirements.json` directly and owns the mandatory batch gate, recorded restrictions and freeze enforcement. Repairs owns producing requirements. |
| `store/fold-preferences.ts`, `store/lane-fold-cache.ts` | Extract record-level interpretation of repair links and voids. Cached and full folds use the same interpretation. Repair selection stays with repairs. |
| `store/fold-setting-lists.ts`, `store/fold-settings.ts` | Separate persisted key grammar and value validation from schema and pulse features. A shared lower decoder owns the grammar storage enforces. |
| `store/operation-privacy.ts`, `store/read/preferences.ts`, `store/reference-privacy.ts` | Give record representation, expiry, prose extraction and reference identity a lower owner. Supply feature-specific lookup through a narrow operation. Preserve withholding on unresolved references. |
| `store/device-roster.ts`, `store/fresh-switch.ts`, `store/migration-availability.ts`, `store/store-only.ts` | Storage owns reading recorded switch and device facts. Migration consumes the same interpretation. |
| `store/process-lock.ts`, `migration-gate.ts` | Storage owns the recorded liveness decision. The existing process observations transfer to `core/machine` under the limited rule below. |
| `store/partition-leave.ts` | Supply board cleanup and digest-cache invalidation at their existing points. Preserve locks, refusal, recovery markers and removal order. |
| `store/state-digest.ts` | Require a topic contributor on `foldHashes`, `buildDigestBody` and `publishStateDigest`, including the streaming input selection below. |
| `store/store-location.ts`, `store/store-status.ts` | Return storage facts. `core/delivery` owns the assembled status and location report for both entries. |
| `state/layout.ts`, `state/surfaces.ts` | Storage owns layout names. Migration, maintenance and rewrite operations consume the same paths. |
| `brain/log-events-at-reach.ts`, `brain/log-jsonl.ts`, `brain/log.ts` | Extract persisted identifiers, event shapes and single-line sanitisation into lower code. Keep feature rendering and planning above storage. |

#### Mandatory write gate

Preserve the settling lookup used by `core/brain/freeze-marker.ts` when extracting the mandatory freeze check into storage. Resolve through `machineStateLocation` or `machineStateRoot` before reading `frozen.json`. A peek could miss a pending bare-vault, all-store or backup marker. Each must still block a direct write before any batch record lands, without importing policy or migration.

Use the relocated pure `compareVersions` operation and its parser in kernel `core/text/semver.ts`. Installation and requirement comparisons share that implementation. Until the kernel text door admits them, the requirement half of this gate stays in `core/repairs/requirement-gate.ts` as the first temporary storage exception below; the freeze half moves to storage now.
Storage owns the requirements path, decoding, applicable-kind selection and refusal needed by append. It imports neither `core/install` nor `core/repairs`. Introduce no module-level mutable cache.

Every nonempty `appendRecords` call checks the complete batch before target writes or clock advancement. A missing supplier cannot bypass enforcement because there is no optional supplier. Refuse the entire batch for an applicable blocked kind and preserve `StoreRequirementError`, its message, version ordering, stream and kind exemptions.

The existing `requirement-gate.ts` treats absence as no recorded requirement. `readJsonObject` returns null for unreadable or invalid data, `readKeptRequirements` skips malformed entries and `blockedFor` ignores incomparable versions. Preserve those established file semantics. Fail closed for applicable requirements and unavailable mandatory enforcement. Do not introduce a new refusal class for malformed historical data as part of this structural change.

#### Liveness and temporary host dependencies

Split both `src/core/store-migration/process-identity.ts` and `src/core/store-migration/holder-liveness.ts` by responsibility under Hypothesis 11. Put `identitiesNameTwoProcesses`, `HolderLiveness`, `holderLivenessOf`, `holderLiveness`, `HolderJudge` and `gateHolderLiveness` in storage. Give the decisions explicit probe inputs. Put `processStartIdentity` in `src/core/runtime/process-identity.ts` and `processAlive` in a separate signal-only leaf in `core/runtime` under `core/machine`. Keep identity caching, time bounds, PID reuse detection and indeterminate results. A cheap check probes only the PID. An exact check queries identity only for a live PID with a recorded start.

The checkpoint graph in `scripts/boundaries/graph.ts` gives 19 distinct source importers of the two old paths. Excluding the internal import from `holder-liveness.ts` leaves **18 callers**. Count each file once even if it uses both paths. The list below is relative to `src/`.

| Area | Caller files |
| --- | --- |
| `core/store-migration/` | `auto-removal.ts`, `auto-state.ts`, `auto-worker.ts`, `gate-state.ts`, `quiesce.ts`, `spill-map.ts` |
| `core/pulse/` | `outdated-facts.ts`, `outdated-marks.ts`, `trigger-run.ts`, `trigger.ts`, `watch-state.ts`, `watch.ts` |
| `core/brain/` | `anticipatory-queue.ts`, `dream-trigger/due.ts`, `dream-trigger/outcome.ts` |
| Other | `core/migration-gate.ts`, `core/store/process-lock.ts`, `mcp/stale-server.ts` |

Update all callers, affected tests, mocks, censuses and path references. Preserve the observation each caller already uses and its timing. Signal-only callers must never acquire identity queries. Delete both empty migration files after verifying zero remaining imports in both graph lists. Each original file splits between storage and host code. The one-to-one plan and single-target R2 shim of `scripts/relocate.ts` cannot express this extraction. Leave no forwarding file.

Limit storage access to the transferred host operations by caller and purpose.

| Storage caller | Existing access that may transfer to `core/machine` |
| --- | --- |
| `core/store/process-lock.ts` and `core/migration-gate.ts` | Supply only the existing signal and start-identity probes to the storage decisions, preserving cheap and exact paths. |
| `core/state/state-moves.ts` | Retain only the PR 2 transfer of `restrictToOwner` to `core/runtime/owner-acl.ts` for protected publication. |

Beside these two transfers storage keeps its existing host residue, the set `host` of the design measurement: 41 pairs on `main`, all to `core/machine`, such as configuration and platform directory reads. It is outside this change's cut, and Part 2 cannot remove it within its allowlist. Task 0.7 of Parts 2 and 3 records it by importer, target and imported names on the merged base of the part. Each part leaves it unchanged or smaller. A pair, importer, target or imported name outside that record and outside the two transfers fails.

Compare each resolved pair, symbol and use with its original caller and observation. Permit no new caller, observation, portable process launch, general host interface or baseline allowance. These are limits for undeclared storage. If the host policy or a declaration forbids either transfer, require the corresponding host injection first. Remove the lock and ACL edges as their respective host operations are injected, both before declaring `core/store`.

#### Digest and status assembly

The required topic contributor supplies topic record membership and the fingerprint of the topic fold over the covered records. The topic owner constructs it. Pass it explicitly through all three digest operations and through `readDigestInputs` and its record predicate. `isDigestFoldInput` currently calls `isTopicRecordKind`, so extracting only the final hash would leave a domain edge.

Storage retains cut calculation, shard selection, canonical hashing, older digest decoding, duplicate suppression and publication. Reject an absent contribution before publication. No global registry, optional default or silently empty hash is allowed.

`core/delivery` combines storage facts with view location, search summary, topic outcome, migration availability, migration report, cohort and relocation information. Both entries use this implementation. Supply machine observations and configuration from host assembly where required. Keep withheld private partitions and unavailable search distinguishable. If the planned `core/delivery/` root is created, register the unit in both catalogue forms.

#### OpenClaw reach

Require zero `core/serving` and zero `bun:ffi` in both OpenClaw M3 run-time reach and the rebuilt `openclaw/index.js`. Compare each `node:child_process` import and its callers with the corresponding PR 1 inventory and the merged base. Reconcile only the documented path changes. Reject every additional path, caller or use, including through a re-export or shim.

- M3 follows value and dynamic edges from all OpenClaw sources. The ACL path through `core/runtime/vault-path-field.ts` and `core/brain/secrets/envelope.ts` now ends at `core/runtime/owner-acl.ts`. The other existing source is `core/reliability/command-bridge.ts` through `core/config.ts` and `core/brain/skill-rewrite.ts`. The graph follows that file's import even when only the mode resolver is used. Keep the transferred identity leaf outside M3 reach.
- The Node bundle retains the ACL and start-identity imports only, now in `core/runtime/owner-acl.ts` and `core/runtime/process-identity.ts`. The build drops the command bridge's unused process import but includes the custody store via the recorded lazy `require` in `core/secret-resolver.ts`. M3 excludes that loading form and the type query. Keep the bridge's process import out of the bundle.

Shrink each limit as access disappears. End the corresponding lock and ACL permissions on host injection. Preserve liveness and owner protection throughout.

The physical storage unit and its other contributors are measured separately. Apart from the two bounded transfers, new storage dependencies may target storage or kernel code only.
Resolve every required higher operation before its first irreversible effect, including direct callers outside CLI and MCP.
No new process state, process launch, mutable registration table or general command interface goes into storage.

#### Temporary storage exceptions

Two storage-to-domain pairs need a prerequisite this change cannot provide. Each stays as a temporary exception, listed exactly, with the condition that ends it and the change that removes it. They are the only exceptions to the requirement on storage. No other pair, importer, target or imported name may join them, and no other storage-to-domain pair is tolerated.

| Pair relative to `src/core/` | What it takes | Why it stays | End condition | Removed by |
| --- | --- | --- | --- | --- |
| `store/appender.ts` to `repairs/requirement-gate.ts` | `assertKindsAllowed`, the mandatory batch check of append | Storage can own the requirements reader and the refusal only with the pure version comparison in kernel code. `relocate-serving-and-migration` left `compareVersions` and its parser in host `core/install/semver.ts`, because the `core/text` door admits `nearestName` and `normalizeForDedup` alone. Importing the host comparison from storage would add a host pair outside the recorded residue, and a second copy would split the one implementation installation and requirement comparisons share. | The kernel text door admits the version comparison and its parser. | `kernel-door-sweep` |
| `store/partition-leave.ts` to `board/session-paths.ts` | `clearSessionPaths`, which `purgeLostBoardHtml` calls to drop the board's index of transcript paths | `leavePartition` takes the board's cleanup as a required operation, but the board, the view and the dream owner gate also call `purgeLostBoardHtml`. `core/board` imports `core/dream`, so the gate cannot take the board's cleanup without closing a module cycle, and threading it through every caller of the gate reaches 27 call sites in 20 files. | The cycle between the board and the dream is cut, so the dream owner gate can take the board's cleanup from the board. | `cut-remaining-cycles` |

While an exception lasts, the requirement gate keeps the file semantics and refusal of "Mandatory write gate", and `leavePartition` keeps the order and recovery of its existing removal. `tests/core/architecture/dependency-direction.test.ts` lists both pairs in `PENDING_STORAGE_PAIRS` and requires the storage pairs under corrected ownership to equal that list exactly, so an added pair fails and so does a listed pair that left without its entry. Their module cut lines stay in `boundaries/cycle-cuts.jsonl` until the import goes. The change that meets an end condition removes the import, its entry in `PENDING_STORAGE_PAIRS` and its cut line together, and the requirement on storage then holds without exception. A pending exception does not block the archive of this change.

### Decision 3. Diagnostics

#### Shared facts and repair

Keep `DIAGNOSTIC_SIGNALS`, `resolveSignal`, pure signal descriptions, issue codes, naming contracts and consent types separate from the repair driver in `core/brain/diagnostics.ts`. Retain these portable facts in `core/brain/policy` in narrowly scoped files. Keep their dependencies below the consumers and free of doctor, health, repair execution and host imports.

Verify the shared `*_CODE` definitions remain in lower leaf files. Check the collision code and command from `entities/canonical.ts` and the ordering of the split registry fragments. Both sides consume the definitions. The registry never imports a check.
Preserve the literal rule documented in `diagnostics.ts`. `tests/core/brain/doctor-exit-census.test.ts` follows imports of code constants and scans their source for literal findings. Keep code declarations separate from the registry table. Preserve the literal entries for `recall-channel-silent`, `recovery-point-stale` and `vault-frozen` and the existing census coverage.

Retain `core/brain/diagnostics.ts` as the live repair driver. Its public `planRepair` and `applyRepair` operations are composition-only bindings. Bind them alongside the doctor provider in explicitly identified CLI and MCP assembly files. Pass narrow operations to command and tool handlers. No other product consumer imports the driver, including for types or constants. A binding file may also take the types of the bound operations' options and results by name. Today `src/cli/brain/verbs/doctor.ts` imports `applyRepair` and the type `RepairOutcome`, and `src/mcp/brain/health-tools.ts` imports `applyRepair` and `doctorIssueRefs`. The permanent assertion names each permitted name per file.
The doctor door never forwards `../diagnostics.ts`. The driver remains reachable without a D3 violation or a dead source file.

Preserve supplied findings, bounded reads, preview, unsupported findings, consent, identity checks, refusal, application and verification. A supplied findings list avoids another scan. A missing repair binding is an error.

#### Doctor ownership and consumers

The diagnostic implementation includes the concrete doctor and health checks and the repair driver. The planned doctor owner includes `core/brain/doctor*.ts`, `core/brain/doctor/`, `core/brain/health/` and `core/brain/diagnostics.ts`.

Retain the correction of `core/brain/status.ts` from `core/brain/doctor` to `core/delivery` in both catalogue forms. Follow the embedding policy load to the ISO time parser and check the complete status path. It imports none of `doctor.ts`, `doctor/`, `health/` or `diagnostics.ts`. The prerequisite withheld the relocation of the parser to `core/text/iso-time.ts`: the `core/text` door exposes only `nearestName` and `normalizeForDedup`, a wider door is a change of the `kernel-doors` contract, and a relocation runs the three steps of R3, each in a pull request of its own that holds nothing else (R1). A change of its own carries the door and the relocation. Until its rewrite step lands, `core/brain/health/iso-time.ts` is the one file of the planned doctor owner the status path loads, and the seven pairs to it are held as an exact pending list, as Part 1 of `tasks.md` states. It already implements operational status for `brain_context`, `second_brain_status` and `o2b://status`.
Keep its implementation in place and preserve the existing exports through `core/brain/index.ts`. Do not duplicate its body to satisfy a stale ownership assignment.

The separate installation doctor in `core/doctor.ts` belongs to `core/install`. Apply Decision 1 to its launcher check.

No other core owner imports the planned doctor owner. Entry assembly alone may bind the public check providers and repair operations.
Use `core/brain/doctor/index.ts` for explicitly named provider implementations belonging to that unit. Before declaration apply the same ownership and naming rules. Internal imports of one owner and tests of its contract are distinct from incoming product dependencies.

| Present consumers or shared operation | Cut |
| --- | --- |
| Digest, operator snapshot, trigger scan and trust summary | Receive the report or a narrow operation that runs the requested pass with the original options. Preserve on-demand execution. |
| Vitals, health baseline, policy, search and preference transactions | Finish semantic detection. Use the kernel ISO parser and `core/brain/lifecycle/edit-history.ts` under rules. Supply the local lock location from the host. |
| Observed use, tensions and write advice | Take the stance primitives, the note contradiction detector and the write-time advisory from their places under "Rows the first change handed over". |
| Orphan repair, page lint, stale dependency and migration outcome | Keep the stale-dependency join and the legacy permission conflict predicate that the first change lowered. Take the sweep reads, record readers and orphan predicates from their places under "Rows the first change handed over". Checks and features use one definition. |
| Next steps, notes, CLI, MCP and installation | Consume the lower issue codes, signal descriptions, naming and consent types. Receive repair operations explicitly where requested. Take `doctorIssueRefs` from `core/delivery`. |
| `lessonsBlockStates` in `doctor/lessons-block-check.ts` | Expose readiness through a narrow composition-supplied operation. Share the state vocabulary below the check where needed. Preserve managed-file order, approval filtering and empty rows for a damaged ledger. |
| `core/brain/index.ts` and status consumers | Retain the single operational status implementation assigned to `core/delivery`. |

#### Rows the first change handed over

The first change left seven measured pairs, each held by a dependency its inventory names. Cut all seven here, first in Part 1. None needs an exception. Every destination below is an existing or planned unit, comes before each of its importers in the catalogue order and takes only dependencies its module already measures or a kernel module above it. No new file lies in a flat root.

| Pair, both paths under `src/` | Cut | Removed with it |
| --- | --- | --- |
| `core/brain/link-graph/orphan-repair.ts` to `core/brain/doctor/orphan-session-check.ts` | Extract `collectKnownSessionIds`, `scanOrphanedSessionRefs` and `signalFoldGap` with the types, constants and private helpers they use into `src/core/brain/link-graph/session-refs.ts`. They read `readLogSnapshot` and the sweep reads from the places in the next table. `orphanSessionCheck`, `ORPHAN_SESSION_REF_CODE` and `ORPHAN_SESSION_REPAIR_COMMAND` stay in the check, which imports the predicates downward. | The type-only pairs from `orphan-repair.ts` to `doctor/report.ts` and `doctor/unreadable-path.ts`. |
| `core/brain/page-lint.ts` to `core/brain/doctor/records.ts` | Import `collectAllBasenames` from `src/core/brain/notes/record-reads.ts`. | None. |
| `core/brain/stale-dependency.ts` to `core/brain/doctor/records.ts` | Import `readAllRetiredRecords` from `src/core/brain/notes/record-reads.ts`. | None. |
| `core/brain/observed-use.ts` to `core/brain/health/contradiction.ts` | Import `DEFAULT_NEGATION_MARKERS`, `deriveNoteStance` and `stanceJudgeable` from `src/core/brain/policy/stance.ts`. | None. |
| `core/brain/tensions.ts` to `core/brain/health/contradiction.ts` | Import `detectNoteContradictions` and its three types from `src/core/brain/policy/stance.ts`. | None. |
| `core/brain/write-advisory.ts` to `core/brain/health/contradiction.ts` | Own `adviseOnIncoming` as described under "Write advice". | None. |
| `mcp/brain/brief-view-tools.ts` to `core/brain/diagnostics.ts` | Import `doctorIssueRefs` from `core/delivery` as described under "Finding references". | The `doctorIssueRefs` import of `mcp/brain/health-tools.ts`, which keeps only its `applyRepair` binding. |

The sweep helpers split as follows.

| Code today | Destination |
| --- | --- |
| In `doctor/unreadable-path.ts`: `SweptPath`, `SWEEP_ORIGIN`, `SweepOrigin`, `readSweptDir`, `readSweptFile`, `reportSweptFailure`, `reportSweptSkip`, `forwardSweepNotices`, `sweptFailureReason` and `sweptFailurePath`. All of `doctor/uncertain-stream.ts`: `pushUncertain`, `uncertainStream`, `UncertainAdmission`, `UNCERTAIN_MAX_PER_CODE`, `CLAUSE_SEP` and the private `AdmittingUncertainStream` and `countFor`. The entry shape of `DoctorUncertainEntry`. | The new file `src/core/integrity/swept-read.ts` in the declared kernel module `core/integrity`, beside the degradation vocabulary these reads report in. It imports only `node:fs` and `./degradation.ts`, so `allow` stays empty. The admitting stream depends only on the entry shape. Export the public names explicitly through `src/core/integrity/index.ts`. Consumers outside the module import the door, among them `core/brain/doctor.ts` for `uncertainStream` and `UncertainAdmission` and the thirteen other doctor files that import `pushUncertain` today. `doctor/report.ts` keeps `DoctorUncertainEntry` as a type alias of the moved shape. `doctor/unreadable-path.ts` keeps `sweptPathWarning` and its spelled code. The declaration stays the unannotated `const VAULT_WALK_ENTRY_SKIPPED_CODE = "vault-walk-entry-skipped";` and `sweptPathWarning` keeps `code: VAULT_WALK_ENTRY_SKIPPED_CODE`. The return type of `sweptPathWarning` becomes `DoctorIssue & { readonly code: DegradationCode }`, with `DegradationCode` imported type-only from the `core/integrity` door, so a spelling the vocabulary does not hold still fails the build after `reportSweptSkip` leaves. `swept-read.ts` spells its own copy, pinned by `degradationNotice`. Delete the emptied `doctor/uncertain-stream.ts` without a shim after both graph lists show no importer. The CLI doctor verb then takes the sweep reads from `core/integrity`, which removes its pair to `doctor/unreadable-path.ts`. |
| In `doctor/records.ts`: `readAllRetiredRecords`, `readLogSnapshot`, `collectAllBasenames`, `RetiredRecord`, `LogRecord`, `LogSnapshot`, `UnreadableLogDay` and the listing helper, context helper and record constants they share. | The new file `src/core/brain/notes/record-reads.ts` in `core/brain/notes`, the lowest planned module that holds their inputs: memory pages in notes, preference and retired parsing in rules, log days in storage and the sweep reads in `core/integrity`. `doctor/records.ts` keeps the pass-only readers `readAllPreferenceRecords` and `readAllLogRecords` with `PreferenceRecord` and imports the shared helpers downward. Remove the re-export of `collectAllBasenames` from `core/brain/doctor.ts`. Every importer takes the moved names from the new file directly, and no doctor file forwards them. |

Neither helper file can move whole. A mechanical move of `doctor/records.ts` before the sweep reads leave the doctor would give `core/brain/notes` an import of the doctor. Each file keeps a genuine doctor responsibility, and the stream joins the sweep reads because those reads write into it and a lower module cannot import the doctor. The one-to-one plan and single-target R2 shim of the relocation tool cannot express this split, as with the liveness split in Decision 2. Preserve throwing reads without a sweep sink, uncertainty with a sink, admission through `uncertainStream(admit)`, the absent-root rule, discovered-path races, name order, the per-code cap and clause merging. Keep the census coverage of `vault-walk-entry-skipped` in `tests/core/brain/doctor-exit-census.test.ts` unchanged.

The code is pinned on the return type, not on the declaration. The census reads hoisted codes with `CONSTANT_CODE_RE`, which matches only `const <NAME> = "<literal>";`, and resolves each `*_CODE` value against the same unannotated shape. A `: DegradationCode` or `satisfies DegradationCode` on that line would drop `vault-walk-entry-skipped` from both scans and fail two census tests. A separate statement such as `void (VAULT_WALK_ENTRY_SKIPPED_CODE satisfies DegradationCode);` would also keep the line intact. The return type is chosen because it pins the code where the finding is built, needs no statement that exists only for the type checker, and its one caller accepts it: `core/brain/doctor.ts` spreads the result into an issue with `severity: "error"`, and an intersection whose `code` is narrower than the `string` of `DoctorIssue` stays assignable to `DoctorIssue`. A misspelt literal then fails as an assignability error to `DegradationCode` on the return of `sweptPathWarning` in `doctor/unreadable-path.ts`.

Two censuses key on the split files. `tests/core/architecture/log-reader-census.test.ts` lists `core/brain/doctor/orphan-session-check.ts` and `core/brain/doctor/records.ts` in one row group as log readers, class `computation`, reason `D2, settled rows`, and `tests/core/brain/continuity/reader-census.test.ts` keys a reason on `src/core/brain/doctor/orphan-session-check.ts`. Move each row to the file that now performs the read, with its classification and reason unchanged. `doctor/records.ts` keeps no row. Its only call the census counts is `storeLogDays` inside `readLogSnapshot`, which moves to `notes/record-reads.ts`, and `readAllLogRecords` calls only `readLogSnapshot`, a name `LOG_READER_NAMES` does not hold. A row left on `doctor/records.ts` fails the test that no table key outlives the call it classifies. Task 4.5c moves that row to `core/brain/notes/record-reads.ts`. Task 4.5d moves the rows of `orphan-session-check.ts` to `core/brain/link-graph/session-refs.ts`: its continuity read sits in `collectKnownSessionIds` and its store log read in that function's private helper, and both leave with it. The shared row group then names `core/brain/link-graph/session-refs.ts` and `core/brain/notes/record-reads.ts`.

#### Stance table

Relocate the stance table with its primitives. This is decided. Move `DEFAULT_NEGATION_MARKERS`, `STANCE_SCRIPTS`, the letter pattern, the bounded coverage memo, `stanceJudgeable`, `deriveNoteStance`, `extractSpan`, `detectNoteContradictions`, `NoteForContradiction`, `NoteContradictionFinding` and `DetectNoteContradictionsOptions`, with their comments and unchanged, into the new file `src/core/brain/policy/stance.ts`. `health/contradiction.ts` keeps `detectContradictions` and its types for `health/reconcile.ts`. `health/thesis.ts` imports the primitives downward. The coverage memo is keyed by the contents of a marker set and holds no vault, store or identity value.

The destination must come before both consumers in the catalogue order and already measure both inputs, `core/text` for `tokenise` and `findSimilarPairs` and `core/paths` for `BrainSignalSign`. Observed use lies in `core/audit` and tensions in `core/claims`. Of the modules before `core/audit` that measure both, `core/store` and `core/brain/secrets` have no subject in prose. `core/brain/policy` already holds the defaults the contradiction checks share, such as `BRAIN_HEALTH_DEFAULTS`, and the lower signal facts of the first change. Kernel `core/text` was rejected: the stance sign is the `BrainSignalSign` vocabulary of `core/brain/types.ts`, planned for `core/paths`, which comes after `core/text` in the catalogue order, and a second copy of that vocabulary would give one fact two owners. `core/brain/sign.ts` was rejected because its header states that polarity never comes from inspecting text.

`tests/core/no-named-language.test.ts` holds one entry on `ALLOWED` for `src/core/brain/health/contradiction.ts`. Carry it to `src/core/brain/policy/stance.ts` by changing its `path` alone. Its rule `naming`, its count 32 and its reason stay as written. After the move the new file holds exactly those 32 hits and `health/contradiction.ts` holds none. No other entry, set or test of that file changes. The test still fails on a hit in any file not on the list, including the old path.

#### Write advice

`adviseOnIncoming` scores with `findNearDuplicates` from `core/brain/near-duplicate.ts`. The catalogue assigns that file to `core/search` through the pattern `core/brain/near-duplicate*.ts`, which neither `core/brain/notes` nor `core/audit` may import. The file imports only `jaccard` from `core/brain/similarity.ts`, a `core/text` file, and its header describes a pure kernel that never reads the vault, a vector or a model. The embedding variant `core/brain/near-duplicate-vectors.ts` imports the search store and stays in search.

Correct the assignment in both catalogue forms. Narrow the search pattern to `core/brain/near-duplicate-vectors.ts` and assign `core/brain/near-duplicate.ts` to `core/text`. Record the reason, the measured dependency and the effect on the original pairs, as for the corrections in Decision 2. The correction also turns the existing import from `core/brain/retire-siblings.ts` in `core/rules` into a downward one and retires its module cycle cut.

Then move `adviseOnIncoming` with `IncomingConflictEvidence`, `IncomingConflictAdvisory`, `AdviseOnIncomingOptions` and the projection `PreferenceForContradiction` into `src/core/brain/write-advisory.ts`, its only product consumer, owned by `core/brain/notes`. It reads `findNearDuplicates` and `READ_ALL_REFS` from the corrected kernel file, `tokenise` from `core/brain/similarity.ts`, `BRAIN_HEALTH_DEFAULTS` from `core/brain/policy.ts` and `BRAIN_PREFERENCE_STATUS` from `core/brain/types.ts`. Notes may import all of these owners. `health/contradiction.ts` and `health/reconcile.ts` take the projection through a downward type-only import. The write-time advisory and the batch detector keep one threshold.

#### Finding references

`doctorIssueRefs` in `core/brain/diagnostics.ts` lists the artifacts one finding names. Its inputs are the naming contract in `core/brain/policy/signals/naming.ts`, `recordRefs` of `core/brain/log-events-at-reach.ts` in storage, `extractId` of `core/brain/temporal/period-common.ts`, the rich wikilink parser of `core/brain/link-graph/parse-wikilink.ts`, path containment from `core/path-safety.ts` and the type `ArtifactRef` of the unclaimed `core/brain/artifact-ref-view.ts`. The first change's inventory records that no unit below the entry holds all of them. `core/delivery` does. It owns `extractId` and already measures `core/brain/link-graph`, `core/store`, `core/brain/policy`, `core/fs` and `core/search`, which the unclaimed type file imports.

Move `doctorIssueRefs` and its private `vaultRelativeOrSelf` unchanged into the new file `src/core/brain/render/finding-refs.ts`. Import `extractId` from `core/brain/temporal/period-common.ts`, a file of the same module `core/delivery`, so the cut holds before or after the storage work. If Part 3 lowers `extractId` under Decision 2, Part 3 rewrites this importer with the others. `diagnostics.ts` imports the projection downward for `applyRepair`. `brief-view-tools.ts` and `health-tools.ts` import it from the new file. Update the path in the header of `core/brain/policy/signals/naming.ts`. Report the unclaimed `artifact-ref-view.ts` endpoint separately under Decision 4.

#### Three registered passes

Assemble three distinct ordered check sets. The first change recorded their membership, order and failure policy in `tests/fixtures/doctor-passes/recording.json`: 70 checks in the full pass, 36 in the archived-tree pass and 17 in the store-only pass. Verify that recording against the merged base before extraction and compare with it. Do not record it again.

| Pass | Reference and behaviour |
| --- | --- |
| Full vault | `DOCTOR_CHECKS` in `core/brain/doctor.ts`, with the existing discovery, log and separate semantic-health stages. |
| Store-only | `STORE_SIDE_CHECKS` in `core/brain/doctor/store-side-pass.ts`, with the existing store context and no vault-only checks. |
| Archived tree | `runArchivedTreePass` in `core/brain/doctor.ts`, in the exact sequence `[...STORE_RECORD_CHECKS, ...ARCHIVE_VAULT_CHECKS, ...STORE_SIDE_CHECKS, migrationCheck]`. No log scan or semantic-health pass. |

Preserve collection before duplicate detection, `failSoft`, structural error propagation, the uncertain stream, trust computation, instruction warnings, verification counts, reach and suppression of seen-recording.
An unreadable root, absent root, archived tree, missing vault and store-only installation keep their distinct paths.

Establish a composition-time registration split for the six installation and machine checks identified by Hypothesis 15. Preserve their positions in each eligible pass and allow host assembly to supply them independently. Their implementations and existing host dependencies remain in `src/core/brain/doctor/` until the dedicated R1 relocation to `core/install`. Do not introduce new host imports into portable checks.
Vault checks receive resolved settings, git observations and local paths as needed.

Registration belongs to the assembled operation. Repeated assembly cannot accumulate checks. Loading a module must not register a check by side effect.

### Decision 4. The graph and the baseline

Check every resolved source pair in every kind defined by the conventions. Use exact repository-relative paths with forward slashes on every platform.
Compare letter case exactly. A wrong-case relative import is an extraction error even on a case-insensitive file system.
Follow recognised shims and forwarding exports when checking the effective owner. A new intermediate file cannot disguise a forbidden dependency.

The raw command also prints a forwarding edge from a dormant storage shim to its new domain target. Report every such edge separately. Use the validated mapping from `scripts/boundaries/shims.ts` to attribute the relocated implementation to its actual owner. A validated, unreferenced R2 forwarder has no storage implementation of its own. Exclude only its own forwarding edge from effective counts. Any actual importer is followed to the final target and checked, including for R4. A malformed or chained shim fails. Never exclude a directory. Check backslash relative specifiers before dropping external targets.

Save both the original ownership mapping and the corrected mapping. Apply only the explicit corrections in Decisions 2 and 3, including the `core/brain/near-duplicate.ts` correction under "Write advice", and the completed prerequisite relocations to the comparison base. Report each affected pair under both mappings. Freeze all other existing owners for the comparison.
Classify new destinations before accepting a cut. Check the combined graph again against the final catalogue.

| Set | Required final result | Part that closes it |
| --- | --- | --- |
| Entry directions | Zero `core->entry` and `openclaw->mcp` pairs. Entry-to-entry pairs must match the active Decision 1 list exactly. Check every import kind and use for each pair. Reject any unlisted pair even if its Y2 record remains. | 2 |
| `unit`, `rest` | No effective storage-to-domain pair under corrected ownership other than the two temporary storage exceptions of Decision 2, listed exactly. Account separately for every validated dormant shim. | 3, after the liveness pairs leave in Part 2 |
| Storage host observations | Only the existing residue of the set `host` recorded in 0.5 and 0.7, unchanged or smaller, and the documented lock and ACL transfers of Decision 2. Reject an additional pair, observation, caller or unrelated replacement. | 2 |
| `doctor-core` | No incoming pair from a different core owner. | 1, apart from the four pairs to the ISO time parser, which leave at the rewrite step of its relocation and are asserted absent in Part 3 |
| `doctor-cli`, `doctor-mcp` and any other entry-to-doctor pairs | Only explicit composition bindings to public check providers and the selected repair operations. | 1, apart from the three entry pairs to the ISO time parser, which leave with the four core pairs |
| `signals` | Report all raw pairs targeting `core/brain/diagnostics.ts`. The forbidden subset excludes only the named composition bindings to `planRepair` and `applyRepair` and must be empty. | 1 |

Each part adds the permanent assertions of the sets it closes and keeps those of earlier parts. Part 3 runs all of them on the final tree.

Record the permitted binding files and imported names explicitly in the permanent assertion. Inspect import forms and names as well as resolved pairs. The graph records pairs, kinds and forms but no imported names, so the assertion reads the import declarations of each binding file, including type-only names. A new import of a private symbol from an already permitted target fails.
Neither a wildcard exemption for an entry directory nor a blanket exemption for `diagnostics.ts` is allowed.

Accept each of the seven handed-over rows by four exact observations. The pair is absent from the output of the design measurement program. `bun run boundaries:cycles -- --json` lists no cut for it. Where `boundaries/cycle-cuts.jsonl` holds a module cut for the pair, the shrink removes that line. `tests/core/architecture/dependency-direction.test.ts` holds the pair in a second list `HANDED_OVER_PAIRS`, written relative to `src/` like `RETIRED_PAIRS`, and asserts that `retiredPairsPresent(graph, HANDED_OVER_PAIRS)` is empty. That list holds nine pairs: the seven rows and the two type-only pairs from `core/brain/link-graph/orphan-repair.ts` to `core/brain/doctor/report.ts` and `core/brain/doctor/unreadable-path.ts`. Assert its length is 9. `RETIRED_PAIRS`, its documentation as the twenty entry pairs the first change retired and its length assertion of 20 stay unchanged. The pair from `core/brain/retire-siblings.ts` to `core/brain/near-duplicate.ts` is not frozen: the import stays and only its owner changes. Six rows have a cut line today. The brief view row has none, being an entry-to-core pair. The companion pairs from `orphan-repair.ts` to `doctor/report.ts` and `doctor/unreadable-path.ts` and the pair from `core/brain/retire-siblings.ts` to `core/brain/near-duplicate.ts` lose their cut lines too. `bun run boundaries:report -- --json` cannot show any of these pairs. It prints counts, and its direction faults are top-directory pairs. Use it only to confirm that `directionFaults` is unchanged by these cuts and that `cuts.listed` falls by the number of retired cut lines.

Verify cumulative removal of the Y2 records for all 3 `core->cli` pairs, the `openclaw->mcp` pair and the 30 `cli->mcp` pairs outside the Decision 1 list. Of the three listed pairs, retain only the existing Y2 records for pairs still present and permitted. Remove any D1, R4 or counted records that cease to apply.
The first change removed 20. PR 2 accounts for the other 14 outside the list: 13 at its rewrite and the `src/mcp/profiles.ts` pair with its profile cut. Compare this change with the merged base separately. For Decisions 2 and 3 remove corresponding records where they exist and retire the corresponding cuts from the cycle list.
An undeclared storage-to-domain or core-to-doctor edge need not have a B1 record. Never manufacture one to record its removal.
Compare records by rule and resolved pair or file count. No addition, increased count, replacement allowance or new forbidden cycle is permitted.
Use permanent graph assertions for cuts the general gate cannot yet enforce. A smaller total alone proves none of them.

### Decision 5. Change boundaries

Retain any genuine responsibility left after extraction. Decision 2 exhausts both liveness files through a two-way split and removes them in Part 2. Decision 3 splits `doctor/unreadable-path.ts`, `doctor/records.ts`, `doctor/orphan-session-check.ts` and `health/contradiction.ts`, each of which keeps a doctor responsibility, and merges the emptied `doctor/uncertain-stream.ts` into the sweep reads. A whole-file relocation is subject to R1 to R5.
The mechanical relocation, its shim and the later importer rewrite are distinct steps. Do not combine a whole-file relocation with this non-mechanical change.
The indispensable relocations were performed with the relocation tool in the prerequisite change. Never simulate one with a copied file or an unrecognised shim.
The migration prerequisite precedes the storage cut. The six installation and machine checks retain their current physical locations throughout this change.

Use existing doors. Add no declaration merely to obtain a baseline allowance. Update an existing declaration and its catalogue row together where its actual dependencies change.
For new units and ownership corrections, update measured `allow` and remaining `intended` dependencies for every affected row. Remove a dependency from `intended` when it becomes measured. Never encode a forbidden layer direction as an allowed dependency.

### Decision 6. Evidence

| Contract | Positive case | Case that must expose a fault |
| --- | --- | --- |
| Graph | Allowed downward import, internal check import, named composition binding and permitted Decision 1 imports | Each forbidden direction, private binding, type-only and unlisted dynamic pair, eager use, listed pair with no import, re-export, shim, wrong case and a replacement pair with a falling total |
| Serving | Direct and installed routes, tool-call, ordinary and restricted scope, stdio and HTTP, shared handover and drain | Missing registration, invalid scope, refused authentication, occupied lock, failed probe and malformed tool arguments |
| Storage | Reopen, ordinary append, topic digest, independent stores, automatic settlement and compatible upgrade | Mixed blocked batch, freeze, voided repair, incomplete cut, missing contributor, withheld reference, live lock and interrupted cleanup |
| Diagnostics | All three ordered passes, repeated assembly, independent stores, operational status and repair preview | Missing, duplicated or reordered check, unwanted archive scan, soft and structural failures, unreadable root and private finding |
| Existing guards | Original snapshots, smoke inventory, golden fixtures, upgrade results, live plugin schemas and installable package | Synthetic changed surface, broken load, changed stored field, incompatible upgrade, skipped live schema test and missing package path |

Use temporary roots and synthetic inputs for every adverse case. Reuse an existing negative test where it proves the exact failure.
Do not edit tracked code or recorded expectations to demonstrate a failure.

### Decision 7. Three pull requests

The earlier estimate of 170 to 215 changed files does not survive a recount on `main`. Two parts of the work can be counted from the import graph and the test imports today. The seven handed-over rows reach 77 paths: 49 source files including the five new files and the deleted stream file, 25 tests, both catalogue forms and the cut list. The liveness split reaches 52 paths: the 18 callers, the two files it deletes and the three it creates, and 29 tests. The rest is estimated from the rows of Decisions 1 to 3 and their callers, and each part measures it again at its start. Deliver the change as three parts of one change, in this order.

| Part | Content | Sets it closes | Changed files |
| --- | --- | --- | --- |
| 1. Shared doctor helpers and registered diagnostics | Decision 3 whole. The seven handed-over rows come first, with the `core/brain/near-duplicate.ts` correction and the carried guard entry, then the three registered passes, readiness, the remaining doctor consumers and the repair bindings. | `doctor-core`, `doctor-cli`, `doctor-mcp`, `signals`, `HANDED_OVER_PAIRS` and the nine cut lines | 77 measured for the rows, the published path list, two bookkeeping files and up to two feature catalogue files, and about 30 to 45 for the passes and bindings: about 110 to 125 |
| 2. Entry and host | Decision 1 whole. From Decision 2 the liveness split with the bounded lock and ACL transfers and the OpenClaw reach. | Entry directions, storage host observations, the three liveness pairs and the OpenClaw reach | 52 measured for the liveness split and about 35 to 55 for the serving door, the entry assertions, the bundle and the package list: about 90 to 110 |
| 3. Storage operations | Decision 2 without the share of Part 2: ownership corrections, storage operations, the mandatory write gate and digest and status assembly. The final combined assertions and the archive. | `unit` and `rest`, then every set on the final tree | About 75 to 110 |

At this recount three parts average about 100 files each, so none of the orders below keeps every part under 90. This split keeps the largest part as small as the dependencies allow and keeps each part to one concern.

Each part is one pull request. It starts on `main` after PR 2 and every earlier part have merged, has its own tasks and acceptance in `tasks.md`, ticks its own boxes, runs the full gate and records its actual changed files. The change stays active through Parts 1 and 2, and Part 3 archives it. No part changes the version or the changelog.

#### Order

Two orders were proposed: composition and storage first with diagnostics whole second, so that `render/finding-refs.ts` meets `extractId` at its final home on the first try, or the handed-over rows first with everything else second. The code decides between them as follows.

1. The handed-over rows go first, inside the diagnostics part. Three original pairs fall out of the sweep-helper move: `cli/brain/verbs/doctor.ts` to `doctor/unreadable-path.ts`, whose only names are moved sweep names, and the two type-only pairs from `link-graph/orphan-repair.ts`. The diagnostic sets cannot close while any of the seven rows exists, so the rows and the rest of Decision 3 belong to one part, rows first.
2. The rows need no storage work first. `extractId` lives in `core/brain/temporal/period-common.ts`, which `core/delivery` owns as it owns `core/brain/render/`. If Part 3 lowers it for the storage reads of `core/store/reference-privacy.ts` and `core/brain/log-events-at-reach.ts`, Part 3 rewrites one import line in `finding-refs.ts`. That is an importer rewrite, not a relocation.
3. Composition and storage together are neither one part's size nor free of the doctor. The liveness split alone holds 52 files. Storage contract changes can reach doctor files: `doctor/store-check.ts` imports `core/store/state-digest.ts`, `doctor/device-state-check.ts` imports `core/store/store-location.ts`, `doctor/migration-check.ts` imports `core/store-migration/migration-records.ts` and `doctor/repairs-check.ts` imports `core/repairs/requirement-gate.ts`. These are ordinary edits. With Part 1 first they run against the diagnostic assertions already in place.
4. The work after the handed-over rows is still above target, so it splits again between storage and the rest. The liveness split goes with the entry work. The OpenClaw reach check of task 2.5 closes with the liveness split, and both concern host operations. Part 3 can then demand an empty `unit` and `rest` with no list of tolerated pairs, because the three liveness pairs, `core/store/process-lock.ts` to both migration files and `core/migration-gate.ts` to `core/store-migration/holder-liveness.ts`, leave in Part 2.

#### No part needs a relocation of a later part

- Part 1 creates `src/core/integrity/swept-read.ts`, `src/core/brain/notes/record-reads.ts`, `src/core/brain/link-graph/session-refs.ts`, `src/core/brain/policy/stance.ts`, `src/core/brain/render/finding-refs.ts` and, where task 0.7 names it, `src/core/brain/doctor/index.ts`, and deletes `src/core/brain/doctor/uncertain-stream.ts`. Parts 2 and 3 move none of them. Part 1 reads nothing Parts 2 and 3 produce.
- Part 2 splits the two liveness files into `core/store` and `core/runtime` and deletes them. Part 3 moves none of the new files. Part 2 reads only the results of PR 2.
- Part 3 is last.
- The parts share ordinary edits only: `tests/core/architecture/dependency-direction.test.ts`, both catalogue forms, the baseline partitions and the cut list in every part, `src/cli/dispatch.ts` and `src/mcp/tools.ts` in Parts 2 and 3, and in Parts 1 and 3 the doctor files storage contracts reach and the importers of `extractId`. A later part starts from the merged earlier part and treats these files through "Shared files" in `tasks.md`.

Each part reconciles the original pairs it removes. Part 1 takes the seven rows and the original doctor and `signals` pairs, Part 2 the entry rows and the three liveness pairs, Part 3 the remaining storage pairs and then all 75 on the final tree.

### Shared-mode test environment

Run from the repository root with dependencies present. Start with a fresh temporary home and private XDG directories, `CI=true` and all Open Second Brain variables unset. The clean environment drops any inherited long `TMPDIR`. Use the shortest absolute directory `mktemp` returns inside that environment, `mktemp -d -t XXX`: the test preload and the shared tests each nest a folder below `TMPDIR`, and with the default template the socket a process that handed over moves to passes the limit, so the hand-over closes its listener and the handed-over cases fail. The forwarder ignores relative temporary paths. A nested root can push Unix socket paths past `SOCKET_PATH_MAX_BYTES` (103 bytes) and cause `connect EINVAL`.

```sh
env -i PATH="$PATH" CI=true sh -ec '
  short=$(mktemp -d -t XXX)
  export TMPDIR="$short"
  export HOME="$short/h" XDG_CONFIG_HOME="$short/c" XDG_DATA_HOME="$short/d"
  export XDG_STATE_HOME="$short/s" XDG_CACHE_HOME="$short/k" XDG_RUNTIME_DIR="$short/r"
  mkdir -m 700 "$HOME" "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" "$XDG_STATE_HOME" "$XDG_CACHE_HOME" "$XDG_RUNTIME_DIR"
  TMPDIR="$short" bun test tests/mcp/shared/forwarder.test.ts tests/cli/shared-doctor.test.ts tests/cli/shared-update.test.ts
  TMPDIR="$short" bun test tests/mcp/shared tests/cli/shared-doctor.test.ts tests/cli/shared-update.test.ts
'
```

Run other test commands in place of the two test lines in this block. For the full suite use `TMPDIR="$short" bun run test`. Discard the temporary directory after the run. Keep socket naming, the limit, assertions and skips unchanged. Investigate any failure that persists with the short path.

## Risks / Trade-offs

A source import can disappear while the operation it supplied disappears with it. Exercise every production route as well as the injected operation.
A registration introduced too high can lose a direct storage caller. Exercise the lowest public write boundary independently.
An extra eager import can change start-up without changing a snapshot. Retain the lazy-entry and fresh-process tests.
A catalogue correction can conceal a real dependency. Retain both ownership mappings and account for every original pair. The `core/brain/near-duplicate.ts` correction holds only while that file imports nothing outside `core/text`.
The full catalogue cut can exceed the file estimate. Report actual scope and the reason for the difference for each part.
A part can leave the tree between two parts with a set closed by a later part still open. Each part asserts only the sets it closes and keeps earlier assertions, so no intermediate state needs a tolerated list.
A temporary exception can outlive its condition or hide a new pair. The two storage exceptions of Decision 2 are listed exactly, each names the change that ends it, and the direction test fails on an added pair and on a listed pair that left without its entry.
