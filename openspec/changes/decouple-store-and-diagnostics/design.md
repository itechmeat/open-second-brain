# Design

## Context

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
The union of all the importing files was 86. The target of 70 to 90 changed files is a planning estimate, never a reason to leave a pair or add a file.
The measurement excludes tests, hooks, scripts and plugins. Their compatibility imports matter separately under D1, R3 and R4.
An unclaimed flat-root file has no planned owner. Report such endpoints separately when deciding where extracted code belongs.

### Required phase 1 contracts

Implementation depends on the following contracts on the merged base.

1. The graph exposes resolved source pairs, their import kinds, extraction errors, exact path spelling, declaration ownership and recognised shims. The boundary check reads a tracked baseline, checks host classification and can remove obsolete records without adding allowances.
2. The cycle report identifies the tracked cuts and rejects new forbidden cycles. The relocation tool implements the separate steps of R3.
3. The host policy can classify a new host directory and distinguish a transfer of existing liveness observations from a new portable process use. The declaration and baseline rules must permit the transfer described in Decision 2 without a new exception.
4. The state migration prerequisite in Decision 2 leaves storage with no effective dependency on migration orchestration, including through a shim. Its contract preserves automatic settlement, read-only location queries and owner-only access.
5. The in-process harness can supply an entry runner explicitly, invoke CLI and MCP assembly independently and dispose of each invocation's state. Production entry selection remains independent of the harness.
6. The verification toolchain supplies surface snapshots, start-up smoke tests, stored-data fixtures and upgrade cases for supported releases.

Resolve the actual commands, paths, policy format and harness interfaces in task 0.3. The present `boundaries:report` command alone does not establish these contracts.
A missing contract blocks its dependent tasks. Do not invent a gate format, assume a declaration exception or weaken a behavioural check to proceed.

## Goals / Non-Goals

Remove the composition faults, planned storage imports of domain code and dependencies of lower code on diagnostic implementations.
Preserve public entry paths, lazy loading, command and tool behaviour, stored bytes and the order of irreversible effects.
Leave unrelated cycles, declaration of planned modules, general flat-root reorganisation, final host lock injection and physical relocation of installation checks to their own changes.

## Decisions

### Decision 1. Composition

#### Entry selection

Create `src/mcp/main.ts` as the standalone entry for `mcp`, `tool-call` and the held shared watch start. Its exported runner accepts the command and original arguments. Its executable path invokes that runner only when it is the main module.
Select the held start only for the exact vector `brain pulse watch` with `OPEN_SECOND_BRAIN_SHARED_SERVER=on` on Linux or macOS. Keep other watch invocations, including `watch status`, help, extra arguments, disabled sharing and unsupported platforms, in the CLI.

| Route | Handoff |
| --- | --- |
| `bin/_launch.js` | Select `src/mcp/main.ts` for `o2b-mcp`, `o2b mcp ...` and `o2b tool-call ...`. Add the implicit `mcp` word exactly once for `o2b-mcp`. For the held watch start, replace the launcher process with Bun running `src/mcp/main.ts` and the original vector. Preserve the hook route and all other CLI routes. |
| `scripts/o2b`, `scripts/o2b-mcp`, `scripts/o2b.cmd`, `scripts/o2b-mcp.cmd` | Route `mcp` and `tool-call` as above. For the held watch start, `scripts/o2b` runs `_shared-forward.sh` preparation first and execs Bun on `src/mcp/main.ts` with the original vector. Preserve the runtime checks, environment preparation, quoting, shared-mode selection and exit handling. |
| `scripts/_shared-forward.sh`, `native/forward/o2b-forward.c` | Preserve the shell eligibility and environment rules. Route the native forwarder's own-server fallback and detached `mcp shared serve` start to `src/mcp/main.ts`. A shell route that returns from forwarding proceeds to the same entry. |
| `src/cli/main.ts`, `src/cli/dispatch.ts` | Retain both command cases. Forward `mcp`, `tool-call` and the held watch start before CLI help, JSON wrapping or local verb handling. For direct invocation without an injected runner, use `Bun.spawn` with the current runtime, the checkout-relative MCP entry resolved to an absolute path and the original command vector. Inherit streams, environment and working directory, relay termination signals, await the child, propagate its status and remove listeners on completion. |
| `src/cli/deps-bootstrap.ts` | Preserve dependency installation before loading code that needs the tree. Dispatch all three routes through the direct CLI fallback after installation. Keep the existing flush and broken-pipe behaviour. |
| In-process harness | Supply the MCP runner directly to CLI assembly. Invoke it without spawning, global registration or an import between entries. Exercise standalone MCP assembly independently. |

