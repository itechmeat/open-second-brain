# Design

## Context

Open Second Brain has one source package. The rules in `docs/module-conventions.md` apply with the reach stated there.
The planned owners and their order come from `docs/module-catalogue.json`. A valid declaration takes precedence where one exists.

### The measurement

Run `bun run boundaries:report -- --json` at the repository root.
On 2026-12-13 its `directionFaults` held 37 pairs, comprising `core->cli` 3, `cli->mcp` 33 and `openclaw->mcp` 1.
The report counts a pair once even when it carries both a type and a dynamic import.

For the exact pairs and their planned owners, run the following command at the same revision.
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
The union of all the importing files was 86. The target of 70 to 90 changed files is a planning estimate, never a reason to leave a pair or add a file.
The measurement excludes tests, hooks, scripts and plugins. Their compatibility imports matter separately under D1, R3 and R4.
An unclaimed flat-root file has no planned owner. Report such endpoints separately when deciding where extracted code belongs.

### Assumptions about the merged base

The boundary gate reads a checked-in baseline under `boundaries/`, verifies declarations and shims, and can remove obsolete records.
The cycle report has a tracked cut list. The relocation tool implements the separate move and rewrite steps of R3.
The verification toolchain includes the surface snapshots, start-up smoke test, stored-data fixtures, released-version upgrades and an in-process CLI and MCP harness.
Their installed commands, paths and formats are authoritative. The names of the phase 1 baseline partitions, cut list and new test commands are not assumed here.
This change needs no declaration of a new module. An existing declaration remains valid throughout.

## Goals / Non-Goals

Remove the composition faults, the planned storage imports of domain code and the dependencies of lower code on diagnostics.
Preserve public entry paths, lazy loading, command and tool behaviour, stored bytes and the order of irreversible effects.
Leave the remaining host dependencies of storage, unrelated cycles, declaration of the planned modules and general reorganisation of flat roots to their own changes.

## Decisions

### Decision 1. Composition

| Present dependency | Owner and cut |
| --- | --- |
| `core/install/launcher-check.ts` to `cli/launcher-layout.ts`, `launcher-entries.ts` and `launcher.ts` | Give installation the layout and the observations it needs. Extract the common pointer and entry inspection into installation where both callers need it. Keep installation independent of command dispatch. |
| CLI verbs `batch-plan`, `changes`, `storage` and `truth` to MCP tool files | Extract the batch serializer, changes view, storage report, claim report, entity selection and time-bound parsing into their owning domain operations. Both entries use those operations. Keep command parsing and protocol errors at the respective entries. |
| `cli/brain/verbs/pulse-watch.ts`, `mcp-drain.ts`, `mcp-fault-guard.ts`, `mcp-shared.ts`, `shared-doctor.ts`, `shared-update.ts` and `dispatch.ts` to serving code | `core/serving` owns the common protocol facts, launch values, transport mechanics, token lookup, lock, control, handover, watch and drain. Expose the least shared surface by explicit name. |
| `cli/dispatch.ts` to server assembly, profiles, capabilities, tool scope, tools and the isolated dream server | Separate selection and launch facts from construction. MCP composition supplies the server, tool and probe operations. The command hands the selected launch to the MCP entry through an explicit entry handoff. |
| `openclaw/index.ts` to `mcp/vault-path-field.ts` | Extract the shared host-path disclosure operation below composition. Keep the output schema with MCP. Preserve the three outcomes of a path, an unresolved field and absence. |

The caller of a transport supplies its server operation. A shared transport never constructs an MCP tool table.
`mcp/http.ts`, `stdio.ts` and `shared/server.ts` currently know server assembly. Invert that dependency before extracting shared mechanics.
`mcp/shared/launch.ts` and `shared/handed-over.ts` need lower-owned launch and handover types before their shared parts can leave the entry.
Keep the tool table, concrete tool registration, server assembly and construction of entry contexts in composition.
A registration needs a real supplier on every production route. Verify the route from `bin/_launch.js`, both command scripts and direct `src/cli/main.ts` invocation.
The entry handoff must preserve streams, exit status, signal delivery, lock ownership, authentication and the lifetime of the serving process.
The in-process harness supplies the same operations directly. A missing supplier cannot produce a successful probe or an empty tool table.
No computed import, alternate loader, import through a file outside the source tree or type-only reference may stand in for a forbidden edge.

### Decision 2. Storage

Apply the cut to the catalogue row for `core/store`, including `core/state`, `core/reliability`, `core/vault-adapter` and its claimed flat-root groups.
Keep the storage protocol in storage. Feature assembly belongs above storage even when the result is called store status.

