# Design

## Scope and evidence

PR 1 preserves the existing Open Second Brain process model. Use the original merged base for the comparison, then the branch checkpoint and the final combined tree. The [pair inventory](pairs.md) distinguishes retired edges, ownership changes and pending work.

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
These are raw measurements before ownership corrections and final binding classification.
The union of all the importing files was 86. The 70 to 90 target was already exceeded at the checkpoint.
The measurement excludes tests, hooks, scripts and plugins. Their compatibility imports matter separately under D1, R3 and R4.
An unclaimed flat-root file has no planned owner. Report such endpoints separately when deciding where extracted code belongs.

At the checkpoint the number of direction faults fell from 37 to 17. The 20 retired Y2 records comprise three core to CLI, one OpenClaw to MCP and sixteen CLI to MCP pairs. Cycle cuts fell from 706 to 670. The storage sets remain 28 and 19. Under corrected status ownership the doctor rows are 27, 17 and 8, with 14 overlapping signal pairs. Preserve both mappings.

## Decision 1. Separate facts and prepare transport construction

Keep host unit `src/core/serving/` and retain it in the host policy and the planned row's `units` in `docs/module-catalogue.json`. Reconcile affected importers and Hypothesis 21 in both catalogue forms. Its only external door `src/core/serving/index.ts` contains explicit local re-exports under D1 and D3. Export types with whole type declarations. Only lightweight facts and functions may be statically reachable. Keep heavy implementations internal, reached by literal dynamic imports in local functions at the existing demand points. For synchronous operations needed after an asynchronous load, return the operations from that load. Preserve synchronous contracts.

| Cut | Dependency limit |
| --- | --- |
| `core/install/launcher-check.ts` to CLI layout, entries and launcher | Extract layout names and script rendering as data and string operations. Path comparison, entry inspection and pointer reads use path, filesystem and existing installation readers only. Exclude publication, command dispatch and installers. |
| CLI `batch-plan`, `changes` and `storage` to MCP tools | Give `serializeBatchPlan` to ingestion with plan data and census serialization only. Give `buildBrainChanges` to search and `buildStorageReport` to storage measurement with their existing query, policy and reach inputs. Keep these reads on their verb or tool paths. Neither needs tool registration, transport or a command parser. |
| CLI `truth` to MCP tools | `statedClaimEntities` uses entity selection and projection. `claimEventsReport` uses claim reads, reach filters, paging and provenance. `parseTimeBounds` uses the existing search time grammar and clock. Extract into the respective domain operations without tool tables, protocol errors or CLI rendering. |
| Serving facts | Keep scopes, drain states and descriptions, shared socket names, key and paths, capability window and fault counts behind the host door. Read the version from core. The probe and server use `evaluateToolSurface` in MCP. No forwarding of `RuntimeCapabilityWindow` or `slugify` through MCP. |
| `openclaw/index.ts` to `mcp/vault-path-field.ts` | Extract `vaultPathField`, `hostPathReference` and `foldHostHome` into the `core/machine` leaf `src/core/runtime/vault-path-field.ts`. Field selection uses existing config and error facts, disclosure uses host policy and the opaque reference, and folding uses string escaping. No tool, serving or launcher imports. OpenClaw and MCP consume the leaf directly. Keep `VAULT_PATH_OUTPUT_SCHEMA` in MCP and preserve permitted, opaque, unresolved and absent fields. |

Keep `src/cli/main.ts`, bootstrap, package, shell, native and detached launch paths, argv, environment, process count, PID ownership, signal handling and exits unchanged. No relay. Keep CLI token handling, shared management, JSON ownership, origin selection and secret resolution in place. The forwarder comments about `configForKey` and `SHARED_GC_TIMER_ENV` still point to shared protocol. Correct these path references in PR 2 under R5 without editing launch logic.

### In-place preparation

In `src/mcp/http.ts`, `stdio.ts` and `shared/server.ts`, replace all server imports including types with a narrow structural transport contract and explicitly supplied construction, request and response operations. Preserve optional test-controlled instances, required production suppliers and synchronous calls. Keep real MCP wrappers in MCP, with local named exports from `src/mcp/index.ts`. Bind the factory via the existing dynamic `dispatch.ts` server import after validation or transport selection. For shared starts supply it through the existing dispatch load after locking. No new entry pair or type-only workaround.

Extract only shared JSON-RPC constants and notification shapes needed from `src/mcp/protocol.ts`. Keep its MCP error class and server identity there. Keep tool construction, registration and capabilities in MCP. Separate the shared status shape from listener implementation where needed. Verify the destination set of PR 2 can move together with zero outgoing edges to any entry, including type imports and re-exports. The set includes the nine `src/mcp/shared/` files plus HTTP, stdio, drain and token source. Imports within the set are allowed. The profiles are not in the set: their windows are built from the MCP tool registrations, which register each tool with its owning module, so they cannot move below the entry units as they are, and PR 2 settles how the `cli/dispatch.ts` to `mcp/profiles.ts` pair goes. Do not relocate any of them here.