Published launchers and native shared-server starts bypass the CLI relay. They add no second Bun process for the handoff. The explicit spawn is the compatibility path for direct CLI invocation, including existing installations that name `src/cli/main.ts` and self-spawns that use the bootstrap entry.
`core/install/grok-asset.ts` records such an absolute CLI invocation and `core/maintenance/o2b-command.ts` constructs CLI and bootstrap prefixes. Preserve both existing forms.
For systemd and launchd, keep one resident Bun process. Both watch launchers set `BUN_GC_TIMER_DISABLE=1` and strip the session-only variables listed in `_shared-forward.sh` before Bun starts the service. Preserve the configuration and `O2B_PULSE_WATCH_STAND_IN` from detached `spawnPulseWatch` starts through direct CLI or bootstrap forwarding. The process running the watch records its own `process.pid` in `watch-state.json`.

Load `src/core/secret-resolver.ts` for its side effect in `src/mcp/main.ts` before configuration or launch resolution. The MCP entry handles stdio, HTTP, probes, token management, shared process control, the isolated dream executor, `tool-call` and the held watch start.
Dispatch token management and shared commands before ordinary server flag parsing.
The current `cmdMcpShared` accepts `serve`, `status`, `drain` and `handover`. Preserve these spellings and their existing stop behaviour. It has no `stop` subcommand, so adding one would change the command surface.

The MCP runner alone handles `-h` and `--help` and decides JSON output for `mcp` and `tool-call` on every route. When forwarding either command, `src/cli/main.ts` bypasses `withJsonFallback` even for an injected runner. Apply `withJsonFallback` once for non-probe `mcp` requests when `wantsJsonFlag` is true, including shared and token commands and their errors. Preserve internal JSON for `mcp --probe` and `tool-call`.
Preserve command help, error mapping, output flushing, closed-pipe handling and origin attribution. Use CLI origin for `tool-call` and the watch, and MCP tool origin for `mcp`.
Validate the tool name and arguments before loading `MCPServer`. Preserve the prototype-key refusals, value decoding, CLI reach, working-folder guard, `brain_pulse` workspace handling, JSON output and exit codes for usage and execution failures.

#### Serving and assembly

Create `src/core/serving/` and its explicit named door `src/core/serving/index.ts`. Classify `src/core/serving/` as host code in the installed host policy. Add `core/serving` to the planned row's `units` in `docs/module-catalogue.json` and reconcile the row, its importers and Hypothesis 21 in both catalogue forms.

