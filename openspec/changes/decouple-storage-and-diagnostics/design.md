# Design

## Context

This is PR 3. Start only after `relocate-serving-and-migration` merges on top of `decouple-store-and-diagnostics`. Decisions 1 to 6 retain their original numbering. The first two changes already establish launcher and feature ownership, serving facts, transport inversion, disclosure, lower issue vocabulary, operational status ownership, mechanical relocation and machine-state settlement. Treat them as regression constraints. Do no mechanical relocation here.

Use the original figures for reconciliation across the sequence and the actual merged tree for the before and after comparison of this change. At the first branch checkpoint the entry counts were zero except for 17 CLI-to-MCP pairs. Fourteen follow serving files in PR 2. The remaining three have the individual removal conditions below. The correction for status alone changes the raw doctor rows to 27, 17 and 8. Account separately for subsequent extractions, moves and retained bindings.


Open Second Brain has one source package. The rules in `docs/module-conventions.md` apply with the reach stated there.
The planned owners and their order come from `docs/module-catalogue.json`. A valid declaration takes precedence where one exists.

### The measurement

Run `bun run boundaries:report -- --json` at the repository root.
On 2026-12-13 its `directionFaults` held 37 pairs, comprising `core->cli` 3, `cli->mcp` 33 and `openclaw->mcp` 1.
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
      if(y?.name==="core/brain/doctor" && (x==="core/brain/doctor")===false) add("doctor-"+u,a,b);
      if(b==="src/core/brain/diagnostics.ts") add("signals",a,b);
    }
    for(const [k,e] of sets) console.log(k,e.length,new Set(e.map(r=>r[0])).size,JSON.stringify(e));
    console.log("distinct importers",files.size);'

On 2026-12-13 the result, beside the directions above, was:

| Set | Pairs | Importing files |
| --- | ---: | ---: |
| `unit` | 28 | 18 |
| `rest` | 19 | 12 |
| `doctor-core` | 28 | 23 |
| `doctor-cli` | 18 | 13 |
| `doctor-mcp` | 11 | 7 |
| `signals` | 14 | 14 |

`unit` and `rest` together give 47 storage-to-domain pairs. `signals` overlaps the doctor rows.
These are raw measurements before the ownership corrections and binding classification in Decision 4.
The union of all the importing files was 86. The original 70 to 90 target is a planning estimate. Report actual changed files for this pull request separately.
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

Remove the composition faults outside the three bounded temporary `cli->mcp` dynamic imports in Decision 1, planned storage imports of domain code and dependencies of lower code on diagnostic implementations.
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

The mechanical rewrite targeted files in the undeclared serving unit. Finish the boundary now. Turn self-door imports inside serving into direct local imports. Replace external deep imports with local named door exports and lightweight lazy operations for HTTP, stdio, profiles, token lookup, drain, shared control, lock, libc, handover, listener and watch. Keep shared implementation files under `core/serving/shared/`. Keep real server bindings inside MCP and pass them from dispatch at the established demand points. A direct export of a heavy implementation would make loading the door eager.