Only lightweight facts may load via the serving door. Keep HTTP and token lookup on their current branches, profiles at selection, stdio independent of HTTP, control and handover on demand and shared serving after locking. Preserve watch, libc, socket and pulse load points, the probe's selected scope and refresh timing. No eager transport, drain installation, `node:http`, `node:net`, `bun:ffi`, config, installation environment, token store or pulse watch through the door.

#### Temporary entry dependencies

Production starts inside the CLI. The harness can supply operations per invocation, but no earlier production caller in the current launch path can register MCP assembly in that process. The final cut in PR 3 may retain only these existing literal dynamic pairs from `src/cli/dispatch.ts` while their concrete operations lack an independent in-process supplier. Each row ends when that supplier is available on every existing route at the stated load point without a process or start-up change.

| Target | Operation and removal condition |
| --- | --- |
| `src/mcp/dream-executor.ts` | Keep the existing explicit profile check and isolated executor. Remove when the profile and live-run executor are supplied at the same flag check. |
| `src/mcp/tools.ts` | Keep the probe operation here combining `buildToolTable` and `evaluateToolCapabilities` from the already imported capabilities module. Keep the separate CLI capability import absent. Retire the tools edge when the selected surface can be probed in process after vault resolution without loading a server or transport. |
| `src/mcp/server.ts` | Bind `MCPServer` and response operations lazily for validated tool calls and selected transports. Supply the factory through the dispatch module already loaded by `cli/mcp-shared.ts` after locking. Remove when the same factory and call operations are supplied at those points, including held watch and bootstrap starts. |

The other fourteen current CLI-to-MCP pairs are listed individually in `pairs.md`. Keep all existing Y2 records only while used. No new import, permission, computed loader or global registration. PR 3 evaluates expiry on every production route.

## Decision 2. Keep read-only state inventory independent

The inventory used by diagnostics needs the destination without the settling effects. Factor the read-only location decision out of `src/core/state/machine-state.ts` into `src/core/state/layout.ts`. Use the lower path for `surfaces.ts` and other read-only inventory lookups. Keep directory names and path joining below migration. Define `MIGRATION_STATE_DIR`, `MIGRATION_LOCAL_DIR`, `MIGRATION_BACKUP_DIR` and `MIGRATION_BACKUP_FILES_DIR` once in `src/core/state/layout.ts`. Update `machine-state.ts` and migration consumers in `journal.ts`, `local-state.ts` and `backup.ts` to use the lower definitions. Leave the sync conflict names in `device-state-layout.ts`. This removes both imports of `core/store-migration` from `machine-state.ts`. Use one layout decision for both modes, preserving store selection, configuration, no-vault sentinel, fresh-vault key, store-only detection and containment. Supply resolved inputs where required. Inspect imports through path helpers for forwarding back to settling operations.

Keep `machine-state.ts` and `state-moves.ts` in storage. The former settles ordinary direct lookups with the existing adoption, seeding, conflict handling, restore and cache lifetime. Only settlement calls the move primitives. The read-only layout never invokes either file. PR 2 relocates `migrate.ts` to migration and the existing owner ACL implementation to host code. PR 3 uses settling lookups to enforce pending freeze markers before writes. Preserve the algorithms and ACL calls throughout.

## Decision 3. Independent diagnostic work

`core/brain/status.ts` belongs to `core/delivery` in both catalogue forms. Preserve the body and exports via `core/brain/index.ts`. At this stage it has no direct diagnostic import. Its policy path through `blocks/embeddings.ts` still reaches `health/iso-time.ts`. PR 2 moves that leaf and PR 3 checks transitive isolation.

Separate `DIAGNOSTIC_SIGNALS`, `resolveSignal`, pure signal descriptions, issue codes, naming contracts and consent types from the repair driver in `core/brain/diagnostics.ts`. Give these portable facts to `core/brain/policy` in narrowly scoped files. Keep their dependencies below the consumers and free of doctor, health, repair execution and host imports.

Extract shared `*_CODE` definitions used by the registry and checks into lower leaf files. Both sides consume the definitions. The registry never imports a check.
Preserve the literal rule documented in `diagnostics.ts`. `tests/core/brain/doctor-exit-census.test.ts` follows imports of code constants and scans their source for literal findings. Keep code declarations separate from the registry table. Preserve the literal entries for `recall-channel-silent`, `recovery-point-stale` and `vault-frozen` and the existing census coverage.