| Present dependency | Owner and cut |
| --- | --- |
| `core/install/launcher-check.ts` to `cli/launcher-layout.ts`, `launcher-entries.ts` and `launcher.ts` | Give installation the layout and observations it needs. Extract common pointer and entry inspection into installation. Keep installation independent of command dispatch. |
| CLI verbs `batch-plan`, `changes`, `storage` and `truth` to MCP tool files | Extract the batch serializer, changes view, storage report, claim report, entity selection and time-bound parsing into their owning domain operations. Keep command parsing and protocol errors at the entries. |
| `cli/brain/verbs/pulse-watch.ts`, `mcp-drain.ts`, `mcp-fault-guard.ts`, `mcp-shared.ts`, `shared-doctor.ts`, `shared-update.ts` and `dispatch.ts` to serving code | `core/serving` owns shared protocol facts, launch values, transport mechanics, authentication and token lookup, lock, control, handover, watch and drain. |
| `cli/bootstrap/token-cli.ts`, `cli/bootstrap/index.ts` and `cli/bootstrap/run.ts` | Extract `handleMcpTokenCommand`, `MCP_TOKEN_VERBS`, `TOKEN_EXIT`, `SHOWN_ONCE_NOTICE` and `HTTP_BOUNDARY_NOTICE` into `core/serving`. MCP calls the handler. Bootstrap consumes the same notices. Remove the token re-exports from `cli/bootstrap/index.ts`. |
| `cli/argparse.ts`, `cli/stdout-guard.ts`, `cli/interrupt.ts`, `cli/json-helpers.ts` and entry error handling | `core/serving` owns the shared `parseFlags`, `CliError`, stdout flushing and EPIPE guards, signal exit codes, `wantsJsonFlag`, `ownsInternalJson`, `withJsonFallback` and error mapping. Both entries use the same implementations. Keep these helpers independent of server loading. |
| `cli/dispatch.ts` to server assembly, profiles, capabilities, tool scope, tools, dream execution and `MCPServer.callTool` | MCP assembly supplies the concrete tool surface, capability selection, probe, server factory, dream executor and tool-call operation. Move the shared launch parser `resolveMcpLaunch` into `core/serving` with explicit inputs for entry-owned decisions. |
| `openclaw/index.ts` to `mcp/vault-path-field.ts` | Extract `vaultPathField`, `hostPathReference`, `foldHostHome` and their disclosure logic into the `core/machine` leaf `src/core/runtime/vault-path-field.ts`. OpenClaw and MCP import the leaf directly. Keep `VAULT_PATH_OUTPUT_SCHEMA` in MCP. Preserve the opaque reference, permitted host path, unresolved field and absent-field cases. OpenClaw must have no dependency on `core/serving`, including through re-exports. |

The transport caller supplies the server operation. Invert the assembly dependencies of `mcp/http.ts`, `stdio.ts` and `shared/server.ts` before extracting shared mechanics.
Give `mcp/shared/launch.ts` and `shared/handed-over.ts` lower-owned launch and handover types. An ordinary launch description carries data and narrow operations, with no dependency on the MCP tool contract.
Keep concrete registration, tool-table construction, server construction and entry contexts in MCP.

Move `runSharedProcess` from `cli/mcp-shared.ts` into `core/serving`. The MCP entry invokes it in the serving process and supplies the server factory. Acquire the existing `flock` before starting the listener. Preserve takeover, lock contention, socket ownership, watch, idle exit, handover, drain, cleanup and exit codes.
Keep the forwarder's start lock distinct from the serving process lock.
Resolve every shared connection's `argv` through `resolveMcpLaunch` inside that connection's context. Preserve admission, authentication, isolation and refusal of unsupported shared launches.

Move the held watch start (`runAsSharedProcess`) from `src/cli/brain/verbs/pulse-watch.ts` into `src/mcp/main.ts`. Open the pulse store for the selected config and check `ensurePrivateFolder` on `watchServicePaths(configPath).dir`. If `runningPulseWatch` finds a watch, require a matching PID from socket status before takeover. With a match, take over an automatic watch, or a held stand-in only if the new start is not a stand-in. In all other cases with a running watch, report its PID and return `0`.
Check `loadLibc` before starting the shared process. If the private folder or libc is unavailable, clear the timer and stand-in variables and run standalone `startPulseWatch` in the same process. Share this standalone path with the CLI through `core/serving`.
For a shared start, supply the MCP server factory to `runSharedProcess` with `paths`, `configPath`, `watch: "held"`, `takeOver: true` and the existing log operation. Disable idle exit while held. Preserve signal handling, drain and exit status, including `0` for normal stop, `75` after handover and `78` for watch configuration failure.