| Importing files relative to `src/core/` | Mechanism |
| --- | --- |
| `store/appender.ts`, `store/content-write-gates.ts`, `brain/log.ts` | Storage owns enforcement before append and the interpretation of the recorded write restrictions. Supply policy facts or a required check at the write boundary. Preserve freeze, requirement exemptions and batch refusal. |
| `store/fold-preferences.ts`, `store/lane-fold-cache.ts` | Extract the record-level interpretation of repair links and voids. A cache and a full fold must use the same interpretation. Repair selection stays with repairs. |
| `store/fold-setting-lists.ts`, `store/fold-settings.ts` | Separate persisted key grammar and value validation from schema and pulse features. A shared lower decoder owns the grammar that storage must enforce. |
| `store/operation-privacy.ts`, `store/read/preferences.ts`, `store/reference-privacy.ts` | Give the record representation, expiry field, prose extraction and reference identity a lower owner. Supply any feature-specific lookup through a narrow operation. Preserve withholding when a reference cannot be resolved. |
| `store/device-roster.ts`, `fresh-switch.ts`, `migration-availability.ts`, `store-only.ts` in `store/` | Storage owns reading the recorded switch and device facts. Migration uses that same interpretation. |
| `store/process-lock.ts`, `migration-gate.ts` | Storage owns the decision from recorded liveness. Supply process identity and signal observations from the host. Preserve the distinction between a dead holder and a holder whose identity cannot be established. |
| `store/partition-leave.ts` | Supply board cleanup and digest-cache invalidation at their existing points in the leave operation. Preserve locks, refusal, recovery markers and the order of removal. |
| `store/state-digest.ts` | Register the topic contribution above storage. The existing cut, record selection, fingerprint and canonical hashing remain authoritative. A missing contribution must fail before publication. |
| `store/store-location.ts`, `store/store-status.ts` | Return storage facts. Assemble view location, search summary, topic outcome, migration report, cohort and relocation information above storage for both entries. |
| `state/machine-state.ts`, `state/surfaces.ts` | Storage owns layout names. Migration, maintenance and rewrite operations consume the same paths. |
| `state/migrate.ts`, `state/state-moves.ts` | Separate migration orchestration from layout. Supply search-writer exclusion and owner-only access at the operation that needs them. |
| `brain/init-store.ts`, `brain/shared-namespace.ts` | The higher operation supplies writer and dream ownership claims and signal publication. Preserve creation-only conditions, order and failure handling. |
| `brain/log-events-at-reach.ts`, `brain/log-jsonl.ts`, `brain/log.ts` | Extract persisted identifiers, event shapes and single-line sanitisation into lower code. Keep feature rendering and planning above it. |
| `brain/payload-inventory.ts`, `brain/store-record-visibility.ts` | Supply the continuity location, protected snapshot operation and memory-page projection from their owners. Preserve backup-before-removal and the reach of reads. |

The physical unit and the other contributors are measured separately so that moving an importer between them cannot satisfy the cut.
A new storage dependency may target storage or kernel code only. Existing host residue may shrink and may never grow.
A required operation has no permissive fallback. Resolve it before its first irreversible effect, including through direct callers outside the CLI and MCP.
A portable operation receives explicit inputs. No new process state, process launch, mutable registration table or general command interface goes into storage.

### Decision 3. Diagnostics

The diagnostic implementation includes the signal and repair driver in `core/brain/diagnostics.ts` and the concrete doctor and health checks.
The planned doctor owner also includes `core/brain/doctor*.ts`, `core/brain/status.ts`, `core/brain/doctor/` and `core/brain/health/`.
The separate installation doctor in `core/doctor.ts` belongs to `core/install`. Apply Decision 1 to its launcher check.

No product import targets `core/brain/diagnostics.ts`. No other core owner imports the planned doctor owner.
Entry assembly alone may consume the public check-provider surface. It cannot import private checks, the signal driver or individual implementation types.
Use the doctor door for that surface when declared. Before declaration use the same explicit named surface, with no forwarding from another owner.
Internal imports between the files of one owner and tests of its contract are distinct from incoming product dependencies.