| Cut or preserved extraction | Dependency limit |
| --- | --- |
| `core/install/launcher-check.ts` to CLI layout, entries and launcher | Retain layout names and script rendering as data and string operations. Path comparison, entry inspection and pointer reads use path, filesystem and existing installation readers only. Exclude publication, command dispatch and installers. |
| CLI `batch-plan`, `changes` and `storage` to MCP tools | Keep `serializeBatchPlan` in ingestion with plan data and census serialization only. Keep `buildBrainChanges` in search and `buildStorageReport` in storage measurement with their existing query, policy and reach inputs. Keep these reads on their verb or tool paths. Neither needs tool registration, transport or a command parser. |
| CLI `truth` to MCP tools | `statedClaimEntities` uses entity selection and projection. `claimEventsReport` uses claim reads, reach filters, paging and provenance. `parseTimeBounds` uses the existing search time grammar and clock. Keep these in the respective domain operations without tool tables, protocol errors or CLI rendering. |
| Version, scope, profile and launch values | Read the existing core version. Keep scope literals and membership, profile data and selection in serving leaves using data and type-only inputs. Load profile data and selection together at the existing dynamic import. Launch, capability window, fault count, status and handover types carry no runtime imports. Keep tool registration and capability evaluation in MCP. |
| Shared protocol, control, drain and watch | Protocol names, socket keys and paths need only constants, session names, path and filesystem facts. Drain state and descriptions use counts and results. Load control and handed-over process inspection only on demand so socket and session dependencies stay local. Defer lock, libc, shared listener and watch module separately to their current calls. Keep pulse implementation imports lazy inside the watch module. |
| HTTP, stdio and shared serving | Use the relocated transport mechanics in serving with supplied server construction, request and response operations. Keep wire constants independent of assembly. Token lookup uses the existing token map reader behind the HTTP load. Load HTTP and token lookup only on their current branches, stdio only for its consumers and shared serving only after lock acquisition. No static path from the door to transport, drain installation, `node:http`, `node:net`, `bun:ffi`, config, install environment, token store or pulse watch. |
| `openclaw/index.ts` to `mcp/vault-path-field.ts` | Keep `vaultPathField`, `hostPathReference` and `foldHostHome` in the `core/machine` leaf `src/core/runtime/vault-path-field.ts`. Field selection uses existing config and error facts, disclosure uses host policy and the opaque reference, and folding uses string escaping. No tool, serving or launcher imports. OpenClaw and MCP consume the leaf directly. Keep `VAULT_PATH_OUTPUT_SCHEMA` in MCP and preserve permitted, opaque, unresolved and absent fields. |

Keep `src/mcp/index.ts` limited to named MCP-owned implementations and genuine wrappers binding MCP operations. Keep cross-owner forwarding absent, including the previous `slugify` re-export from `core/vault.ts`. Neither door may disguise forwarding with aliases. Check transitive resolution, including re-exports, against the original route. A default-transport probe still resolves configuration, profiles, tools and capabilities. It skips served transports and signal drain. Stdio still loads its server and stdio transport without HTTP. Preserve existing refresh timing.

#### Temporary entry dependencies

Production starts inside the CLI. The harness can supply operations per invocation, but no earlier production caller in the current launch path can register MCP assembly in that process. Retain only these existing literal dynamic pairs from `src/cli/dispatch.ts` while their concrete operations lack an independent in-process supplier. Each row ends when that supplier is available on every existing route at the stated load point without a process or start-up change.

| Target | Operation and removal condition |
| --- | --- |
| `src/mcp/dream-executor.ts` | Keep the existing explicit profile check and isolated executor. Remove when the profile and live-run executor are supplied at the same flag check. |
| `src/mcp/tools.ts` | Keep the probe operation `evaluateToolSurface` here combining `buildToolTable` and `evaluateToolCapabilities` from the already imported capabilities module. Keep the separate CLI capability import absent. Retire the tools edge when the selected surface can be probed in process after vault resolution without loading a server or transport. |
| `src/mcp/server.ts` | Bind `MCPServer` and response operations lazily for validated tool calls and selected transports. Supply the factory through the dispatch module already loaded by `cli/mcp-shared.ts` after locking. Remove when the same factory and call operations are supplied at those points, including held watch and bootstrap starts. |

Pass operations explicitly per invocation. Keep independent harness assembly and disposal. A missing supplier cannot yield a successful probe, empty tool table or successful call. No global registration, computed import, alternate loader, outside-tree bridge or type-only substitute.

These are existing Y2 debts, with no new baseline permission. Keep each original record only while its pair remains. List the active subset explicitly in the graph assertion. Reject any unlisted pair, different import kind or eager use. At tasks 2.6 and 6.3 and in future changes, review each removal condition across all production routes. When it holds, remove the import, list entry and Y2 record in the same change. Record each remaining pair and its removal condition in section 7. A permitted pair does not block task 2.6, the final gate or archive.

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