`src/mcp/index.ts` exports only explicitly named MCP-owned implementations, wrappers and entry points. Transport wrappers bind MCP operations to the lower transport. Shared protocol facts have one owner. Preserve required MCP-facing names through genuine local interfaces or update internal consumers to the lower owner. Remove cross-owner forwarding, including the existing `slugify` re-export from `core/vault.ts`.
Neither door forwards another module's exports. A local alias created only to disguise forwarding fails D3.

A missing supplier cannot produce a successful probe, an empty tool table or a successful tool call.
No computed import, alternate loader, import through a file outside the source tree or type-only reference may stand in for a forbidden edge.

### Decision 2. Storage

#### Ownership corrections and prerequisites

Apply the cut to genuine storage in `core/store`, `core/vault-adapter`, `core/reliability`, the layout part of `core/state` and the claimed storage flat-root files.
Keep `core/migration-gate.ts`, `core/state/machine-state.ts`, `core/state/surfaces.ts` and `core/brain/log*.ts` in scope.

Correct the following ownership in `docs/module-catalogue.json` and `docs/module-catalogue.md`. Record the reasons, measured dependencies and effect on the original pairs.

| Source relative to `src/core/` | Planned owner and evidence |
| --- | --- |
| `state/migrate.ts`, `state/state-moves.ts` | `core/store-migration`. These implement migration, adoption, seeding and protected file publication. Hypothesis 3 already separates them from layout. |
| `brain/init-store.ts` | `core/upkeep`. Store creation coordinates identity, view-writer and dream-owner claims. |
| `brain/shared-namespace.ts` | `core/rules`. Mirroring publishes signals under namespace policy. |
| `brain/payload-inventory.ts` | `core/upkeep`. Inventory and collection coordinate continuity references and the destructive snapshot gate. Narrow the earlier `payload-*.ts` group so the other payload files retain their owners. |
| `brain/store-record-visibility.ts` | `core/brain/notes`. The reach projection uses the memory-page representation already owned there. |

The catalogue assigns a complete non-flat unit to exactly one module. Its `measure.py` resolves `core/state` by unit before considering flat-root groups. A pair of file patterns cannot split that unit.

Require a separate R1 to R5 relocation of the two migration files into `core/store-migration`, using distinct destination names where necessary. `core/store-migration/migrate.ts` already exists. Complete the importer rewrite and shim retirement needed for the cut before measuring the implementation base.

Relocation alone leaves `machine-state.ts` importing adoption and seeding from the new domain owner. Its `locate` function currently settles state on ordinary path resolution and skips settlement for `peekMachineStateLocation`.
The prerequisite must establish the phase 1 settlement contract. Storage computes layout and reads settled state without importing migration. The higher operation ensures the same adoption, seeding and backup restoration before a settling lookup is used, including direct callers. A peek remains side-effect free. Preserve retry, conflict handling, writer exclusion and owner-only access.
`state-moves.ts` calls `restrictToOwner`, whose Windows implementation starts `whoami.exe` and `icacls.exe`. Keep that responsibility at the host-capable migration boundary. Do not thread a temporary ACL callback through portable path callers.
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
| `state/machine-state.ts`, `state/surfaces.ts` | Storage owns layout names. Migration, maintenance and rewrite operations consume the same paths. |
| `brain/log-events-at-reach.ts`, `brain/log-jsonl.ts`, `brain/log.ts` | Extract persisted identifiers, event shapes and single-line sanitisation into lower code. Keep feature rendering and planning above storage. |

#### Mandatory write gate