Split the roughly 1,230-line table into ordered, bounded fragments with one lookup. Lower shared literals from `entities/canonical.ts` including the collision command, as well as check codes and other referenced constants. No policy import back into claims or checks. Keep projection logic that needs references and reach with its domain operations, taking the lower naming contract. Keep `planRepair` and `applyRepair` live in the original driver. Explicit assembly and registration belong to PR 3.

Extract shared orphan, stale-dependency and permission conflict predicates, storage capacity codes, the record reads used by page lint and stale dependencies and the shared stance, contradiction and write-advice primitives. Leave real checks, sweep handling, pass assembly and health-specific decisions in their original files. Preserve throwing reads without a sweep sink, uncertainty with a sink and withheld results. Capture pass membership, order and failure policy now. PR 3 completes the consumers, ordered providers, readiness and repair bindings against the relocated dependencies. The six installation and machine checks stay in place.

## Decision 4. Regression boundary

Require absence of the 20 retired exact pairs independent of B1. In `tests/core/architecture/dependency-direction.test.ts` store both endpoints relative to `src/` as in `pairs.md`. Prefix them with `src/` in a helper at comparison time. The R5 scan in `scripts/relocation/references.ts` matches whole repository paths in tests and would rewrite the targets of six historical pairs. Use synthetic MCP targets outside the relocation plan, such as `src/mcp/plain.ts`, for negative cases. Preserve the real-tree zero directions for core, OpenClaw and MCP. Check outstanding CLI pairs against original records and report their actual kinds. Run exact three-pair and subset tests on synthetic trees only. Do not require the final subset, zero storage or doctor counts, a zero signal count or a load-free status path here. Check individual additional extractions only as they land. Verify all forms, exact case, recognised shims and re-exports. Reject relative backslash specifiers explicitly because the graph can report them as external packages.

Require zero `core/serving` and zero `bun:ffi` in both OpenClaw M3 run-time reach and the rebuilt `openclaw/index.js`. Compare `node:child_process` separately in each. Record exact sources, paths and callers from the base. Map the existing vault-path operation to its extracted leaf and reject additions. The two inventories differ on the preparation branch.

- M3 follows value and dynamic edges through re-exports. From `src/openclaw/index.ts`, `core/runtime/vault-path-field.ts` reaches `core/brain/secrets/owner-acl.ts` through `envelope.ts`. Also, `core/config.ts` imports `resolveSkillRewriteMode` from `core/brain/skill-rewrite.ts`, which imports `core/reliability/command-bridge.ts`. The bridge imports `node:child_process` even though the bundle drops that use.
- The bundle retains only the imports in `core/brain/secrets/owner-acl.ts` and `core/store-migration/process-identity.ts`. The custody store loaded by the recorded `require` in `core/secret-resolver.ts` is bundled. Its type query and that L1 loading form supply no M3 run-time edge. Never substitute the bundled list for the source graph.

PR 2 maps the ACL implementation to its host destination. PR 3 maps the process identity operation and checks both inventories again. A path absent in either inventory cannot be added there.

## Decision 5. Boundaries and evidence

No whole-file moves, copies, shims, declarations or new exceptions. Keep new sources under 700 lines. Keep host membership, measured dependencies, intended dependencies and hypotheses 15 and 21 consistent in both catalogue forms. Preserve the package manifest and ceilings, reproducible bundle, original snapshots, censuses, smoke inventory and golden data.

### Shared-mode test environment

Run from the repository root with dependencies present. Start with a fresh temporary home and private XDG directories, `CI=true` and all Open Second Brain variables unset. The clean environment drops any inherited long `TMPDIR`. Use the shortest absolute directory `mktemp` returns inside that environment, `mktemp -d /tmp/XXX`: the common test preload nests a per-run folder below `TMPDIR` and the shared tests nest their own below that, so with the default template (`/tmp/tmp.XXXXXXXXXX`) the name a process that handed over moves its socket to reaches 105 to 112 bytes and the hand-over falls back to closing its listener, which fails the handed-over cases. The forwarder ignores relative temporary paths. A nested root can push Unix socket paths past `SOCKET_PATH_MAX_BYTES` (103 bytes) and cause `connect EINVAL`.

```sh
env -i PATH="$PATH" CI=true sh -ec '
  short=$(mktemp -d /tmp/XXX)
  export TMPDIR="$short"
  export HOME="$short/h" XDG_CONFIG_HOME="$short/c" XDG_DATA_HOME="$short/d"
  export XDG_STATE_HOME="$short/s" XDG_CACHE_HOME="$short/k" XDG_RUNTIME_DIR="$short/r"
  mkdir -m 700 "$HOME" "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" "$XDG_STATE_HOME" "$XDG_CACHE_HOME" "$XDG_RUNTIME_DIR"
  TMPDIR="$short" bun test tests/mcp/shared/forwarder.test.ts tests/cli/shared-doctor.test.ts tests/cli/shared-update.test.ts
  TMPDIR="$short" bun test tests/mcp/shared tests/cli/shared-doctor.test.ts tests/cli/shared-update.test.ts
'
```