Storage's `core/state/machine-state.ts` settles ordinary lookups, including direct calls. Inventory peeks use layout without settling. Recheck adoption, seeding, backup restoration, retry, marker idempotence, conflict handling, writer exclusion and owner-only access before section 3. Verify that `state-moves.ts` still calls `restrictToOwner` at the protected publication boundary. Preserve Windows protection and warning behaviour without threading temporary ACL callbacks through portable path callers.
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

Use the relocated pure `compareVersions` operation and its parser in kernel `core/text/semver.ts`. Installation and requirement comparisons share that implementation.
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

### Decision 3. Diagnostics

#### Shared facts and repair

Keep `DIAGNOSTIC_SIGNALS`, `resolveSignal`, pure signal descriptions, issue codes, naming contracts and consent types separate from the repair driver in `core/brain/diagnostics.ts`. Retain these portable facts in `core/brain/policy` in narrowly scoped files. Keep their dependencies below the consumers and free of doctor, health, repair execution and host imports.

Verify the shared `*_CODE` definitions remain in lower leaf files. Check the collision code and command from `entities/canonical.ts` and the ordering of the split registry fragments. Both sides consume the definitions. The registry never imports a check.
Preserve the literal rule documented in `diagnostics.ts`. `tests/core/brain/doctor-exit-census.test.ts` follows imports of code constants and scans their source for literal findings. Keep code declarations separate from the registry table. Preserve the literal entries for `recall-channel-silent`, `recovery-point-stale` and `vault-frozen` and the existing census coverage.

Retain `core/brain/diagnostics.ts` as the live repair driver. Its public `planRepair` and `applyRepair` operations are composition-only bindings. Bind them alongside the doctor provider in explicitly identified CLI and MCP assembly files. Pass narrow operations to command and tool handlers. No other product consumer imports the driver, including for types or constants.
The doctor door never forwards `../diagnostics.ts`. The driver remains reachable without a D3 violation or a dead source file.

Preserve supplied findings, bounded reads, preview, unsupported findings, consent, identity checks, refusal, application and verification. A supplied findings list avoids another scan. A missing repair binding is an error.

#### Doctor ownership and consumers

The diagnostic implementation includes the concrete doctor and health checks and the repair driver. The planned doctor owner includes `core/brain/doctor*.ts`, `core/brain/doctor/`, `core/brain/health/` and `core/brain/diagnostics.ts`.

Retain the correction of `core/brain/status.ts` from `core/brain/doctor` to `core/delivery` in both catalogue forms. Follow the embedding policy load to the relocated `core/text/iso-time.ts` and check the complete status path. It imports none of `doctor.ts`, `doctor/`, `health/` or `diagnostics.ts`. It already implements operational status for `brain_context`, `second_brain_status` and `o2b://status`.
Keep its implementation in place and preserve the existing exports through `core/brain/index.ts`. Do not duplicate its body to satisfy a stale ownership assignment.

The separate installation doctor in `core/doctor.ts` belongs to `core/install`. Apply Decision 1 to its launcher check.

No other core owner imports the planned doctor owner. Entry assembly alone may bind the public check providers and repair operations.
Use `core/brain/doctor/index.ts` for explicitly named provider implementations belonging to that unit. Before declaration apply the same ownership and naming rules. Internal imports of one owner and tests of its contract are distinct from incoming product dependencies.

| Present consumers or shared operation | Cut |
| --- | --- |
| Digest, operator snapshot, trigger scan and trust summary | Receive the report or a narrow operation that runs the requested pass with the original options. Preserve on-demand execution. |
| Vitals, observed use, tensions, write advice, health baseline, policy, search and preference transactions | Finish semantic detection and contradiction sharing. Use the kernel ISO parser and `core/brain/lifecycle/edit-history.ts` under rules. Supply the local lock location from the host. |
| Orphan repair, page lint, stale dependency and migration outcome | Retain the shared record readers, orphan and stale-dependency predicates and permission conflict test. Complete the separation of unreadable-path data. Checks and features use one definition. |
| Next steps, notes, CLI, MCP and installation | Consume the lower issue codes, signal descriptions, naming and consent types. Receive repair operations explicitly where requested. |
| `lessonsBlockStates` in `doctor/lessons-block-check.ts` | Expose readiness through a narrow composition-supplied operation. Share the state vocabulary below the check where needed. Preserve managed-file order, approval filtering and empty rows for a damaged ledger. |
| `core/brain/index.ts` and status consumers | Retain the single operational status implementation assigned to `core/delivery`. |