Extract the pure `compareVersions` operation and its required parsing into kernel `core/text`. Use one implementation for installation and requirement comparisons. Apply Decision 5 if this requires a whole-file move.
Storage owns the requirements path, decoding, applicable-kind selection and refusal needed by append. It imports neither `core/install` nor `core/repairs`. Introduce no module-level mutable cache.

Every nonempty `appendRecords` call checks the complete batch before target writes or clock advancement. A missing supplier cannot bypass enforcement because there is no optional supplier. Refuse the entire batch for an applicable blocked kind and preserve `StoreRequirementError`, its message, version ordering, stream and kind exemptions.

The existing `requirement-gate.ts` treats absence as no recorded requirement. `readJsonObject` returns null for unreadable or invalid data, `readKeptRequirements` skips malformed entries and `blockedFor` ignores incomparable versions. Preserve those established file semantics. Fail closed for applicable requirements and unavailable mandatory enforcement. Do not introduce a new refusal class for malformed historical data as part of this structural change.

#### Liveness

`process-lock.ts` reads process start identity and holder liveness. `migration-gate.ts` uses the cheap and exact holder judgements. Both are reached from portable operations, including vault identity, dream ownership and discipline checks.

Transfer the existing process identity and signal observations to host `core/machine` as described in Hypothesis 11. Keep the pure recorded-identity comparison and liveness decision in storage. The transfer may replace the existing migration dependencies of these two consumers with a narrowly scoped machine observation dependency. Record its exact resolved pairs and former observation sources.

This is the sole permitted transfer of host residue in the storage cut. It adds no observation, process launch in storage, general host interface, new caller or baseline allowance. Require the phase 1 host policy and declaration state to permit it. If they forbid the transfer, complete host lock injection separately before this change.
Retire this residue when host lock injection lands and before declaring storage with a forbidden layer edge.

Preserve process-start identity, signal probing, time bounds, PID reuse detection, cheap and exact judgements and the distinction between dead and indeterminate holders.

#### Digest and status assembly

The required topic contributor supplies topic record membership and the fingerprint of the topic fold over the covered records. The topic owner constructs it. Pass it explicitly through all three digest operations and through `readDigestInputs` and its record predicate. `isDigestFoldInput` currently calls `isTopicRecordKind`, so extracting only the final hash would leave a domain edge.

Storage retains cut calculation, shard selection, canonical hashing, older digest decoding, duplicate suppression and publication. Reject an absent contribution before publication. No global registry, optional default or silently empty hash is allowed.

`core/delivery` combines storage facts with view location, search summary, topic outcome, migration availability, migration report, cohort and relocation information. Both entries use this implementation. Supply machine observations and configuration from host assembly where required. Keep withheld private partitions and unavailable search distinguishable. If the planned `core/delivery/` root is created, register the unit in both catalogue forms.

The physical storage unit and its other contributors are measured separately. Apart from the specified liveness transfer, new storage dependencies may target storage or kernel code only.
Resolve every required higher operation before its first irreversible effect, including direct callers outside CLI and MCP.
No new process state, process launch, mutable registration table or general command interface goes into storage.

### Decision 3. Diagnostics

#### Shared facts and repair

Separate `DIAGNOSTIC_SIGNALS`, `resolveSignal`, pure signal descriptions, issue codes, naming contracts and consent types from the repair driver in `core/brain/diagnostics.ts`. Give these portable facts to `core/brain/policy` in narrowly scoped files. Keep their dependencies below the consumers and free of doctor, health, repair execution and host imports.

Extract shared `*_CODE` definitions used by the registry and checks into lower leaf files. Both sides consume the definitions. The registry never imports a check.
Preserve the literal rule documented in `diagnostics.ts`. `tests/core/brain/doctor-exit-census.test.ts` follows imports of code constants and scans their source for literal findings. Keep code declarations separate from the registry table. Preserve the literal entries for `recall-channel-silent`, `recovery-point-stale` and `vault-frozen` and the existing census coverage.