| Present consumers | Cut |
| --- | --- |
| Digest, operator snapshot, trigger scan and trust summary | Receive the report or a narrow operation that runs the requested pass with the original options. Preserve on-demand execution. |
| Vitals, observed use, tensions, write advice, health baseline, policy, search and preference transactions | Give semantic detection, timestamp handling, contradiction facts and edit history to their lower owners. Supply the local lock location from the host. |
| Orphan repair, page lint, stale dependency and migration outcome | Extract the shared record readers, orphan and stale-dependency predicates, unreadable-path data and permission conflict test. The checks and the feature use one definition. |
| Next steps, notes, CLI, MCP and installation | Extract shared issue codes, signal descriptions, naming and consent types. Supply repair planning and application explicitly where requested. |
| `core/brain/index.ts` and status consumers | Separate the reusable status projection from the diagnostic pass. Preserve the existing exported status vocabulary. |

Register the vault pass and store-side pass separately. Use the existing `DOCTOR_CHECKS` and `STORE_SIDE_CHECKS` as the reference for membership and order.
Preserve discovery order, including record collection before duplicate detection, and the separate semantic pass.
Preserve `failSoft`, the uncertain stream, trust computation, instruction warnings, verification counts, reach and the suppression of seen-recording.
An unreadable root, absent root, archived tree, missing vault and store-only installation keep their distinct paths.
Installation and machine checks are supplied by the host. Vault checks receive resolved settings, git observations and local paths as needed.
Registration belongs to the assembled operation. Repeated assembly cannot accumulate checks. Loading a module must not register a check by side effect.
Repair consent, previews, unsupported findings, refusal and the effects of application remain observable through the existing entry surfaces.

### Decision 4. The graph and the baseline

Check every resolved source pair in every kind defined by the conventions. Use exact repository-relative paths with forward slashes on every platform.
Compare letter case exactly. A wrong-case relative import is an extraction error even on a case-insensitive file system.
Follow recognised shims and forwarding exports when checking the effective owner. A new intermediate file cannot disguise a forbidden dependency.
Reject an unclassified new destination on a cut until its owner is established. Keep the pre-change ownership of existing files in the comparison.
The final direction sets, storage-to-domain sets, `doctor-core` and `signals` are empty. Every remaining entry-to-doctor pair must be an allowed assembly binding.
The gate removes the Y2 records of Decision 1. Remove any D1, R4 or counted records that cease to apply.
For Decisions 2 and 3 remove the corresponding records where they exist and retire the corresponding cuts from the cycle list.
An undeclared storage-to-domain or core-to-doctor edge need not have a B1 record. Never manufacture one to record its removal.
Compare records by rule and resolved pair or file count. No addition, increased count, replacement allowance or new cycle is permitted.
Use permanent graph assertions for cuts the general gate cannot yet enforce. A smaller total alone proves none of them.

### Decision 5. Change boundaries

Prefer extracting a function and retaining the original file's remaining responsibility. A whole-file relocation is subject to R1 to R5.
The mechanical relocation, its shim and the later importer rewrite are distinct steps. Do not combine a whole-file relocation with this non-mechanical change.
If one is indispensable, make it a prerequisite using the relocation tool. Never simulate it with a copied file or an unrecognised shim.
Use existing doors. Add no declaration merely to obtain a baseline allowance. Update a declaration and its catalogue row together where its actual dependencies change.

### Decision 6. Evidence

| Contract | Positive case | Case that must expose a fault |
| --- | --- | --- |
| Graph | Allowed downward import and internal check import | Each forbidden direction, type-only and dynamic pair, re-export, shim, wrong case and a replacement pair with a falling total |
| Serving | Direct and installed routes, ordinary and restricted scope, stdio and HTTP, shared handover and drain | Missing registration, invalid scope, refused authentication, occupied lock and a failed probe |
| Storage | Reopen, ordinary append, topic digest, independent stores and compatible upgrade | Mixed blocked batch, freeze, voided repair, incomplete cut, withheld reference, live lock and interrupted cleanup |
| Diagnostics | Ordered passes, repeated assembly, independent stores and repair preview | Missing, duplicated or reordered check, soft and structural failures, unreadable root, refused repair and private finding |
| Existing guards | Original snapshots, smoke inventory, golden fixtures and upgrade results | Synthetic changed surface, broken load, changed stored field and incompatible upgrade result are rejected by their respective guards |

Use temporary roots and synthetic inputs for every adverse case. Reuse an existing negative test where it proves the exact failure.
Do not edit tracked code or recorded expectations to demonstrate a failure.

## Risks / Trade-offs

A source import can disappear while the operation it supplied disappears with it. Exercise every production route as well as the injected operation.
A registration introduced too high can lose a direct storage caller. Exercise the lowest public write boundary independently.
An extra eager import can change start-up without changing a snapshot. Retain the lazy-entry and fresh-process tests.
The full catalogue cut can exceed the file estimate. Report actual scope and the reason for the difference.