#### Three registered passes

Assemble three distinct ordered check sets. Capture their membership and order from the merged base before extraction.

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

Save both the original ownership mapping and the corrected mapping. Apply only the explicit corrections in Decisions 2 and 3 and the completed prerequisite relocations to the comparison base. Report each affected pair under both mappings. Freeze all other existing owners for the comparison.
Classify new destinations before accepting a cut. Check the combined graph again against the final catalogue.

| Set | Required final result |
| --- | --- |
| Entry directions | Zero `core->entry` and `openclaw->mcp` pairs. Entry-to-entry pairs must match the active Decision 1 list exactly. Check every import kind and use for each pair. Reject any unlisted pair even if its Y2 record remains. |
| `unit`, `rest` | No effective storage-to-domain pair under corrected ownership. Account separately for every validated dormant shim. |
| Storage host observations | Only existing residue and the documented lock and ACL transfers. Reject an additional observation, caller or unrelated replacement. |
| `doctor-core` | No incoming pair from a different core owner. |
| `doctor-cli`, `doctor-mcp` and any other entry-to-doctor pairs | Only explicit composition bindings to public check providers and the selected repair operations. |
| `signals` | Report all raw pairs targeting `core/brain/diagnostics.ts`. The forbidden subset excludes only the named composition bindings to `planRepair` and `applyRepair` and must be empty. |

Record the permitted binding files and imported names explicitly in the permanent assertion. Inspect import forms and names as well as resolved pairs. A new import of a private symbol from an already permitted target fails.
Neither a wildcard exemption for an entry directory nor a blanket exemption for `diagnostics.ts` is allowed.

Verify cumulative removal of the Y2 records for all 3 `core->cli` pairs, the `openclaw->mcp` pair and the 30 `cli->mcp` pairs outside the Decision 1 list. Of the three listed pairs, retain only the existing Y2 records for pairs still present and permitted. Remove any D1, R4 or counted records that cease to apply.
The first change removed 20 and the mechanical rewrite accounts for the other 14 outside the list. Compare this change with the merged base separately. For Decisions 2 and 3 remove corresponding records where they exist and retire the corresponding cuts from the cycle list.
An undeclared storage-to-domain or core-to-doctor edge need not have a B1 record. Never manufacture one to record its removal.
Compare records by rule and resolved pair or file count. No addition, increased count, replacement allowance or new forbidden cycle is permitted.
Use permanent graph assertions for cuts the general gate cannot yet enforce. A smaller total alone proves none of them.

### Decision 5. Change boundaries

Retain any genuine responsibility left after extraction. Decision 2 exhausts both liveness files through a two-way split and removes them in this change. A whole-file relocation is subject to R1 to R5.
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

### Shared-mode test environment

Run from the repository root with dependencies present. Start with a fresh temporary home and private XDG directories, `CI=true` and all Open Second Brain variables unset. The clean environment drops any inherited long `TMPDIR`. Use the short absolute directory returned by `mktemp` inside that environment. The forwarder ignores relative temporary paths. A nested root can push Unix socket paths past `SOCKET_PATH_MAX_BYTES` (103 bytes) and cause `connect EINVAL`.

```sh
env -i PATH="$PATH" CI=true sh -ec '
  short=$(mktemp -d)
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
A catalogue correction can conceal a real dependency. Retain both ownership mappings and account for every original pair.
The full catalogue cut can exceed the file estimate. Report actual scope and the reason for the difference.