Retain `core/brain/diagnostics.ts` as the live repair driver. Its public `planRepair` and `applyRepair` operations are composition-only bindings. Bind them alongside the doctor provider in explicitly identified CLI and MCP assembly files. Pass narrow operations to command and tool handlers. No other product consumer imports the driver, including for types or constants.
The doctor door never forwards `../diagnostics.ts`. The driver remains reachable without a D3 violation or a dead source file.

Preserve supplied findings, bounded reads, preview, unsupported findings, consent, identity checks, refusal, application and verification. A supplied findings list avoids another scan. A missing repair binding is an error.

#### Doctor ownership and consumers

The diagnostic implementation includes the concrete doctor and health checks and the repair driver. The planned doctor owner includes `core/brain/doctor*.ts`, `core/brain/doctor/`, `core/brain/health/` and `core/brain/diagnostics.ts`.

Reclassify `core/brain/status.ts` from `core/brain/doctor` to `core/delivery` in both catalogue forms. It imports none of `doctor.ts`, `doctor/`, `health/` or `diagnostics.ts`. It already implements operational status for `brain_context`, `second_brain_status` and `o2b://status`.
Keep its implementation in place and preserve the existing exports through `core/brain/index.ts`. Do not duplicate its body to satisfy a stale ownership assignment.

The separate installation doctor in `core/doctor.ts` belongs to `core/install`. Apply Decision 1 to its launcher check.

No other core owner imports the planned doctor owner. Entry assembly alone may bind the public check providers and repair operations.
Use `core/brain/doctor/index.ts` for explicitly named provider implementations belonging to that unit. Before declaration apply the same ownership and naming rules. Internal imports of one owner and tests of its contract are distinct from incoming product dependencies.

| Present consumers or shared operation | Cut |
| --- | --- |
| Digest, operator snapshot, trigger scan and trust summary | Receive the report or a narrow operation that runs the requested pass with the original options. Preserve on-demand execution. |
| Vitals, observed use, tensions, write advice, health baseline, policy, search and preference transactions | Give semantic detection, timestamp handling, contradiction facts and edit history to their lower owners. Supply the local lock location from the host. |
| Orphan repair, page lint, stale dependency and migration outcome | Extract shared record readers, orphan and stale-dependency predicates, unreadable-path data and the permission conflict test. Checks and features use one definition. |
| Next steps, notes, CLI, MCP and installation | Consume the lower issue codes, signal descriptions, naming and consent types. Receive repair operations explicitly where requested. |
| `lessonsBlockStates` in `doctor/lessons-block-check.ts` | Expose readiness through a narrow composition-supplied operation. Share the state vocabulary below the check where needed. Preserve managed-file order, approval filtering and empty rows for a damaged ledger. |
| `core/brain/index.ts` and status consumers | Retain the single operational status implementation assigned to `core/delivery`. |

#### Three registered passes

Assemble three distinct ordered check sets. Capture their membership and order from the merged base before extraction.

| Pass | Reference and behaviour |
| --- | --- |
| Full vault | `DOCTOR_CHECKS` in `core/brain/doctor.ts`, with the existing discovery, log and separate semantic-health stages. |
| Store-only | `STORE_SIDE_CHECKS` in `core/brain/doctor/store-side-pass.ts`, with the existing store context, reach and no vault-only checks. |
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

Save both the original ownership mapping and the corrected mapping. Apply only the explicit corrections in Decisions 2 and 3 and the completed prerequisite relocations to the comparison base. Report each affected pair under both mappings. Freeze all other existing owners for the comparison.
Classify new destinations before accepting a cut. Check the combined graph again against the final catalogue.