Run other test commands in place of the two test lines in this block. For the full suite use `TMPDIR="$short" bun run test`. Discard the temporary directory after the run. Keep socket naming, the limit, assertions and skips unchanged. Investigate any failure that persists with the short path.

## Results on the combined tree

Measured against the merged base `053011b35` with the measurement program above and `bun run boundaries:report -- --json`.

| Set | Checkpoint pairs | Final pairs | Final importing files |
| --- | ---: | ---: | ---: |
| `cli->mcp` | 17 | 17 | 5 |
| `unit` | 28 | 28 | 18 |
| `rest` | 19 | 17 | 11 |
| `doctor-core` | 27 | 20 | 18 |
| `doctor-cli` | 17 | 11 | 6 |
| `doctor-mcp` | 8 | 7 | 3 |
| `signals` | 14 | 3 | 3 |

The direction report holds 17 faults, all `cli->mcp`, which are the 17 remaining pairs of the [pair inventory](pairs.md) with the kinds it lists. The Y2 records fell from 37 to 17: three core to CLI, one OpenClaw to MCP and sixteen CLI to MCP records left, none was added. Cycle cuts fell from 706 to 655. The files under `boundaries/` only lose lines against the base. The 16 further PR 1 removals and the seven PR 1 rows still open, each with what holds it, are listed in the pair inventory. Operational status keeps its delivery owner and imports no diagnostic implementation directly. The branch differs from the base in 265 files, 131 under `src/` and 114 under `tests/`.

### Transports and traces

The HTTP, stdio and shared transports receive their server construction and error answers through `src/core/serving/transport-contract.ts`; the command line supplies `MCP_ASSEMBLY` from the server module it already loads on demand (`loadMcpAssembly` in `src/cli/dispatch.ts`, used by the shared start after its lock). The JSON-RPC facts live in `src/core/serving/json-rpc.ts`, and `src/mcp/index.ts` no longer forwards `slugify`. The 13 files of the projected move set import no entry file outside the set (`tests/core/architecture/serving-move-set.test.ts`), and the run-time reach of the serving door holds no entry file, no `node:http`, no `node:net` and no `bun:ffi`. A transport started without its operations refuses with `TransportAssemblyMissingError` (`tests/mcp/transport-contract.test.ts`). Fresh-process traces (`tests/cli/serving-load-trace.test.ts`) hold that version and help load no serving code, that the probe loads the tool table and no transport, drain register or HTTP listener, that a malformed shell tool call is refused before the server loads and a valid one loads it, and that stdio, HTTP and shared starts each load their own transport and not the others; each trace carries a source and a built-in positive control.

### Passes

`tests/core/brain/doctor-pass-recording.test.ts` holds the recording `tests/fixtures/doctor-passes/recording.json`: the full pass runs 70 checks, the archived-tree pass 36 and the store-only pass 17, each in the recorded order and with the recorded failure policy. A fail-soft check that throws is passed over and a later check still reports; a structural check that throws ends the pass and reaches the caller.

### Bundle

The OpenClaw bundle rebuilt with `bunx bun@1.4.4` is byte-identical across two builds, and the same toolchain reproduces the committed bundle of the base commit. Its run-time reach and the bundle hold no `core/serving` file and no `bun:ffi`, and `node:child_process` is imported only through `core/brain/secrets/owner-acl.ts` and `core/store-migration/process-identity.ts` in the bundle and through `owner-acl.ts` and `core/reliability/command-bridge.ts` in the source reach, as at the base. The transport contract changed no byte of it.

### Gates

Run on Linux: the type check, lint, format, hardcoded paths, plugin mirrors, version sync, feature catalogue, link ratchet, boundaries, pack manifest, both catalogue aid commands with their two negative controls, the Hermes scan, the registry install test, the harness and contract suites (301 passes at the merged base `053011b35`, one Windows-only skip), the launcher, parity, census, graph, catalogue and packaging tests (940 passes, 22 platform skips), the Python plugin tests with the live schema case run against this checkout, both shared-mode commands of this design (46 and 108 passes under `mktemp -d /tmp/XXX`) and `bun run scripts/test-mcp-modes.ts --mode shared` with the forwarder built (3,916 passes, one skip, no failure). The counts without a base named were taken on the tree before the merge of `053011b35`. The whole suite and the Windows live schema run are left to CI: the step's brief forbids running the whole suite locally, and no Windows machine is part of it.