| Set | Required final result |
| --- | --- |
| Entry directions | No core-to-entry or entry-to-entry pair. |
| `unit`, `rest` | No storage-to-domain pair under corrected ownership. |
| Storage host observations | Only existing residue and the documented liveness transfer. Reject an additional observation, caller or unrelated replacement. |
| `doctor-core` | No incoming pair from a different core owner. |
| `doctor-cli`, `doctor-mcp` and any other entry-to-doctor pairs | Only explicit composition bindings to public check providers and the selected repair operations. |
| `signals` | Report all raw pairs targeting `core/brain/diagnostics.ts`. The forbidden subset excludes only the named composition bindings to `planRepair` and `applyRepair` and must be empty. |

Record the permitted binding files and imported names explicitly in the permanent assertion. Inspect import forms and names as well as resolved pairs. A new import of a private symbol from an already permitted target fails.
Neither a wildcard exemption for an entry directory nor a blanket exemption for `diagnostics.ts` is allowed.

The gate removes the Y2 records of Decision 1. Remove any D1, R4 or counted records that cease to apply.
For Decisions 2 and 3 remove corresponding records where they exist and retire the corresponding cuts from the cycle list.
An undeclared storage-to-domain or core-to-doctor edge need not have a B1 record. Never manufacture one to record its removal.
Compare records by rule and resolved pair or file count. No addition, increased count, replacement allowance or new forbidden cycle is permitted.
Use permanent graph assertions for cuts the general gate cannot yet enforce. A smaller total alone proves none of them.

### Decision 5. Change boundaries

Prefer extracting a function and retaining the original file's remaining responsibility. A whole-file relocation is subject to R1 to R5.
The mechanical relocation, its shim and the later importer rewrite are distinct steps. Do not combine a whole-file relocation with this non-mechanical change.
Complete indispensable relocations separately using the relocation tool. Never simulate one with a copied file or an unrecognised shim.
The migration prerequisite precedes the storage cut. The six installation and machine checks retain their current physical locations throughout this change.

Use existing doors. Add no declaration merely to obtain a baseline allowance. Update an existing declaration and its catalogue row together where its actual dependencies change.
For new units and ownership corrections, update measured `allow` and remaining `intended` dependencies for every affected row. Remove a dependency from `intended` when it becomes measured. Never encode a forbidden layer direction as an allowed dependency.

### Decision 6. Evidence

| Contract | Positive case | Case that must expose a fault |
| --- | --- | --- |
| Graph | Allowed downward import, internal check import and named composition binding | Each forbidden direction, private binding, type-only and dynamic pair, re-export, shim, wrong case and a replacement pair with a falling total |
| Serving | Direct and installed routes, tool-call, ordinary and restricted scope, stdio and HTTP, shared handover and drain | Missing registration, invalid scope, refused authentication, occupied lock, failed probe and malformed tool arguments |
| Storage | Reopen, ordinary append, topic digest, independent stores, automatic settlement and compatible upgrade | Mixed blocked batch, freeze, voided repair, incomplete cut, missing contributor, withheld reference, live lock and interrupted cleanup |
| Diagnostics | All three ordered passes, repeated assembly, independent stores, operational status and repair preview | Missing, duplicated or reordered check, unwanted archive scan, soft and structural failures, unreadable root, refused repair and private finding |
| Existing guards | Original snapshots, smoke inventory, golden fixtures, upgrade results, live plugin schemas and installable package | Synthetic changed surface, broken load, changed stored field, incompatible upgrade, skipped live schema test and missing package path |

Use temporary roots and synthetic inputs for every adverse case. Reuse an existing negative test where it proves the exact failure.
Do not edit tracked code or recorded expectations to demonstrate a failure.

## Risks / Trade-offs

A source import can disappear while the operation it supplied disappears with it. Exercise every production route as well as the injected operation.
A registration introduced too high can lose a direct storage caller. Exercise the lowest public write boundary independently.
An extra eager import can change start-up without changing a snapshot. Retain the lazy-entry and fresh-process tests.
A catalogue correction can conceal a real dependency. Retain both ownership mappings and account for every original pair.
The full catalogue cut can exceed the file estimate. Report actual scope and the reason for the difference.
